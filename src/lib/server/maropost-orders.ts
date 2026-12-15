import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import { formatCurrency, type OrderStatus } from '#lib/orders/constants.ts';
import { calculateOrderTotals, roundTo } from '#lib/orders/calculations.ts';
import {
	buildMaropostAddOrderPayload,
	buildMaropostCancelOrderPayload,
	buildMaropostChangeOrderStatusPayload,
	buildMaropostUpdateOrderPayload,
	buildNextBackorderNumber,
	canSubmitOrderToMaropost,
	classifyMaropostQuoteSyncStrategy,
	computeOrderStockSplit,
	isMaropostCustomerNotFoundMessage,
	isMaropostQuoteSyncStatus,
	isOrderMaropostSourceOfTruth,
	MAROPOST_QUOTE_SYNC_STATUSES,
	mapLocalStatusToMaropostOrderStatus,
	mapMaropostOrderToLocalSyncPatch,
	type MaropostOrderSplitPreview,
	type OrderStockSplitMode,
	type SplitLineAllocation,
	type SplitSourceOrderLine
} from '#lib/orders/maropost-order.ts';
import { computeOrderEditDiff, type OrderEditSnapshot } from '#lib/orders/order-history.ts';
import { findUnresolvedRequestedSkus } from '#lib/orders/quote-ready-email.ts';
import {
	ensureCustomerExistsInMaropost,
	isMaropostCustomerNotFoundError
} from './customer-maropost.ts';
import { lookupCatalogImagesBySkus } from './customer-quote.ts';
import {
	MaropostApiError,
	addMaropostOrder,
	formatMaropostErrorMessage,
	getMaropostConfig,
	getMaropostOrders,
	updateMaropostOrder
} from './maropost.ts';
import { fetchMaropostProductStock } from './maropost-products.ts';
import {
	buildSnapshotFromDbOrder,
	recordOrderHistoryEvents,
	type RecordOrderHistoryInput
} from './order-history.ts';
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
			fulfillTaxAmount: number;
			childBackorder: { id: number; orderNumber: string } | null;
			warnings: string[];
	  }
	| { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

export type SyncUpdatedQuoteResult =
	| {
			ok: true;
			action:
				| 'updated_in_place'
				| 'replaced_quote'
				| 'replaced_and_split'
				| 'cancelled_to_backorder';
			orderId: number;
			orderNumber: string;
			finalStatus: OrderStatus;
			maropostOrderId: string | null;
			previousMaropostOrderId: string;
			fulfillLineCount: number;
			fulfillGrandTotal: number;
			fulfillTaxAmount: number;
			childBackorder: { id: number; orderNumber: string } | null;
			warnings: string[];
	  }
	| { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

export type ConvertMaropostQuoteToNewResult =
	| {
			ok: true;
			orderId: number;
			orderNumber: string;
			maropostOrderId: string;
			previousStatus: string;
			alreadyNewInMaropost: boolean;
			warnings: string[];
	  }
	| { ok: false; status: number; error: string };

export const MAROPOST_FULL_GET_ORDER_OUTPUT_SELECTOR = [
	'OrderID',
	'OrderType',
	'OrderStatus',
	'Username',
	'Email',
	'PurchaseOrderNumber',
	'DateRequired',
	'SalesChannel',
	'DeliveryInstruction',
	'InternalOrderNotes',
	'ShippingOption',
	'ShippingTotal',
	'ShippingDiscount',
	'TaxInclusive',
	'TaxFreeShipping',
	'SurchargeTotal',
	'GrandTotal',
	'BillAddress',
	'ShipAddress',
	'OrderPayment',
	'OrderLine',
	'OrderLine.OrderLineID',
	'OrderLine.SKU',
	'OrderLine.ProductName',
	'OrderLine.Quantity',
	'OrderLine.BackorderQuantity',
	'OrderLine.UnitPrice',
	'OrderLine.CostPrice',
	'OrderLine.PercentDiscount',
	'OrderLine.ProductDiscount',
	'OrderLine.CouponDiscount',
	'OrderLine.TaxFree',
	'OrderLine.ItemNotes',
	'OrderLine.WarehouseName'
];

export type SyncOrderFromMaropostResult =
	| { ok: true; skipped: true }
	| {
			ok: true;
			skipped: false;
			changed: boolean;
			statusChanged: boolean;
			previousStatus: string;
			nextStatus: string;
			rawMaropostStatus: string | null;
			changeSummary: string | null;
			syncedAt: string;
			updatedOrder: OrderRow;
			updatedLines: OrderLineRow[];
	  }
	| { ok: false; skipped: false; error: string };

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
			error: `Orders with status "${order.status}" cannot be created in Maropost. Move the order to Quote Approved or Backorder first.`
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

async function ensureLinkedCustomerInMaropostForOrder(params: {
	writeClient: SupabaseClient<Database>;
	fetch: typeof fetch;
	orderId: number;
	customerId: number | null;
	customerUsername: string | null;
	newCustomerPassword?: string | null;
	forceCheck: boolean;
	payloadForErrorLog?: NonNullable<Json>;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
	if (params.customerId === null || !params.customerUsername) {
		return { ok: true };
	}
	const customerSync = await ensureCustomerExistsInMaropost({
		supabase: params.writeClient,
		fetch: params.fetch,
		customerId: params.customerId,
		plaintextPassword: params.newCustomerPassword ?? null,
		forceCheck: params.forceCheck
	});
	if (!customerSync.ok) {
		const errorMsg = `Failed to save customer "${params.customerUsername}" to Maropost before creating quote: ${customerSync.error}`;
		await persistMaropostSyncError(params.writeClient, params.orderId, {
			maropost_sync_error: errorMsg,
			...(params.payloadForErrorLog ? { maropost_payload: params.payloadForErrorLog } : {})
		});
		return {
			ok: false,
			status: 502,
			error: errorMsg
		};
	}
	return { ok: true };
}

async function submitAddOrderWithCustomerRetry(params: {
	writeClient: SupabaseClient<Database>;
	fetch: typeof fetch;
	orderId: number;
	customerId: number | null;
	customerUsername: string | null;
	newCustomerPassword?: string | null;
	addOrderPayload: ReturnType<typeof buildMaropostAddOrderPayload>;
}): Promise<
	| {
			ok: true;
			maropostOrderId: string;
			maropostResponse: Awaited<ReturnType<typeof addMaropostOrder>>;
			warningMessages: string[];
	  }
	| { ok: false; status: number; error: string }
> {
	const serializedPayload = params.addOrderPayload as unknown as NonNullable<Json>;
	let maropostResponse: Awaited<ReturnType<typeof addMaropostOrder>>;
	let retriedMissingCustomer = false;

	while (true) {
		try {
			maropostResponse = await addMaropostOrder(params.addOrderPayload, {
				fetch: params.fetch
			});
			const createdCheck = maropostResponse.Order ?? [];
			if (
				createdCheck.length === 0 &&
				!retriedMissingCustomer &&
				params.customerId !== null &&
				params.customerUsername
			) {
				const combinedText = [
					...(maropostResponse.Errors ?? []),
					...(maropostResponse.Warnings ?? [])
				]
					.map((entry) => entry.Description || entry.Message || '')
					.join(' ');
				if (isMaropostCustomerNotFoundMessage(combinedText)) {
					retriedMissingCustomer = true;
					const retrySync = await ensureLinkedCustomerInMaropostForOrder({
						writeClient: params.writeClient,
						fetch: params.fetch,
						orderId: params.orderId,
						customerId: params.customerId,
						customerUsername: params.customerUsername,
						newCustomerPassword: params.newCustomerPassword,
						forceCheck: true,
						payloadForErrorLog: serializedPayload
					});
					if (!retrySync.ok) return retrySync;
					continue;
				}
			}
			break;
		} catch (err) {
			if (
				!retriedMissingCustomer &&
				isMaropostCustomerNotFoundError(err) &&
				params.customerId !== null &&
				params.customerUsername
			) {
				retriedMissingCustomer = true;
				const retrySync = await ensureLinkedCustomerInMaropostForOrder({
					writeClient: params.writeClient,
					fetch: params.fetch,
					orderId: params.orderId,
					customerId: params.customerId,
					customerUsername: params.customerUsername,
					newCustomerPassword: params.newCustomerPassword,
					forceCheck: true,
					payloadForErrorLog: serializedPayload
				});
				if (!retrySync.ok) return retrySync;
				continue;
			}
			const errorMsg =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: 'Failed to create order in Maropost.';
			const status =
				err instanceof MaropostApiError && err.status && err.status >= 400 ? err.status : 502;
			await persistMaropostSyncError(params.writeClient, params.orderId, {
				maropost_sync_error: errorMsg,
				maropost_payload: serializedPayload
			});
			return { ok: false, status, error: errorMsg };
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
		await persistMaropostSyncError(params.writeClient, params.orderId, {
			maropost_sync_error: errorMsg,
			maropost_payload: serializedPayload,
			maropost_response: maropostResponse as unknown as NonNullable<Json>
		});
		return { ok: false, status: 502, error: errorMsg };
	}

	const maropostOrderId = createdOrders[0]?.OrderID?.trim() || '';
	if (!maropostOrderId) {
		const errorMsg = 'Maropost AddOrder succeeded but did not return a generated OrderID.';
		await persistMaropostSyncError(params.writeClient, params.orderId, {
			maropost_sync_error: errorMsg,
			maropost_payload: serializedPayload,
			maropost_response: maropostResponse as unknown as NonNullable<Json>
		});
		return { ok: false, status: 502, error: errorMsg };
	}

	return {
		ok: true,
		maropostOrderId,
		maropostResponse,
		warningMessages
	};
}

async function applyPartialSplitBackorder(params: {
	writeClient: SupabaseClient<Database>;
	order: OrderRow;
	bundleLines: readonly SplitSourceOrderLine[];
	rootOrderNumber: string;
	split: ReturnType<typeof computeOrderStockSplit>;
	maropostOrderId: string;
	warningMessages: string[];
}): Promise<{ id: number; orderNumber: string } | null> {
	const { order, split, warningMessages } = params;
	if (split.mode !== 'partial' || split.backorderLines.length === 0) {
		await params.writeClient
			.from('order_lines')
			.update({ status: 'New', bko: 0 })
			.eq('order_id', order.id);
		return null;
	}

	const fulfillIds = new Set(split.fulfillLines.map((line) => line.id));
	const lineIdsToRemove = params.bundleLines
		.map((line) => line.id)
		.filter((id) => !fulfillIds.has(id));

	if (lineIdsToRemove.length > 0) {
		const { error: deleteErr } = await params.writeClient
			.from('order_lines')
			.delete()
			.eq('order_id', order.id)
			.in('id', lineIdsToRemove);
		if (deleteErr) {
			warningMessages.push(
				`Failed to trim backordered lines from parent order: ${deleteErr.message}`
			);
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
			warningMessages.push(
				`Failed to update split quantity on line "${fLine.sku}": ${lineUpdErr.message}`
			);
		}
	}

	const rootOrderId = order.parent_order_id ?? order.id;
	const { data: siblings } = await params.writeClient
		.from('orders')
		.select('order_number')
		.eq('parent_order_id', rootOrderId);

	const childOrderNumber = buildNextBackorderNumber(
		params.rootOrderNumber,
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
			`Created Maropost order ${params.maropostOrderId}, but failed to create linked backorder record: ${childInsertError?.message ?? 'Unknown error'}`
		);
		return null;
	}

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

	return {
		id: insertedChild.id,
		orderNumber: insertedChild.order_number
	};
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
			fulfillTaxAmount: 0,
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

	const preSync = await ensureLinkedCustomerInMaropostForOrder({
		writeClient: params.writeClient,
		fetch: params.fetch,
		orderId: order.id,
		customerId: order.customer_id,
		customerUsername: bundle.customerUsername,
		newCustomerPassword: params.newCustomerPassword,
		forceCheck: false
	});
	if (!preSync.ok) {
		return preSync;
	}

	const resolvedTargetStatus: OrderStatus = params.targetStatus ?? 'New';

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
		orderStatus: mapLocalStatusToMaropostOrderStatus(resolvedTargetStatus) ?? 'New',
		lines: split.fulfillLines
	});

	const submitted = await submitAddOrderWithCustomerRetry({
		writeClient: params.writeClient,
		fetch: params.fetch,
		orderId: order.id,
		customerId: order.customer_id,
		customerUsername: bundle.customerUsername,
		newCustomerPassword: params.newCustomerPassword,
		addOrderPayload
	});
	if (!submitted.ok) {
		return submitted;
	}

	const { maropostOrderId, maropostResponse, warningMessages } = submitted;
	const syncedAt = new Date().toISOString();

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

	const childBackorder = await applyPartialSplitBackorder({
		writeClient: params.writeClient,
		order,
		bundleLines: bundle.lines,
		rootOrderNumber: bundle.rootOrderNumber,
		split,
		maropostOrderId,
		warningMessages
	});

	return {
		ok: true,
		action: split.mode === 'partial' ? 'split_and_created' : 'created',
		orderId: order.id,
		orderNumber: order.order_number,
		finalStatus: resolvedTargetStatus,
		maropostOrderId,
		fulfillLineCount: split.fulfillLines.length,
		fulfillGrandTotal: roundTo(parentTotals.grandTotal, 2),
		fulfillTaxAmount: roundTo(parentTotals.taxAmount, 2),
		childBackorder,
		warnings: warningMessages
	};
}

export async function syncUpdatedQuoteToMaropost(params: {
	supabase: SupabaseClient<Database>;
	writeClient: SupabaseClient<Database>;
	fetch: typeof fetch;
	orderId: number;
	targetStatus: OrderStatus;
	newCustomerPassword?: string | null;
}): Promise<SyncUpdatedQuoteResult> {
	if (!getMaropostConfig().isConfigured) {
		const errorMsg = 'Maropost API is not configured.';
		await persistMaropostSyncError(params.writeClient, params.orderId, {
			maropost_sync_error: errorMsg
		});
		return { ok: false, status: 503, error: errorMsg };
	}

	const loaded = await loadOrderBundle(params.supabase, params.orderId);
	if (!loaded.ok) return loaded;

	const { bundle } = loaded;
	const { order } = bundle;
	const existingMaropostId = order.maropost_order_id?.trim() || '';
	if (!existingMaropostId) {
		return {
			ok: false,
			status: 400,
			error: `Order ${order.order_number} is not synced to Maropost yet.`
		};
	}

	const isCancelling = params.targetStatus === 'Cancelled';
	if (!isCancelling && bundle.lines.length === 0) {
		const errorMsg = 'This order has no line items with a positive quantity.';
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg
		});
		return { ok: false, status: 400, error: errorMsg };
	}

	if (!isCancelling) {
		const uniqueSkus = [
			...new Set(bundle.lines.map((line) => line.sku.trim()).filter(Boolean))
		];
		const activeCatalogProducts = await lookupActiveProductsBySkus(params.supabase, uniqueSkus);
		const unresolvedSkus = findUnresolvedRequestedSkus(
			bundle.lines,
			activeCatalogProducts.map((product) => product.sku)
		);
		if (unresolvedSkus.length > 0) {
			const errorMsg = `All "Will be requested" products must be created in Maropost or replaced with catalog products first. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`;
			await persistMaropostSyncError(params.writeClient, order.id, {
				maropost_sync_error: errorMsg
			});
			return {
				ok: false,
				status: 400,
				error: errorMsg,
				fieldErrors: { lines: errorMsg }
			};
		}
	}

	let remoteOrderRes: Awaited<ReturnType<typeof getMaropostOrders>>;
	try {
		remoteOrderRes = await getMaropostOrders(
			{
				OrderID: [existingMaropostId],
				OutputSelector: [
					'OrderID',
					'OrderStatus',
					'ShippingOption',
					'ShippingTotal',
					'TaxInclusive',
					'GrandTotal',
					'InternalOrderNotes',
					'OrderLine',
					'OrderLine.OrderLineID',
					'OrderLine.SKU',
					'OrderLine.ProductName',
					'OrderLine.Quantity',
					'OrderLine.UnitPrice',
					'OrderLine.CostPrice',
					'OrderLine.PercentDiscount',
					'OrderLine.ProductDiscount',
					'OrderLine.ItemNotes'
				]
			},
			{ fetch: params.fetch }
		);
	} catch (err) {
		const errorMsg =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: `Failed to fetch Maropost order ${existingMaropostId}.`;
		const status =
			err instanceof MaropostApiError && err.status && err.status >= 400 ? err.status : 502;
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg
		});
		return { ok: false, status, error: errorMsg };
	}

	const remoteOrder = remoteOrderRes.Order[0];
	if (!remoteOrder) {
		const errorMsg = `Maropost order ${existingMaropostId} was not found in Maropost.`;
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg
		});
		return { ok: false, status: 404, error: errorMsg };
	}

	const remoteStatus = (remoteOrder.OrderStatus ?? '').trim();
	if (remoteStatus.toLowerCase() !== 'quote') {
		const errorMsg = `Maropost order ${existingMaropostId} currently has status "${remoteStatus || 'Unknown'}" and can no longer be modified as a Quote.`;
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg
		});
		return { ok: false, status: 409, error: errorMsg };
	}

	const normalizedRemoteLines = Array.isArray(remoteOrder.OrderLine)
		? remoteOrder.OrderLine
		: remoteOrder.OrderLine
			? [remoteOrder.OrderLine]
			: [];

	const lastPayloadRecord =
		order.maropost_payload &&
		typeof order.maropost_payload === 'object' &&
		!Array.isArray(order.maropost_payload)
			? (order.maropost_payload as Record<string, unknown>)
			: null;

	const classification = classifyMaropostQuoteSyncStrategy({
		localLines: bundle.lines,
		localShippingOption: order.shipping_option,
		localShippingCost: Number(order.shipping_cost ?? 0),
		localTaxInclusive: Boolean(order.tax_inclusive),
		localTaxFreeShipping: Boolean(order.tax_free_shipping),
		targetLocalStatus: params.targetStatus,
		remoteOrder: {
			OrderStatus: remoteOrder.OrderStatus,
			ShippingOption: remoteOrder.ShippingOption,
			ShippingTotal: remoteOrder.ShippingTotal,
			TaxInclusive: remoteOrder.TaxInclusive,
			InternalOrderNotes: remoteOrder.InternalOrderNotes,
			OrderLine: normalizedRemoteLines
		},
		lastAddOrderPayload: lastPayloadRecord
	});

	if (classification.strategy === 'update_in_place') {
		const effectiveEmail = order.billing_email?.trim() || bundle.customerEmail || '';
		if (!isCancelling && !effectiveEmail) {
			const errorMsg = 'A billing email address is required before updating an order in Maropost.';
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

		const updatePayload = isCancelling
			? buildMaropostCancelOrderPayload({
					maropostOrderId: existingMaropostId,
					reasonNote: `Cancelled from Sales App (${order.order_number})`,
					existingInternalNotes: remoteOrder.InternalOrderNotes
				})
			: buildMaropostUpdateOrderPayload({
					maropostOrderId: existingMaropostId,
					orderNumber: order.order_number,
					rootOrderNumber: bundle.rootOrderNumber,
					orderStatus: mapLocalStatusToMaropostOrderStatus(params.targetStatus) ?? 'Quote',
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
					customerInstructions: order.customer_instructions,
					internalNotes: order.internal_notes,
					matchedLineUpdates: classification.matchedLineUpdates
				});

		let updateRes: Awaited<ReturnType<typeof updateMaropostOrder>>;
		try {
			updateRes = await updateMaropostOrder(updatePayload, { fetch: params.fetch });
		} catch (err) {
			const errorMsg =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: `Failed to update Maropost order ${existingMaropostId}.`;
			const status =
				err instanceof MaropostApiError && err.status && err.status >= 400 ? err.status : 502;
			await persistMaropostSyncError(params.writeClient, order.id, {
				maropost_sync_error: errorMsg
			});
			return { ok: false, status, error: errorMsg };
		}

		if (updateRes.Order.length === 0) {
			const details = [...(updateRes.Errors ?? []), ...(updateRes.Warnings ?? [])];
			const errorMsg =
				details.length > 0
					? formatMaropostErrorMessage('UpdateOrder', details)
					: `Maropost UpdateOrder failed for ${existingMaropostId}.`;
			await persistMaropostSyncError(params.writeClient, order.id, {
				maropost_sync_error: errorMsg,
				maropost_response: updateRes as unknown as NonNullable<Json>
			});
			return { ok: false, status: 502, error: errorMsg };
		}

		const warnings = (updateRes.Warnings ?? [])
			.map((entry) => entry.Description || entry.Message || '')
			.filter(Boolean);

		const { error: localUpdErr } = await params.writeClient
			.from('orders')
			.update({
				status: params.targetStatus,
				maropost_synced_at: new Date().toISOString(),
				maropost_sync_error: null,
				maropost_response: updateRes as unknown as NonNullable<Json>
			})
			.eq('id', order.id);

		if (localUpdErr) {
			return {
				ok: false,
				status: 500,
				error: `Updated Quote ${existingMaropostId} in Maropost, but failed to update local status: ${localUpdErr.message}`
			};
		}

		return {
			ok: true,
			action: 'updated_in_place',
			orderId: order.id,
			orderNumber: order.order_number,
			finalStatus: params.targetStatus,
			maropostOrderId: existingMaropostId,
			previousMaropostOrderId: existingMaropostId,
			fulfillLineCount: bundle.lines.length,
			fulfillGrandTotal: roundTo(Number(order.grand_total ?? 0), 2),
			fulfillTaxAmount: roundTo(Number(order.tax_amount ?? 0), 2),
			childBackorder: null,
			warnings
		};
	}

	// Strategy === 'replace_quote': re-check live stock and split local backorders before replacing
	const uniqueSkus = [...new Set(bundle.lines.map((line) => line.sku.trim()).filter(Boolean))];
	let stockResult: Awaited<ReturnType<typeof fetchMaropostProductStock>>;
	try {
		stockResult = await fetchMaropostProductStock({ fetch: params.fetch, skus: uniqueSkus });
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to check live stock in Maropost.';
		const status =
			err instanceof MaropostApiError && err.status && err.status >= 400 ? err.status : 502;
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: message
		});
		return { ok: false, status, error: message };
	}

	const split = computeOrderStockSplit(bundle.lines, stockResult.stockBySku);

	if (split.fulfillLines.length === 0) {
		try {
			const cancelRes = await updateMaropostOrder(
				buildMaropostCancelOrderPayload({
					maropostOrderId: existingMaropostId,
					reasonNote: 'Moved to local Backorder (0 stock available)',
					existingInternalNotes: remoteOrder.InternalOrderNotes
				}),
				{ fetch: params.fetch }
			);
			const warnings = (cancelRes.Warnings ?? [])
				.map((entry) => entry.Description || entry.Message || '')
				.filter(Boolean);

			const { error: moveBackErr } = await params.writeClient
				.from('orders')
				.update({
					status: 'Backorder',
					maropost_order_id: null,
					maropost_synced_at: null,
					maropost_sync_error: null,
					maropost_response: cancelRes as unknown as NonNullable<Json>
				})
				.eq('id', order.id);

			if (moveBackErr) {
				return { ok: false, status: 500, error: moveBackErr.message };
			}

			return {
				ok: true,
				action: 'cancelled_to_backorder',
				orderId: order.id,
				orderNumber: order.order_number,
				finalStatus: 'Backorder',
				maropostOrderId: null,
				previousMaropostOrderId: existingMaropostId,
				fulfillLineCount: 0,
				fulfillGrandTotal: 0,
				fulfillTaxAmount: 0,
				childBackorder: null,
				warnings
			};
		} catch (err) {
			const errorMsg =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: `Failed to cancel Maropost order ${existingMaropostId} before moving to Backorder.`;
			await persistMaropostSyncError(params.writeClient, order.id, {
				maropost_sync_error: errorMsg
			});
			return { ok: false, status: 502, error: errorMsg };
		}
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

	const preSync = await ensureLinkedCustomerInMaropostForOrder({
		writeClient: params.writeClient,
		fetch: params.fetch,
		orderId: order.id,
		customerId: order.customer_id,
		customerUsername: bundle.customerUsername,
		newCustomerPassword: params.newCustomerPassword,
		forceCheck: false
	});
	if (!preSync.ok) {
		return preSync;
	}

	const mappedStatus = mapLocalStatusToMaropostOrderStatus(params.targetStatus) ?? 'Quote';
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
		supersedesMaropostOrderId: existingMaropostId,
		shippingOption: order.shipping_option,
		shippingCost: Number(order.shipping_cost ?? 0),
		taxInclusive: order.tax_inclusive,
		taxFreeShipping: order.tax_free_shipping,
		orderStatus: mappedStatus,
		lines: split.fulfillLines
	});

	const submitted = await submitAddOrderWithCustomerRetry({
		writeClient: params.writeClient,
		fetch: params.fetch,
		orderId: order.id,
		customerId: order.customer_id,
		customerUsername: bundle.customerUsername,
		newCustomerPassword: params.newCustomerPassword,
		addOrderPayload
	});
	if (!submitted.ok) {
		return submitted;
	}

	const { maropostOrderId: newMaropostOrderId, maropostResponse, warningMessages } = submitted;

	try {
		const cancelOldRes = await updateMaropostOrder(
			buildMaropostCancelOrderPayload({
				maropostOrderId: existingMaropostId,
				reasonNote: `Superseded by Maropost Quote ${newMaropostOrderId}`,
				existingInternalNotes: remoteOrder.InternalOrderNotes
			}),
			{ fetch: params.fetch }
		);
		if (cancelOldRes.Order.length === 0) {
			const details = [...(cancelOldRes.Errors ?? []), ...(cancelOldRes.Warnings ?? [])];
			warningMessages.push(
				details.length > 0
					? `Created replacement Quote ${newMaropostOrderId}, but could not automatically cancel previous Quote ${existingMaropostId}: ${formatMaropostErrorMessage('UpdateOrder', details)}`
					: `Created replacement Quote ${newMaropostOrderId}, but previous Quote ${existingMaropostId} did not confirm cancellation.`
			);
		}
	} catch (cancelErr) {
		const cancelMsg = cancelErr instanceof Error ? cancelErr.message : 'Unknown error';
		warningMessages.push(
			`Created replacement Quote ${newMaropostOrderId}, but could not automatically cancel previous Quote ${existingMaropostId}: ${cancelMsg}`
		);
	}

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
			status: params.targetStatus,
			maropost_order_id: newMaropostOrderId,
			maropost_synced_at: new Date().toISOString(),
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
			error: `Replacement Quote ${newMaropostOrderId} was created in Maropost, but failed to update local order: ${parentUpdateError.message}`
		};
	}

	const childBackorder = await applyPartialSplitBackorder({
		writeClient: params.writeClient,
		order,
		bundleLines: bundle.lines,
		rootOrderNumber: bundle.rootOrderNumber,
		split,
		maropostOrderId: newMaropostOrderId,
		warningMessages
	});

	return {
		ok: true,
		action: split.mode === 'partial' ? 'replaced_and_split' : 'replaced_quote',
		orderId: order.id,
		orderNumber: order.order_number,
		finalStatus: params.targetStatus,
		maropostOrderId: newMaropostOrderId,
		previousMaropostOrderId: existingMaropostId,
		fulfillLineCount: split.fulfillLines.length,
		fulfillGrandTotal: roundTo(parentTotals.grandTotal, 2),
		fulfillTaxAmount: roundTo(parentTotals.taxAmount, 2),
		childBackorder,
		warnings: warningMessages
	};
}

export async function convertMaropostQuoteToNewOrder(params: {
	supabase: SupabaseClient<Database>;
	writeClient: SupabaseClient<Database>;
	fetch: typeof fetch;
	orderId: number;
}): Promise<ConvertMaropostQuoteToNewResult> {
	const { data: order, error: orderError } = await params.supabase
		.from('orders')
		.select('id, order_number, status, maropost_order_id')
		.eq('id', params.orderId)
		.maybeSingle();

	if (orderError) {
		return { ok: false, status: 500, error: orderError.message };
	}
	if (!order) {
		return { ok: false, status: 404, error: 'Order not found.' };
	}

	const existingMaropostId = order.maropost_order_id?.trim() || '';
	if (!existingMaropostId) {
		return {
			ok: false,
			status: 400,
			error: `Order ${order.order_number} is not synced to Maropost yet.`
		};
	}

	if (!isMaropostQuoteSyncStatus(order.status)) {
		return {
			ok: false,
			status: 409,
			error: `Order ${order.order_number} currently has status "${order.status}" and can only be changed to New from Quote, Quote Sent, or Quote Adjustment.`
		};
	}

	if (!getMaropostConfig().isConfigured) {
		return {
			ok: false,
			status: 503,
			error: 'Maropost API is not configured.'
		};
	}

	let remoteOrderRes: Awaited<ReturnType<typeof getMaropostOrders>>;
	try {
		remoteOrderRes = await getMaropostOrders(
			{
				OrderID: [existingMaropostId],
				OutputSelector: ['OrderID', 'OrderStatus']
			},
			{ fetch: params.fetch }
		);
	} catch (err) {
		const errorMsg =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: `Failed to fetch Maropost order ${existingMaropostId}.`;
		const status =
			err instanceof MaropostApiError && err.status && err.status >= 400 ? err.status : 502;
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg
		});
		return { ok: false, status, error: errorMsg };
	}

	const remoteOrder = remoteOrderRes.Order[0];
	if (!remoteOrder) {
		const errorMsg = `Maropost order ${existingMaropostId} was not found in Maropost.`;
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg
		});
		return { ok: false, status: 404, error: errorMsg };
	}

	const remoteStatus = (remoteOrder.OrderStatus ?? '').trim();
	let alreadyNewInMaropost = false;
	let warnings: string[] = [];
	let updateRes: Awaited<ReturnType<typeof updateMaropostOrder>> | null = null;

	if (remoteStatus.toLowerCase() === 'new') {
		alreadyNewInMaropost = true;
	} else if (remoteStatus.toLowerCase() === 'quote') {
		const payload = buildMaropostChangeOrderStatusPayload({
			maropostOrderId: existingMaropostId,
			orderStatus: 'New'
		});
		try {
			updateRes = await updateMaropostOrder(payload, { fetch: params.fetch });
		} catch (err) {
			const errorMsg =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: `Failed to update Maropost order ${existingMaropostId} to New.`;
			const status =
				err instanceof MaropostApiError && err.status && err.status >= 400 ? err.status : 502;
			await persistMaropostSyncError(params.writeClient, order.id, {
				maropost_sync_error: errorMsg
			});
			return { ok: false, status, error: errorMsg };
		}

		if (updateRes.Order.length === 0) {
			const details = [...(updateRes.Errors ?? []), ...(updateRes.Warnings ?? [])];
			const errorMsg =
				details.length > 0
					? formatMaropostErrorMessage('UpdateOrder', details)
					: `Maropost UpdateOrder failed for ${existingMaropostId}.`;
			await persistMaropostSyncError(params.writeClient, order.id, {
				maropost_sync_error: errorMsg,
				maropost_response: updateRes as unknown as NonNullable<Json>
			});
			return { ok: false, status: 502, error: errorMsg };
		}

		warnings = (updateRes.Warnings ?? [])
			.map((entry) => entry.Description || entry.Message || '')
			.filter(Boolean);
	} else {
		const errorMsg = `Maropost order ${existingMaropostId} currently has status "${remoteStatus || 'Unknown'}" and cannot be changed from Quote to New.`;
		await persistMaropostSyncError(params.writeClient, order.id, {
			maropost_sync_error: errorMsg
		});
		return { ok: false, status: 409, error: errorMsg };
	}

	const { data: updatedRow, error: localUpdErr } = await params.writeClient
		.from('orders')
		.update({
			status: 'New',
			maropost_synced_at: new Date().toISOString(),
			maropost_sync_error: null,
			...(updateRes ? { maropost_response: updateRes as unknown as NonNullable<Json> } : {})
		})
		.eq('id', order.id)
		.in('status', [...MAROPOST_QUOTE_SYNC_STATUSES])
		.select('id')
		.maybeSingle();

	if (localUpdErr) {
		return {
			ok: false,
			status: 500,
			error: `Updated Maropost order ${existingMaropostId} to New, but failed to update local status: ${localUpdErr.message}`
		};
	}
	if (!updatedRow) {
		return {
			ok: false,
			status: 409,
			error: 'Order status changed before it could be updated to New. Please refresh.'
		};
	}

	return {
		ok: true,
		orderId: order.id,
		orderNumber: order.order_number,
		maropostOrderId: existingMaropostId,
		previousStatus: order.status,
		alreadyNewInMaropost,
		warnings
	};
}

export async function syncOrderFromMaropost(params: {
	supabase: SupabaseClient<Database>;
	writeClient: SupabaseClient<Database>;
	fetch: typeof fetch;
	order: OrderRow;
	existingLines: readonly OrderLineRow[];
}): Promise<SyncOrderFromMaropostResult> {
	const { supabase, writeClient, order, existingLines } = params;

	if (
		!isOrderMaropostSourceOfTruth({
			status: order.status,
			maropostOrderId: order.maropost_order_id
		})
	) {
		return { ok: true, skipped: true };
	}

	const maropostOrderId = order.maropost_order_id!.trim();

	if (!getMaropostConfig().isConfigured) {
		return {
			ok: false,
			skipped: false,
			error: 'Maropost API is not configured.'
		};
	}

	let remoteOrderRes: Awaited<ReturnType<typeof getMaropostOrders>>;
	try {
		remoteOrderRes = await getMaropostOrders(
			{
				OrderID: [maropostOrderId],
				OutputSelector: MAROPOST_FULL_GET_ORDER_OUTPUT_SELECTOR
			},
			{ fetch: params.fetch }
		);
	} catch (err) {
		const errorMsg =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: `Failed to fetch Maropost order ${maropostOrderId}.`;
		await persistMaropostSyncError(writeClient, order.id, {
			maropost_sync_error: errorMsg
		}).catch(() => undefined);
		return { ok: false, skipped: false, error: errorMsg };
	}

	const remoteOrder = remoteOrderRes.Order[0];
	if (!remoteOrder) {
		const errorMsg = `Maropost order ${maropostOrderId} was not found in Maropost.`;
		await persistMaropostSyncError(writeClient, order.id, {
			maropost_sync_error: errorMsg
		}).catch(() => undefined);
		return { ok: false, skipped: false, error: errorMsg };
	}

	const existingImageBySku = new Set(
		existingLines
			.filter((line) => Boolean(line.image_url?.trim()))
			.map((line) => line.sku.trim().toLowerCase())
	);
	const rawRemoteLines = Array.isArray(remoteOrder.OrderLine)
		? remoteOrder.OrderLine
		: remoteOrder.OrderLine
			? [remoteOrder.OrderLine]
			: [];
	const missingImageSkus = [
		...new Set(
			rawRemoteLines
				.map((line) => (typeof line.SKU === 'string' ? line.SKU.trim() : ''))
				.filter((sku) => sku.length > 0 && !existingImageBySku.has(sku.toLowerCase()))
		)
	];
	const catalogImageBySku =
		missingImageSkus.length > 0
			? await lookupCatalogImagesBySkus(supabase, missingImageSkus).catch(
					() => new Map<string, string | null>()
				)
			: new Map<string, string | null>();

	const mapped = mapMaropostOrderToLocalSyncPatch({
		remoteOrder,
		existingOrder: order,
		existingLines,
		catalogImageBySku
	});

	const beforeSnapshot = buildSnapshotFromDbOrder(order, existingLines);
	const afterSnapshot: OrderEditSnapshot = {
		order_type: order.order_type,
		sales_channel: mapped.orderPatch.sales_channel,
		doc_template: order.doc_template,
		purchase_order_number: mapped.orderPatch.purchase_order_number,
		date_required: mapped.orderPatch.date_required,
		tax_reference: order.tax_reference,
		billing_first_name: mapped.orderPatch.billing_first_name,
		billing_last_name: mapped.orderPatch.billing_last_name,
		billing_company: mapped.orderPatch.billing_company,
		billing_email: mapped.orderPatch.billing_email,
		billing_phone: mapped.orderPatch.billing_phone,
		billing_street_address: mapped.orderPatch.billing_street_address,
		billing_street_address_2: mapped.orderPatch.billing_street_address_2,
		billing_suburb_city: mapped.orderPatch.billing_suburb_city,
		billing_state: mapped.orderPatch.billing_state,
		billing_postal_code: mapped.orderPatch.billing_postal_code,
		billing_country: mapped.orderPatch.billing_country,
		shipping_first_name: mapped.orderPatch.shipping_first_name,
		shipping_last_name: mapped.orderPatch.shipping_last_name,
		shipping_company: mapped.orderPatch.shipping_company,
		shipping_phone: mapped.orderPatch.shipping_phone,
		shipping_street_address: mapped.orderPatch.shipping_street_address,
		shipping_street_address_2: mapped.orderPatch.shipping_street_address_2,
		shipping_suburb_city: mapped.orderPatch.shipping_suburb_city,
		shipping_state: mapped.orderPatch.shipping_state,
		shipping_postal_code: mapped.orderPatch.shipping_postal_code,
		shipping_country: mapped.orderPatch.shipping_country,
		customer_instructions: mapped.orderPatch.customer_instructions,
		internal_notes: mapped.orderPatch.internal_notes,
		shipping_option: mapped.orderPatch.shipping_option,
		shipping_cost: mapped.orderPatch.shipping_cost,
		tax_inclusive: mapped.orderPatch.tax_inclusive,
		tax_rate: mapped.orderPatch.tax_rate,
		surcharge_percent: mapped.orderPatch.surcharge_percent,
		grand_total: mapped.orderPatch.grand_total,
		lines: mapped.lines.map((line) => ({
			id: line.id,
			sku: line.sku,
			name: line.name,
			status: line.status,
			qty: line.qty,
			unit_price: line.unit_price,
			buy_price: line.buy_price,
			discount_type: line.discount_type,
			discount_percent: line.discount_percent,
			discount_amount: line.discount_amount,
			coupon_discount: line.coupon_discount,
			tax_free: line.tax_free,
			line_note: line.line_note,
			ignore_backorder: line.ignore_backorder
		}))
	};

	const editDiff = computeOrderEditDiff(beforeSnapshot, afterSnapshot);
	const existingLineById = new Map(existingLines.map((line) => [line.id, line]));
	const lineBkoOrTotalChanged = mapped.lines.some((line) => {
		if (line.id === null) return true;
		const prev = existingLineById.get(line.id);
		if (!prev) return true;
		return (
			Number(prev.bko ?? 0) !== line.bko ||
			roundTo(Number(prev.line_total ?? 0), 2) !== roundTo(line.line_total, 2)
		);
	});

	const statusChanged = order.status !== mapped.mappedStatus;
	const amountPaidBefore = roundTo(Number(order.amount_paid ?? 0), 2);
	const amountPaidAfter = roundTo(mapped.orderPatch.amount_paid, 2);
	const amountPaidChanged = amountPaidBefore !== amountPaidAfter;
	const shippingDiscountChanged =
		roundTo(Number(order.shipping_discount_amount ?? 0), 2) !==
		roundTo(mapped.orderPatch.shipping_discount_amount, 2);
	const grandTotalChanged =
		roundTo(Number(order.grand_total ?? 0), 2) !== roundTo(mapped.orderPatch.grand_total, 2);
	const linesChanged =
		editDiff.lineChanges.length > 0 ||
		existingLines.length !== mapped.lines.length ||
		lineBkoOrTotalChanged;

	const anyChange =
		statusChanged ||
		editDiff.hasChanges ||
		amountPaidChanged ||
		shippingDiscountChanged ||
		grandTotalChanged ||
		linesChanged;

	const syncedAt = new Date().toISOString();
	const serializedResponse = remoteOrderRes as unknown as NonNullable<Json>;

	if (!anyChange) {
		await writeClient
			.from('orders')
			.update({
				maropost_synced_at: syncedAt,
				maropost_sync_error: null,
				maropost_response: serializedResponse
			})
			.eq('id', order.id);

		return {
			ok: true,
			skipped: false,
			changed: false,
			statusChanged: false,
			previousStatus: order.status,
			nextStatus: order.status,
			rawMaropostStatus: mapped.rawMaropostStatus,
			changeSummary: null,
			syncedAt,
			updatedOrder: {
				...order,
				maropost_synced_at: syncedAt,
				maropost_sync_error: null,
				maropost_response: serializedResponse
			},
			updatedLines: [...existingLines]
		};
	}

	const { data: updatedOrder, error: orderUpdateError } = await writeClient
		.from('orders')
		.update({
			...mapped.orderPatch,
			maropost_synced_at: syncedAt,
			maropost_sync_error: null,
			maropost_response: serializedResponse
		})
		.eq('id', order.id)
		.select('*')
		.single();

	if (orderUpdateError || !updatedOrder) {
		return {
			ok: false,
			skipped: false,
			error: orderUpdateError?.message ?? 'Failed to save synced Maropost order updates.'
		};
	}

	let updatedLines: OrderLineRow[] = [...existingLines];
	if (linesChanged) {
		const { error: deleteLinesError } = await writeClient
			.from('order_lines')
			.delete()
			.eq('order_id', order.id);

		if (deleteLinesError) {
			return {
				ok: false,
				skipped: false,
				error: `Synced order header from Maropost, but failed to update order lines: ${deleteLinesError.message}`
			};
		}

		if (mapped.lines.length > 0) {
			const { data: insertedLines, error: insertLinesError } = await writeClient
				.from('order_lines')
				.insert(
					mapped.lines.map((line) => ({
						order_id: order.id,
						sort_order: line.sort_order,
						status: line.status,
						qty: line.qty,
						bko: line.bko,
						sku: line.sku,
						name: line.name,
						warehouse: line.warehouse,
						buy_price: line.buy_price,
						unit_price: line.unit_price,
						discount_type: line.discount_type,
						discount_percent: line.discount_percent,
						discount_amount: line.discount_amount,
						coupon_discount: line.coupon_discount,
						line_total: line.line_total,
						tax_free: line.tax_free,
						line_note: line.line_note,
						image_url: line.image_url,
						ignore_backorder: line.ignore_backorder
					}))
				)
				.select('*')
				.order('sort_order', { ascending: true })
				.order('id', { ascending: true });

			if (insertLinesError) {
				return {
					ok: false,
					skipped: false,
					error: `Synced order header from Maropost, but failed to insert order lines: ${insertLinesError.message}`
				};
			}
			updatedLines = insertedLines ?? [];
		} else {
			updatedLines = [];
		}
	}

	const actor = {
		type: 'system' as const,
		name: 'Maropost Sync',
		role: 'system'
	};
	const historyEvents: RecordOrderHistoryInput[] = [];
	const summaryParts: string[] = [];

	if (statusChanged) {
		const statusDetail =
			mapped.rawMaropostStatus &&
			mapped.rawMaropostStatus.toLowerCase() !== mapped.mappedStatus.toLowerCase()
				? `${order.status} → ${mapped.mappedStatus} (Maropost: ${mapped.rawMaropostStatus})`
				: `${order.status} → ${mapped.mappedStatus} (from Maropost ${maropostOrderId})`;

		summaryParts.push(`Status ${order.status} → ${mapped.mappedStatus}`);
		historyEvents.push({
			orderId: order.id,
			eventType: 'status_changed',
			category: 'status',
			severity: mapped.mappedStatus === 'Cancelled' ? 'warning' : 'info',
			title: `Status synced to ${mapped.mappedStatus}`,
			description: statusDetail,
			actor,
			metadata: {
				previousStatus: order.status,
				nextStatus: mapped.mappedStatus,
				maropostOrderId
			}
		});
	}

	if (editDiff.hasChanges || amountPaidChanged || shippingDiscountChanged || grandTotalChanged) {
		const fieldChanges = [...editDiff.fieldChanges];
		if (amountPaidChanged) {
			fieldChanges.push({
				field: 'amount_paid',
				label: 'Amount Paid',
				before: formatCurrency(amountPaidBefore, 2),
				after: formatCurrency(amountPaidAfter, 2)
			});
		}

		const detailParts: string[] = [];
		if (editDiff.summary) detailParts.push(editDiff.summary);
		if (amountPaidChanged) {
			detailParts.push(
				`Paid ${formatCurrency(amountPaidBefore, 2)} → ${formatCurrency(amountPaidAfter, 2)}`
			);
		}
		if (!editDiff.summary && grandTotalChanged) {
			detailParts.push(
				`Total ${formatCurrency(Number(order.grand_total ?? 0), 2)} → ${formatCurrency(mapped.orderPatch.grand_total, 2)}`
			);
		}

		const updateDescription =
			detailParts.join(' · ') || `Synced changes from Maropost order ${maropostOrderId}`;
		summaryParts.push(updateDescription);

		historyEvents.push({
			orderId: order.id,
			eventType: 'order_updated',
			category: 'maropost',
			severity: 'info',
			title: 'Synced updates from Maropost',
			description: updateDescription,
			actor,
			metadata: {
				maropostOrderId,
				fieldChanges,
				lineChanges: editDiff.lineChanges,
				totalBefore: roundTo(Number(order.grand_total ?? 0), 2),
				totalAfter: mapped.orderPatch.grand_total
			}
		});
	}

	await recordOrderHistoryEvents(supabase, historyEvents);

	return {
		ok: true,
		skipped: false,
		changed: true,
		statusChanged,
		previousStatus: order.status,
		nextStatus: mapped.mappedStatus,
		rawMaropostStatus: mapped.rawMaropostStatus,
		changeSummary: summaryParts.join(' · ') || 'Order synced from Maropost.',
		syncedAt,
		updatedOrder,
		updatedLines
	};
}
