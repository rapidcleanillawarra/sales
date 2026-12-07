import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import type { OrderStatus } from '#lib/orders/constants.ts';
import { calculateOrderTotals, roundTo } from '#lib/orders/calculations.ts';
import {
	buildMaropostAddOrderPayload,
	buildNextBackorderNumber,
	canSubmitOrderToMaropost,
	computeOrderStockSplit,
	isMaropostCustomerNotFoundMessage,
	type MaropostOrderSplitPreview,
	type OrderStockSplitMode,
	type SplitLineAllocation,
	type SplitSourceOrderLine
} from '#lib/orders/maropost-order.ts';
import { findUnresolvedRequestedSkus } from '#lib/orders/quote-ready-email.ts';
import {
	ensureCustomerExistsInMaropost,
	isMaropostCustomerNotFoundError
} from './customer-maropost.ts';
import {
	MaropostApiError,
	addMaropostOrder,
	formatMaropostErrorMessage,
	getMaropostConfig
} from './maropost.ts';
import { fetchMaropostProductStock } from './maropost-products.ts';
import { lookupActiveProductsBySkus } from './products.ts';

type OrderRow = Database['public']['Tables']['orders']['Row'];
type OrderLineRow = Database['public']['Tables']['order_lines']['Row'];

export type { MaropostOrderSplitPreview };

export type PreviewOrderMaropostResult =
	| { ok: true; preview: MaropostOrderSplitPreview }
	| { ok: false; status: number; error: string };

export type ExecuteOrderMaropostPushResult =
	| {
			ok: true;
			action: 'created' | 'split_and_created' | 'held_backorder';
			orderId: number;
			orderNumber: string;
			finalStatus: OrderStatus;
			maropostOrderId: string | null;
			fulfillLineCount: number;
			fulfillGrandTotal: number;
			childBackorder: { id: number; orderNumber: string } | null;
			warnings: string[];
	  }
	| { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

function mapDbLineToSplitSource(row: OrderLineRow): SplitSourceOrderLine {
	return {
		id: row.id,
		sort_order: row.sort_order,
		status: row.status,
		qty: Number(row.qty ?? 0),
		bko: Number(row.bko ?? 0),
		sku: row.sku,
		name: row.name,
		warehouse: row.warehouse,
		buy_price: Number(row.buy_price ?? 0),
		unit_price: Number(row.unit_price ?? 0),
		discount_type: row.discount_type === 'amount' ? 'amount' : 'percent',
		discount_percent: Number(row.discount_percent ?? 0),
		discount_amount: Number(row.discount_amount ?? 0),
		coupon_discount: Number(row.coupon_discount ?? 0),
		line_total: Number(row.line_total ?? 0),
		tax_free: Boolean(row.tax_free),
		line_note: row.line_note ?? null,
		image_url: row.image_url ?? null,
		ignore_backorder: Boolean(row.ignore_backorder)
	};
}

interface LoadedOrderBundle {
	order: OrderRow;
	lines: SplitSourceOrderLine[];
	customerUsername: string | null;
	customerEmail: string | null;
	rootOrderNumber: string;
}

async function loadOrderBundle(
	supabase: SupabaseClient<Database>,
	orderId: number
): Promise<{ ok: true; bundle: LoadedOrderBundle } | { ok: false; status: number; error: string }> {
	const [orderRes, linesRes] = await Promise.all([
		supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
		supabase
			.from('order_lines')
			.select('*')
			.eq('order_id', orderId)
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true })
	]);

	if (orderRes.error) {
		return { ok: false, status: 500, error: orderRes.error.message };
	}
	if (!orderRes.data) {
		return { ok: false, status: 404, error: 'Order not found.' };
	}
	if (linesRes.error) {
		return { ok: false, status: 500, error: linesRes.error.message };
	}

	const order = orderRes.data;
	const [customerRes, parentOrderRes] = await Promise.all([
		order.customer_id
			? supabase
					.from('customers')
					.select('username, email')
					.eq('id', order.customer_id)
					.maybeSingle()
			: Promise.resolve({ data: null, error: null }),
		order.parent_order_id
			? supabase
					.from('orders')
					.select('order_number')
					.eq('id', order.parent_order_id)
					.maybeSingle()
			: Promise.resolve({ data: null, error: null })
	]);

	const lines = (linesRes.data ?? [])
		.map(mapDbLineToSplitSource)
		.filter((line) => line.qty > 0);

	return {
		ok: true,
		bundle: {
			order,
			lines,
			customerUsername: customerRes.data?.username?.trim() || null,
			customerEmail: customerRes.data?.email?.trim() || null,
			rootOrderNumber: parentOrderRes.data?.order_number?.trim() || order.order_number
		}
	};
}

async function evaluateOrderSplit(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	orderId: number;
	allowAnyCurrentStatus?: boolean;
	ignoreBackorderLineIds?: readonly number[];
}): Promise<
	| {
			ok: true;
			bundle: LoadedOrderBundle;
			split: ReturnType<typeof computeOrderStockSplit>;
			preview: MaropostOrderSplitPreview;
	  }
	| { ok: false; status: number; error: string }
> {
	if (!getMaropostConfig().isConfigured) {
		return {
			ok: false,
			status: 503,
			error: 'Maropost API is not configured.'
		};
	}

	const loaded = await loadOrderBundle(params.supabase, params.orderId);
	if (!loaded.ok) return loaded;

	const { bundle } = loaded;
	const { order } = bundle;
	const ignoreOverrideSet =
		params.ignoreBackorderLineIds !== undefined
			? new Set(params.ignoreBackorderLineIds)
			: null;
	const lines = ignoreOverrideSet
		? bundle.lines.map((line) => ({
				...line,
				ignore_backorder: ignoreOverrideSet.has(line.id)
			}))
		: bundle.lines;

	if (order.maropost_order_id && order.maropost_order_id.trim()) {
		return {
			ok: false,
			status: 409,
			error: `Order ${order.order_number} is already synced to Maropost (${order.maropost_order_id}).`
		};
	}

	if (
		!params.allowAnyCurrentStatus &&
		!canSubmitOrderToMaropost({ status: order.status, maropostOrderId: order.maropost_order_id })
	) {
		return {
			ok: false,
			status: 400,
			error: `Orders with status "${order.status}" cannot be created in Maropost. Move the order to Quote Ready or Approved first.`
		};
	}

	if (lines.length === 0) {
		return {
			ok: false,
			status: 400,
			error: 'This order has no line items with a positive quantity.'
		};
	}

	const uniqueSkus = [...new Set(lines.map((line) => line.sku.trim()).filter(Boolean))];
	const activeCatalogProducts = await lookupActiveProductsBySkus(params.supabase, uniqueSkus);
	const unresolvedSkus = findUnresolvedRequestedSkus(
		lines,
		activeCatalogProducts.map((product) => product.sku)
	);
	if (unresolvedSkus.length > 0) {
		return {
			ok: false,
			status: 400,
			error: `All "Will be requested" products must be created in Maropost or replaced with catalog products first. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`
		};
	}

	let stockResult: Awaited<ReturnType<typeof fetchMaropostProductStock>>;
	try {
		stockResult = await fetchMaropostProductStock({
			fetch: params.fetch,
			skus: uniqueSkus
		});
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to check live stock in Maropost.';
		const status =
			err instanceof MaropostApiError && err.status && err.status >= 400 ? err.status : 502;
		return {
			ok: false,
			status,
			error: message
		};
	}
	if (!stockResult.configured) {
		return {
			ok: false,
			status: 503,
			error: 'Maropost API is not configured.'
		};
	}

	const split = computeOrderStockSplit(lines, stockResult.stockBySku);

	const pricingConfig = {
		taxInclusive: order.tax_inclusive,
		taxRate: order.tax_rate,
		shippingCost: order.shipping_cost,
		shippingDiscountAmount: order.shipping_discount_amount,
		taxFreeShipping: order.tax_free_shipping,
		surchargePercent: order.surcharge_percent,
		amountPaid: order.amount_paid
	};

	const fulfillTotals = calculateOrderTotals(split.fulfillLines, pricingConfig);

	const backorderTotals = calculateOrderTotals(split.backorderLines, {
		taxInclusive: order.tax_inclusive,
		taxRate: order.tax_rate,
		shippingCost: 0,
		shippingDiscountAmount: 0,
		taxFreeShipping: true,
		surchargePercent: order.surcharge_percent,
		amountPaid: 0
	});

	const billingEmail = order.billing_email?.trim() || bundle.customerEmail || '';

	return {
		ok: true,
		bundle: { ...bundle, lines },
		split,
		preview: {
			orderId: order.id,
			orderNumber: order.order_number,
			status: order.status,
			customerUsername: bundle.customerUsername,
			billingEmail,
			mode: split.mode,
			hasZeroInStock: split.fulfillLines.length === 0,
			allocations: split.allocations,
			fulfillProductSubtotal: roundTo(fulfillTotals.productSubtotal, 2),
			fulfillShippingCost: roundTo(fulfillTotals.shippingSubtotal, 2),
			fulfillGrandTotal: roundTo(fulfillTotals.grandTotal, 2),
			backorderProductSubtotal: roundTo(backorderTotals.productSubtotal, 2),
			backorderGrandTotal: roundTo(backorderTotals.grandTotal, 2),
			totalOrderedQty: split.totalOrderedQty,
			totalFulfillQty: split.totalFulfillQty,
			totalBackorderQty: split.totalBackorderQty,
			pricingConfig,
			stockBySku: stockResult.stockBySku
		}
	};
}

export async function previewOrderMaropostSplit(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	orderId: number;
}): Promise<PreviewOrderMaropostResult> {
	const evaluated = await evaluateOrderSplit(params);
	if (!evaluated.ok) return evaluated;
	return { ok: true, preview: evaluated.preview };
}

async function persistMaropostSyncError(
	writeClient: SupabaseClient<Database>,
	orderId: number,
	fields: {
		maropost_sync_error: string;
		maropost_payload?: NonNullable<Json>;
		maropost_response?: NonNullable<Json>;
	}
): Promise<void> {
	await writeClient.from('orders').update(fields).eq('id', orderId);
}

export async function executeOrderMaropostPush(params: {
	supabase: SupabaseClient<Database>;
	writeClient: SupabaseClient<Database>;
	fetch: typeof fetch;
	orderId: number;
	holdWholeOrder?: boolean;
	targetStatus?: OrderStatus;
	allowAnyCurrentStatus?: boolean;
	newCustomerPassword?: string | null;
	ignoreBackorderLineIds?: readonly number[];
}): Promise<ExecuteOrderMaropostPushResult> {
	if (params.ignoreBackorderLineIds !== undefined) {
		const ignoreSet = new Set(params.ignoreBackorderLineIds);
		const { data: currentOrderLines } = await params.writeClient
			.from('order_lines')
			.select('id, ignore_backorder')
			.eq('order_id', params.orderId);

		for (const row of currentOrderLines ?? []) {
			const desired = ignoreSet.has(row.id);
			if (Boolean(row.ignore_backorder) !== desired) {
				await params.writeClient
					.from('order_lines')
					.update({ ignore_backorder: desired })
					.eq('id', row.id)
					.eq('order_id', params.orderId);
			}
		}
	}

	const evaluated = await evaluateOrderSplit({
		supabase: params.supabase,
		fetch: params.fetch,
		orderId: params.orderId,
		allowAnyCurrentStatus: params.allowAnyCurrentStatus,
		ignoreBackorderLineIds: params.ignoreBackorderLineIds
	});
	if (!evaluated.ok) {
		if (evaluated.status !== 404 && evaluated.status !== 409) {
			await persistMaropostSyncError(params.writeClient, params.orderId, {
				maropost_sync_error: evaluated.error
			});
		}
		return evaluated;
	}

	const { bundle, split } = evaluated;
	const { order } = bundle;

	if (params.holdWholeOrder || split.fulfillLines.length === 0) {
		const { error: holdError } = await params.writeClient
			.from('orders')
			.update({
				status: 'Backorder',
				maropost_sync_error: null
			})
			.eq('id', order.id);

		if (holdError) {
			return { ok: false, status: 500, error: holdError.message };
		}

		return {
			ok: true,
			action: 'held_backorder',
			orderId: order.id,
			orderNumber: order.order_number,
			finalStatus: 'Backorder',
			maropostOrderId: null,
			fulfillLineCount: 0,
			fulfillGrandTotal: 0,
			childBackorder: null,
			warnings: []
		};
	}

	const effectiveEmail = order.billing_email?.trim() || bundle.customerEmail || '';
	if (!effectiveEmail) {
		const errorMsg = 'A billing email address is required before creating an order in Maropost.';
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg
		});
		return {
			ok: false,
			status: 400,
			error: errorMsg,
			fieldErrors: { billing_email: errorMsg }
		};
	}

	const ensureLinkedCustomerInMaropost = async (
		forceCheck: boolean,
		payloadForErrorLog?: NonNullable<Json>
	): Promise<{ ok: true } | { ok: false; status: number; error: string }> => {
		if (order.customer_id === null || !bundle.customerUsername) {
			return { ok: true };
		}
		const customerSync = await ensureCustomerExistsInMaropost({
			supabase: params.writeClient,
			fetch: params.fetch,
			customerId: order.customer_id,
			plaintextPassword: params.newCustomerPassword ?? null,
			forceCheck
		});
		if (!customerSync.ok) {
			const errorMsg = `Failed to save customer "${bundle.customerUsername}" to Maropost before creating quote: ${customerSync.error}`;
			await persistMaropostSyncError(params.writeClient, order.id, {
				maropost_sync_error: errorMsg,
				...(payloadForErrorLog ? { maropost_payload: payloadForErrorLog } : {})
			});
			return {
				ok: false,
				status: 502,
				error: errorMsg
			};
		}
		return { ok: true };
	};

	const preSync = await ensureLinkedCustomerInMaropost(false);
	if (!preSync.ok) {
		return preSync;
	}

	const addOrderPayload = buildMaropostAddOrderPayload({
		orderNumber: order.order_number,
		rootOrderNumber: bundle.rootOrderNumber,
		customerUsername: bundle.customerUsername,
		email: effectiveEmail,
		billingFirstName: order.billing_first_name,
		billingLastName: order.billing_last_name,
		billingCompany: order.billing_company,
		billingStreet1: order.billing_street_address,
		billingStreet2: order.billing_street_address_2,
		billingCity: order.billing_suburb_city,
		billingState: order.billing_state,
		billingPostCode: order.billing_postal_code,
		billingCountry: order.billing_country,
		billingPhone: order.billing_phone,
		shippingFirstName: order.shipping_first_name,
		shippingLastName: order.shipping_last_name,
		shippingCompany: order.shipping_company,
		shippingStreet1: order.shipping_street_address,
		shippingStreet2: order.shipping_street_address_2,
		shippingCity: order.shipping_suburb_city,
		shippingState: order.shipping_state,
		shippingPostCode: order.shipping_postal_code,
		shippingCountry: order.shipping_country,
		shippingPhone: order.shipping_phone,
		purchaseOrderNumber: order.purchase_order_number,
		dateRequired: order.date_required,
		salesChannel: order.sales_channel,
		docTemplate: order.doc_template,
		customerInstructions: order.customer_instructions,
		internalNotes: order.internal_notes,
		shippingOption: order.shipping_option,
		shippingCost: Number(order.shipping_cost ?? 0),
		taxInclusive: order.tax_inclusive,
		taxFreeShipping: order.tax_free_shipping,
		lines: split.fulfillLines
	});

	const serializedPayload = addOrderPayload as unknown as NonNullable<Json>;
	let maropostResponse: Awaited<ReturnType<typeof addMaropostOrder>>;
	let retriedMissingCustomer = false;

	while (true) {
		try {
			maropostResponse = await addMaropostOrder(addOrderPayload, { fetch: params.fetch });
			const createdCheck = maropostResponse.Order ?? [];
			if (
				createdCheck.length === 0 &&
				!retriedMissingCustomer &&
				order.customer_id !== null &&
				bundle.customerUsername
			) {
				const combinedText = [
					...(maropostResponse.Errors ?? []),
					...(maropostResponse.Warnings ?? [])
				]
					.map((entry) => entry.Description || entry.Message || '')
					.join(' ');
				if (isMaropostCustomerNotFoundMessage(combinedText)) {
					retriedMissingCustomer = true;
					const retrySync = await ensureLinkedCustomerInMaropost(true, serializedPayload);
					if (!retrySync.ok) return retrySync;
					continue;
				}
			}
			break;
		} catch (err) {
			if (
				!retriedMissingCustomer &&
				isMaropostCustomerNotFoundError(err) &&
				order.customer_id !== null &&
				bundle.customerUsername
			) {
				retriedMissingCustomer = true;
				const retrySync = await ensureLinkedCustomerInMaropost(true, serializedPayload);
				if (!retrySync.ok) return retrySync;
				continue;
			}
			const errorMsg =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: 'Failed to create order in Maropost.';
			const status =
				err instanceof MaropostApiError && err.status && err.status >= 400 ? err.status : 502;
			await persistMaropostSyncError(params.writeClient, order.id, {
				maropost_sync_error: errorMsg,
				maropost_payload: serializedPayload
			});
			return {
				ok: false,
				status,
				error: errorMsg
			};
		}
	}

	const warningMessages = (maropostResponse.Warnings ?? [])
		.map((entry) => entry.Description || entry.Message || '')
		.filter(Boolean);

	const createdOrders = maropostResponse.Order ?? [];
	if (createdOrders.length === 0) {
		const combinedDetails = [
			...(maropostResponse.Errors ?? []),
			...(maropostResponse.Warnings ?? [])
		];
		const errorMsg =
			combinedDetails.length > 0
				? formatMaropostErrorMessage('AddOrder', combinedDetails)
				: 'Maropost AddOrder did not return a created order ID.';
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg,
			maropost_payload: addOrderPayload as unknown as NonNullable<Json>,
			maropost_response: maropostResponse as unknown as NonNullable<Json>
		});

		return {
			ok: false,
			status: 502,
			error: errorMsg
		};
	}

	const maropostOrderId = createdOrders[0]?.OrderID?.trim() || '';
	if (!maropostOrderId) {
		const errorMsg = 'Maropost AddOrder succeeded but did not return a generated OrderID.';
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg,
			maropost_payload: addOrderPayload as unknown as NonNullable<Json>,
			maropost_response: maropostResponse as unknown as NonNullable<Json>
		});
		return {
			ok: false,
			status: 502,
			error: errorMsg
		};
	}
	const syncedAt = new Date().toISOString();
	const resolvedTargetStatus: OrderStatus = params.targetStatus ?? 'Quote';

	const parentTotals = calculateOrderTotals(split.fulfillLines, {
		taxInclusive: order.tax_inclusive,
		taxRate: order.tax_rate,
		shippingCost: order.shipping_cost,
		shippingDiscountAmount: order.shipping_discount_amount,
		taxFreeShipping: order.tax_free_shipping,
		surchargePercent: order.surcharge_percent,
		amountPaid: order.amount_paid
	});

	const { error: parentUpdateError } = await params.writeClient
		.from('orders')
		.update({
			status: resolvedTargetStatus,
			maropost_order_id: maropostOrderId,
			maropost_synced_at: syncedAt,
			maropost_sync_error: null,
			maropost_payload: addOrderPayload as unknown as NonNullable<Json>,
			maropost_response: maropostResponse as unknown as NonNullable<Json>,
			product_subtotal: parentTotals.productSubtotal,
			shipping_subtotal: parentTotals.shippingSubtotal,
			discount_subtotal: parentTotals.discountSubtotal,
			surcharge_amount: parentTotals.surchargeAmount,
			tax_amount: parentTotals.taxAmount,
			grand_total: parentTotals.grandTotal,
			amount_owed: parentTotals.amountOwed
		})
		.eq('id', order.id);

	if (parentUpdateError) {
		return {
			ok: false,
			status: 500,
			error: `Order ${maropostOrderId} was created in Maropost, but failed to update local order: ${parentUpdateError.message}`
		};
	}

	let childBackorder: { id: number; orderNumber: string } | null = null;

	if (split.mode === 'partial' && split.backorderLines.length > 0) {
		const fulfillIds = new Set(split.fulfillLines.map((line) => line.id));
		const lineIdsToRemove = bundle.lines
			.map((line) => line.id)
			.filter((id) => !fulfillIds.has(id));

		if (lineIdsToRemove.length > 0) {
			const { error: deleteErr } = await params.writeClient
				.from('order_lines')
				.delete()
				.eq('order_id', order.id)
				.in('id', lineIdsToRemove);
			if (deleteErr) {
				warningMessages.push(`Failed to trim backordered lines from parent order: ${deleteErr.message}`);
			}
		}

		for (const fLine of split.fulfillLines) {
			const { error: lineUpdErr } = await params.writeClient
				.from('order_lines')
				.update({
					sort_order: fLine.sort_order,
					status: fLine.status,
					qty: fLine.qty,
					bko: 0,
					discount_percent: fLine.discount_percent,
					discount_amount: fLine.discount_amount,
					coupon_discount: fLine.coupon_discount,
					line_total: fLine.line_total
				})
				.eq('id', fLine.id)
				.eq('order_id', order.id);
			if (lineUpdErr) {
				warningMessages.push(`Failed to update split quantity on line "${fLine.sku}": ${lineUpdErr.message}`);
			}
		}

		const rootOrderId = order.parent_order_id ?? order.id;
		const { data: siblings } = await params.writeClient
			.from('orders')
			.select('order_number')
			.eq('parent_order_id', rootOrderId);

		const childOrderNumber = buildNextBackorderNumber(
			bundle.rootOrderNumber,
			(siblings ?? []).map((row) => row.order_number)
		);

		const childTotals = calculateOrderTotals(split.backorderLines, {
			taxInclusive: order.tax_inclusive,
			taxRate: order.tax_rate,
			shippingCost: 0,
			shippingDiscountAmount: 0,
			taxFreeShipping: true,
			surchargePercent: order.surcharge_percent,
			amountPaid: 0
		});

		const { data: insertedChild, error: childInsertError } = await params.writeClient
			.from('orders')
			.insert({
				order_number: childOrderNumber,
				parent_order_id: rootOrderId,
				customer_id: order.customer_id,
				shipping_address_id: order.shipping_address_id,
				sales_channel: order.sales_channel,
				order_type: 'Sales Order',
				status: 'Backorder',
				doc_template: order.doc_template,
				billing_first_name: order.billing_first_name,
				billing_last_name: order.billing_last_name,
				billing_company: order.billing_company,
				billing_street_address: order.billing_street_address,
				billing_street_address_2: order.billing_street_address_2,
				billing_country: order.billing_country,
				billing_postal_code: order.billing_postal_code,
				billing_suburb_city: order.billing_suburb_city,
				billing_state: order.billing_state,
				billing_phone: order.billing_phone,
				billing_fax: order.billing_fax,
				billing_email: order.billing_email,
				purchase_order_number: order.purchase_order_number,
				date_required: order.date_required,
				shipping_first_name: order.shipping_first_name,
				shipping_last_name: order.shipping_last_name,
				shipping_company: order.shipping_company,
				shipping_street_address: order.shipping_street_address,
				shipping_street_address_2: order.shipping_street_address_2,
				shipping_country: order.shipping_country,
				shipping_postal_code: order.shipping_postal_code,
				shipping_suburb_city: order.shipping_suburb_city,
				shipping_state: order.shipping_state,
				shipping_phone: order.shipping_phone,
				shipping_fax: order.shipping_fax,
				tax_reference: order.tax_reference,
				customer_instructions: order.customer_instructions,
				internal_notes: order.internal_notes,
				tax_inclusive: order.tax_inclusive,
				tax_rate: childTotals.taxRate,
				shipping_weight: 0,
				shipping_option: order.shipping_option,
				shipping_discount_amount: 0,
				shipping_discount_percent: 0,
				shipping_cost: 0,
				tax_free_shipping: true,
				signature_required: order.signature_required,
				product_subtotal: childTotals.productSubtotal,
				shipping_subtotal: 0,
				discount_subtotal: childTotals.discountSubtotal,
				surcharge_percent: childTotals.surchargePercent,
				surcharge_amount: childTotals.surchargeAmount,
				tax_amount: childTotals.taxAmount,
				grand_total: childTotals.grandTotal,
				amount_paid: 0,
				amount_owed: childTotals.grandTotal,
				created_by: order.created_by
			})
			.select('id, order_number')
			.single();

		if (childInsertError || !insertedChild) {
			warningMessages.push(
				`Created Maropost order ${maropostOrderId}, but failed to create linked backorder record: ${childInsertError?.message ?? 'Unknown error'}`
			);
		} else {
			const { error: childLinesError } = await params.writeClient
				.from('order_lines')
				.insert(
					split.backorderLines.map((bLine) => ({
						order_id: insertedChild.id,
						sort_order: bLine.sort_order,
						status: 'Backorder',
						qty: bLine.qty,
						bko: 0,
						sku: bLine.sku,
						name: bLine.name,
						warehouse: bLine.warehouse,
						buy_price: bLine.buy_price,
						unit_price: bLine.unit_price,
						discount_type: bLine.discount_type,
						discount_percent: bLine.discount_percent,
						discount_amount: bLine.discount_amount,
						coupon_discount: bLine.coupon_discount,
						line_total: bLine.line_total,
						tax_free: bLine.tax_free,
						line_note: bLine.line_note,
						image_url: bLine.image_url
					}))
				);

			if (childLinesError) {
				warningMessages.push(
					`Created linked backorder ${insertedChild.order_number}, but failed to copy backorder lines: ${childLinesError.message}`
				);
			}

			childBackorder = {
				id: insertedChild.id,
				orderNumber: insertedChild.order_number
			};
		}
	} else {
		// Ensure full-fulfill lines carry clean status 'New' & bko 0
		await params.writeClient
			.from('order_lines')
			.update({ status: 'New', bko: 0 })
			.eq('order_id', order.id);
	}

	return {
		ok: true,
		action: split.mode === 'partial' ? 'split_and_created' : 'created',
		orderId: order.id,
		orderNumber: order.order_number,
		finalStatus: resolvedTargetStatus,
		maropostOrderId,
		fulfillLineCount: split.fulfillLines.length,
		fulfillGrandTotal: roundTo(parentTotals.grandTotal, 2),
		childBackorder,
		warnings: warningMessages
	};
}
