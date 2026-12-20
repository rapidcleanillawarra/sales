import { json } from '@sveltejs/kit';
import {
	buildOrderFormDataFromAgentPayload,
	dbOrderAndLinesToFormValues
} from '#lib/orders/agent-api.ts';
import { calculateOrderTotals } from '#lib/orders/calculations.ts';
import {
	ORDER_STATUS_OPTIONS,
	normalizeShippingOption,
	type OrderStatus
} from '#lib/orders/constants.ts';
import {
	isOrderMaropostSourceOfTruth,
	shouldSyncExistingMaropostQuoteOnSave
} from '#lib/orders/maropost-order.ts';
import { computeOrderEditDiff } from '#lib/orders/order-history.ts';
import { findUnresolvedRequestedSkus } from '#lib/orders/quote-ready-email.ts';
import { isOrderLocallyCancelled } from '#lib/orders/status-flow.ts';
import { parseAndValidateOrderForm } from '#lib/orders/validation.ts';
import {
	loadOrderAndLinesByIdOrNumber,
	lookupCatalogProductMapForBody,
	readAgentJsonBody,
	requireAgentApiAuth,
	resolveAgentCustomer,
	resolveAgentRequestor
} from '#lib/server/agent-api.ts';
import { checkInlineCustomerUsernameConflict } from '#lib/server/customer-maropost.ts';
import {
	loadOrderQuoteApprovals,
	loadOrderQuoteSendLogs
} from '#lib/server/customer-quote.ts';
import { syncUpdatedQuoteToMaropost } from '#lib/server/maropost-orders.ts';
import {
	buildSnapshotFromDbOrder,
	buildSnapshotFromValidatedOrder,
	loadOrderHistory,
	recordOrderHistoryEvents,
	type RecordOrderHistoryInput
} from '#lib/server/order-history.ts';
import { computeNetProductSubtotal, updateOrderWithLines } from '#lib/server/orders.ts';
import { lookupActiveProductsBySkus } from '#lib/server/products.ts';
import { loadActiveShippingOptions } from '#lib/server/shipping.ts';
import {
	findShippingOptionByName,
	getDefaultShippingOption,
	resolveShippingRateForOption
} from '#lib/shipping/constants.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params, url }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const loaded = await loadOrderAndLinesByIdOrNumber(supabase, params.id);
	if (!loaded.ok) {
		return json({ ok: false, error: loaded.error }, { status: loaded.status });
	}
	const { order, lines } = loaded;
	const includeHistory = url.searchParams.get('include_history')?.trim().toLowerCase() !== 'false';
	const rootOrderId = order.parent_order_id ?? order.id;
	const lineSkus = lines.map((line) => line.sku).filter(Boolean);

	const [
		childBackordersRes,
		matchedProducts,
		quoteApprovals,
		quoteSendLogs,
		history
	] = await Promise.all([
		supabase
			.from('orders')
			.select('id, order_number, status, maropost_order_id, grand_total, created_at')
			.eq('parent_order_id', rootOrderId)
			.neq('id', order.id)
			.order('id', { ascending: true }),
		lineSkus.length > 0 ? lookupActiveProductsBySkus(supabase, lineSkus) : Promise.resolve([]),
		loadOrderQuoteApprovals(supabase, order.id),
		loadOrderQuoteSendLogs(supabase, order.id),
		includeHistory ? loadOrderHistory(supabase, order.id) : Promise.resolve([])
	]);

	const unresolvedRequestedSkus = findUnresolvedRequestedSkus(
		lines.filter((line) => Number(line.qty) > 0),
		matchedProducts.map((product) => product.sku)
	);

	return json({
		ok: true,
		order,
		lines,
		child_backorders: childBackordersRes.data ?? [],
		unresolved_requested_skus: unresolvedRequestedSkus,
		history,
		quote_approvals: quoteApprovals,
		quote_send_logs: quoteSendLogs
	});
};

export const PATCH: RequestHandler = async ({ request, params, fetch }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const bodyRes = await readAgentJsonBody(request);
	if (!bodyRes.ok) return bodyRes.response;
	const { body } = bodyRes;

	const requestorRes = await resolveAgentRequestor(supabase, request, body);
	if (!requestorRes.ok) return requestorRes.response;
	const { requestor } = requestorRes;

	const loaded = await loadOrderAndLinesByIdOrNumber(supabase, params.id);
	if (!loaded.ok) {
		return json({ ok: false, error: loaded.error }, { status: loaded.status });
	}
	const { order: existingOrder, lines: existingLines } = loaded;

	if (
		isOrderMaropostSourceOfTruth({
			status: existingOrder.status,
			maropostOrderId: existingOrder.maropost_order_id
		})
	) {
		return json(
			{ ok: false, error: 'This order is managed in Maropost and is read-only in this app.' },
			{ status: 403 }
		);
	}

	if (
		isOrderLocallyCancelled({
			status: existingOrder.status,
			maropostOrderId: existingOrder.maropost_order_id
		})
	) {
		return json(
			{
				ok: false,
				error: 'This order is Cancelled. Reopen it for review before editing.'
			},
			{ status: 403 }
		);
	}

	const existingOrderStatus: OrderStatus = ORDER_STATUS_OPTIONS.includes(
		existingOrder.status as OrderStatus
	)
		? (existingOrder.status as OrderStatus)
		: 'For Review';

	const existingSkus = existingLines.map((line) => line.sku).filter(Boolean);
	const [customerRes, activeShippingOptions, catalogMap, existingCatalogProducts] =
		await Promise.all([
			resolveAgentCustomer(supabase, body),
			loadActiveShippingOptions(supabase),
			lookupCatalogProductMapForBody(supabase, body),
			existingSkus.length > 0 ? lookupActiveProductsBySkus(supabase, existingSkus) : Promise.resolve([])
		]);

	if (!customerRes.ok) {
		return json({ ok: false, error: customerRes.error }, { status: customerRes.status });
	}

	const activeCatalogSkuSet = new Set(
		existingCatalogProducts.map((product) => product.sku.trim().toLowerCase())
	);
	const baseValues = dbOrderAndLinesToFormValues(existingOrder, existingLines, activeCatalogSkuSet);
	const defaultOption = getDefaultShippingOption(activeShippingOptions);

	const formData = buildOrderFormDataFromAgentPayload({
		body,
		baseValues,
		matchedCustomer: customerRes.customer,
		catalogProductsBySku: catalogMap,
		defaultShippingOption: defaultOption?.name ?? existingOrder.shipping_option
	});

	const validated = parseAndValidateOrderForm(formData, {
		statusOverride: existingOrderStatus
	});

	if (!validated.ok) {
		return json(
			{ ok: false, error: validated.error, fieldErrors: validated.fieldErrors },
			{ status: 400 }
		);
	}

	const shouldSyncExistingQuote = shouldSyncExistingMaropostQuoteOnSave({
		existingStatus: existingOrder.status,
		effectiveStatus: validated.data.status,
		existingMaropostOrderId: existingOrder.maropost_order_id
	});

	if (shouldSyncExistingQuote && validated.data.status !== 'Cancelled') {
		const activeCatalogProducts = await lookupActiveProductsBySkus(
			supabase,
			validated.data.lines.map((line) => line.sku)
		);
		const unresolvedSkus = findUnresolvedRequestedSkus(
			validated.data.lines,
			activeCatalogProducts.map((product) => product.sku)
		);
		if (unresolvedSkus.length > 0) {
			const message = `All "Will be requested" products must be resolved before updating this Maropost-synced Quote. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`;
			return json({ ok: false, error: message, fieldErrors: { lines: message } }, { status: 400 });
		}
	}

	const matchedActive = findShippingOptionByName(
		activeShippingOptions,
		validated.data.shipping_option
	);
	const normalizedExistingOption = normalizeShippingOption(existingOrder.shipping_option, '');

	let resolvedShipping: {
		shippingOption: string;
		shippingCost: number;
		taxFreeShipping: boolean;
	};

	if (matchedActive) {
		const netProductSubtotal = computeNetProductSubtotal(validated.data.lines);
		const rate = resolveShippingRateForOption(
			matchedActive,
			netProductSubtotal,
			validated.data.shipping_cost,
			{
				taxInclusive: validated.data.tax_inclusive,
				taxRate: validated.data.tax_rate
			}
		);
		resolvedShipping = {
			shippingOption: matchedActive.name,
			shippingCost: rate.cost,
			taxFreeShipping: rate.taxFree
		};
	} else if (
		normalizedExistingOption.toLowerCase() === validated.data.shipping_option.trim().toLowerCase()
	) {
		resolvedShipping = {
			shippingOption: normalizedExistingOption,
			shippingCost: Number(existingOrder.shipping_cost ?? 0),
			taxFreeShipping: existingOrder.tax_free_shipping
		};
	} else {
		return json(
			{
				ok: false,
				error: `Selected shipping option "${validated.data.shipping_option}" is inactive or no longer exists.`,
				fieldErrors: {
					shipping_option: 'Please select an active shipping option.'
				}
			},
			{ status: 400 }
		);
	}

	if (validated.data.create_new_customer) {
		const usernameConflict = await checkInlineCustomerUsernameConflict({
			supabase,
			fetch,
			username: validated.data.new_customer_username
		});
		if (usernameConflict) {
			return json(
				{
					ok: false,
					error: usernameConflict.error,
					fieldErrors: {
						new_customer_username: usernameConflict.fieldError
					}
				},
				{ status: 400 }
			);
		}
	}

	const result = await updateOrderWithLines(
		supabase,
		existingOrder.id,
		validated.data,
		resolvedShipping
	);
	if (!result.ok) {
		return json(
			{
				ok: false,
				error: result.error,
				...(result.fieldErrors ? { fieldErrors: result.fieldErrors } : {})
			},
			{ status: result.status }
		);
	}

	const savedTotals = calculateOrderTotals(validated.data.lines, {
		taxInclusive: validated.data.tax_inclusive,
		taxRate: validated.data.tax_rate,
		shippingCost: resolvedShipping.shippingCost,
		shippingDiscountAmount: 0,
		taxFreeShipping: resolvedShipping.taxFreeShipping,
		surchargePercent: validated.data.surcharge_percent,
		amountPaid: Number(existingOrder.amount_paid ?? 0)
	});
	const editDiff = computeOrderEditDiff(
		buildSnapshotFromDbOrder(existingOrder, existingLines),
		buildSnapshotFromValidatedOrder(validated.data, resolvedShipping, savedTotals.grandTotal)
	);

	let maropostResult: Record<string, unknown> | null = null;
	const events: RecordOrderHistoryInput[] = [];

	if (editDiff.hasChanges) {
		events.push({
			orderId: existingOrder.id,
			eventType: 'order_updated',
			category: 'edit',
			severity: 'info',
			title: 'Order updated',
			description: editDiff.summary,
			actor: requestor.historyActor,
			metadata: {
				fieldChanges: editDiff.fieldChanges,
				lineChanges: editDiff.lineChanges,
				totalBefore: editDiff.totalBefore,
				totalAfter: editDiff.totalAfter,
				viaAgentApi: true
			}
		});
	}

	if (shouldSyncExistingQuote) {
		const maropostSync = await syncUpdatedQuoteToMaropost({
			supabase,
			writeClient: supabase,
			fetch,
			orderId: existingOrder.id,
			targetStatus: validated.data.status
		});

		if (!maropostSync.ok) {
			events.push({
				orderId: existingOrder.id,
				eventType: 'maropost_sync_failed',
				category: 'maropost',
				severity: 'error',
				title: 'Maropost quote sync failed',
				description: maropostSync.error,
				actor: requestor.historyActor,
				metadata: { error: maropostSync.error, viaAgentApi: true }
			});
			await recordOrderHistoryEvents(supabase, events);
			return json(
				{
					ok: false,
					error: maropostSync.error,
					maropost_error: maropostSync.error,
					saved_locally: true
				},
				{ status: maropostSync.status }
			);
		}

		maropostResult = {
			action: maropostSync.action,
			maropostOrderId: maropostSync.maropostOrderId,
			previousMaropostOrderId: maropostSync.previousMaropostOrderId,
			childBackorder: maropostSync.childBackorder,
			warnings: maropostSync.warnings
		};

		if (maropostSync.action === 'updated_in_place') {
			events.push({
				orderId: existingOrder.id,
				eventType: 'maropost_quote_updated',
				category: 'maropost',
				severity: 'success',
				title: 'Updated Maropost Quote in place',
				description: `Maropost Quote ${maropostSync.maropostOrderId}`,
				actor: requestor.historyActor,
				metadata: {
					maropostOrderId: maropostSync.maropostOrderId,
					warnings: maropostSync.warnings,
					viaAgentApi: true
				}
			});
		} else if (maropostSync.action === 'cancelled_to_backorder') {
			events.push({
				orderId: existingOrder.id,
				eventType: 'maropost_cancelled_to_backorder',
				category: 'maropost',
				severity: 'warning',
				title: 'Cancelled Maropost Quote to Backorder',
				description: `Cancelled ${maropostSync.previousMaropostOrderId} and held locally as Backorder`,
				actor: requestor.historyActor,
				metadata: {
					previousMaropostOrderId: maropostSync.previousMaropostOrderId,
					warnings: maropostSync.warnings,
					viaAgentApi: true
				}
			});
		} else {
			events.push({
				orderId: existingOrder.id,
				eventType: 'maropost_quote_replaced',
				category: 'maropost',
				severity: 'success',
				title: 'Replaced Maropost Quote',
				description: `Created ${maropostSync.maropostOrderId} (cancelled ${maropostSync.previousMaropostOrderId})`,
				actor: requestor.historyActor,
				metadata: {
					maropostOrderId: maropostSync.maropostOrderId,
					previousMaropostOrderId: maropostSync.previousMaropostOrderId,
					childBackorder: maropostSync.childBackorder,
					warnings: maropostSync.warnings,
					viaAgentApi: true
				}
			});
		}
	}

	await recordOrderHistoryEvents(supabase, events);

	const refreshed = await loadOrderAndLinesByIdOrNumber(supabase, String(existingOrder.id));

	return json({
		ok: true,
		order: refreshed.ok ? refreshed.order : existingOrder,
		lines: refreshed.ok ? refreshed.lines : existingLines,
		diff: {
			hasChanges: editDiff.hasChanges,
			summary: editDiff.summary,
			fieldChanges: editDiff.fieldChanges,
			lineChanges: editDiff.lineChanges
		},
		maropost_result: maropostResult
	});
};

export const DELETE: RequestHandler = async ({ request, params }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const bodyRes = await readAgentJsonBody(request, { allowEmpty: true });
	if (!bodyRes.ok) return bodyRes.response;

	const requestorRes = await resolveAgentRequestor(supabase, request, bodyRes.body);
	if (!requestorRes.ok) return requestorRes.response;

	const loaded = await loadOrderAndLinesByIdOrNumber(supabase, params.id);
	if (!loaded.ok) {
		return json({ ok: false, error: loaded.error }, { status: loaded.status });
	}
	const { order } = loaded;

	if (
		isOrderMaropostSourceOfTruth({
			status: order.status,
			maropostOrderId: order.maropost_order_id
		})
	) {
		return json(
			{
				ok: false,
				error: 'This order is managed in Maropost and cannot be deleted from this app.'
			},
			{ status: 403 }
		);
	}

	const { error: deleteError } = await supabase.from('orders').delete().eq('id', order.id);
	if (deleteError) {
		return json({ ok: false, error: deleteError.message }, { status: 500 });
	}

	return json({
		ok: true,
		deleted: true,
		order_id: order.id,
		order_number: order.order_number
	});
};
