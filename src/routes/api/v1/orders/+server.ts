import { json } from '@sveltejs/kit';
import { buildOrderFormDataFromAgentPayload } from '#lib/orders/agent-api.ts';
import { calculateOrderTotals } from '#lib/orders/calculations.ts';
import {
	buildOrderCustomerDisplayName,
	createEmptyOrderFormValues,
	formatCurrency
} from '#lib/orders/constants.ts';
import { findUnresolvedRequestedSkus } from '#lib/orders/quote-ready-email.ts';
import { resolveNewOrderSubmission } from '#lib/orders/status-flow.ts';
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
import { sanitizeSearchQuery } from '#lib/server/customers.ts';
import {
	recordOrderHistoryEvents,
	type RecordOrderHistoryInput
} from '#lib/server/order-history.ts';
import { notifyOrderForReview } from '#lib/server/order-notifications.ts';
import { computeNetProductSubtotal, createOrderWithLines } from '#lib/server/orders.ts';
import { lookupActiveProductsBySkus } from '#lib/server/products.ts';
import { loadActiveShippingOptions } from '#lib/server/shipping.ts';
import {
	findShippingOptionByName,
	getDefaultShippingOption,
	resolveShippingRateForOption
} from '#lib/shipping/constants.ts';
import type { RequestHandler } from './$types';

function readBoolFlag(value: unknown, fallback: boolean): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		if (normalized === 'true' || normalized === '1' || normalized === 'on' || normalized === 'yes') {
			return true;
		}
		if (normalized === 'false' || normalized === '0' || normalized === 'off' || normalized === 'no') {
			return false;
		}
	}
	return fallback;
}

export const GET: RequestHandler = async ({ request, url }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const qRaw = url.searchParams.get('q')?.trim() ?? '';
	const statusFilter = url.searchParams.get('status')?.trim() ?? '';
	const customerIdRaw = url.searchParams.get('customer_id')?.trim() ?? '';
	const requestorEmail = url.searchParams.get('requestor_email')?.trim() ?? '';
	const orderNumber = url.searchParams.get('order_number')?.trim() ?? '';
	const maropostOrderId = url.searchParams.get('maropost_order_id')?.trim() ?? '';
	const includeCancelledRaw = url.searchParams.get('include_cancelled')?.trim().toLowerCase() ?? 'true';
	const includeCancelled = includeCancelledRaw !== 'false' && includeCancelledRaw !== '0';

	const limitRaw = url.searchParams.get('limit')?.trim() ?? '';
	const parsedLimit = /^\d+$/.test(limitRaw) ? Number.parseInt(limitRaw, 10) : 25;
	const limit = Math.max(1, Math.min(parsedLimit, 100));

	const offsetRaw = url.searchParams.get('offset')?.trim() ?? '';
	const parsedOffset = /^\d+$/.test(offsetRaw) ? Number.parseInt(offsetRaw, 10) : 0;
	const offset = Math.max(0, parsedOffset);

	let query = supabase
		.from('orders')
		.select('*', { count: 'exact' })
		.order('created_at', { ascending: false })
		.order('id', { ascending: false })
		.range(offset, offset + limit - 1);

	if (statusFilter) {
		query = query.eq('status', statusFilter);
	} else if (!includeCancelled) {
		query = query.neq('status', 'Cancelled');
	}

	if (customerIdRaw) {
		if (!/^\d+$/.test(customerIdRaw)) {
			return json({ ok: false, error: 'customer_id must be a positive integer.' }, { status: 400 });
		}
		query = query.eq('customer_id', Number.parseInt(customerIdRaw, 10));
	}

	if (requestorEmail) {
		query = query.ilike('requestor_email', requestorEmail);
	}

	if (orderNumber) {
		query = query.ilike('order_number', orderNumber);
	}

	if (maropostOrderId) {
		query = query.ilike('maropost_order_id', maropostOrderId);
	}

	const sanitizedQuery = sanitizeSearchQuery(qRaw);
	if (sanitizedQuery) {
		const pattern = `%${sanitizedQuery}%`;
		query = query.or(
			[
				`order_number.ilike.${pattern}`,
				`maropost_order_id.ilike.${pattern}`,
				`billing_company.ilike.${pattern}`,
				`billing_first_name.ilike.${pattern}`,
				`billing_last_name.ilike.${pattern}`,
				`billing_email.ilike.${pattern}`,
				`shipping_company.ilike.${pattern}`,
				`shipping_first_name.ilike.${pattern}`,
				`shipping_last_name.ilike.${pattern}`,
				`purchase_order_number.ilike.${pattern}`,
				`requestor_email.ilike.${pattern}`,
				`requestor_name.ilike.${pattern}`
			].join(',')
		);
	}

	const { data, error, count } = await query;
	if (error) {
		return json({ ok: false, error: error.message }, { status: 500 });
	}

	return json({
		ok: true,
		orders: data ?? [],
		total: count ?? 0,
		limit,
		offset
	});
};

export const POST: RequestHandler = async ({ request, url, fetch }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const bodyRes = await readAgentJsonBody(request);
	if (!bodyRes.ok) return bodyRes.response;
	const { body } = bodyRes;

	const requestorRes = await resolveAgentRequestor(supabase, request, body);
	if (!requestorRes.ok) return requestorRes.response;
	const { requestor } = requestorRes;

	const submission = resolveNewOrderSubmission({
		skipReview: readBoolFlag(body.skip_review, false),
		skipCustomerConfirmation: readBoolFlag(body.skip_customer_confirmation, false)
	});
	const shouldNotify = readBoolFlag(body.notify, true);

	const [customerRes, shippingOptions, catalogMap] = await Promise.all([
		resolveAgentCustomer(supabase, body),
		loadActiveShippingOptions(supabase),
		lookupCatalogProductMapForBody(supabase, body)
	]);

	if (!customerRes.ok) {
		return json({ ok: false, error: customerRes.error }, { status: customerRes.status });
	}

	const defaultOption = getDefaultShippingOption(shippingOptions);
	const baseValues = createEmptyOrderFormValues(defaultOption?.name);
	if (defaultOption?.pricing_mode === 'manual') {
		baseValues.shipping_cost = defaultOption.default_cost.toFixed(2);
	}

	const formData = buildOrderFormDataFromAgentPayload({
		body,
		baseValues,
		matchedCustomer: customerRes.customer,
		catalogProductsBySku: catalogMap,
		defaultShippingOption: defaultOption?.name ?? '',
		defaultShippingCost:
			defaultOption?.pricing_mode === 'manual' ? defaultOption.default_cost.toFixed(2) : '0.00'
	});

	const validated = parseAndValidateOrderForm(formData, {
		statusOverride: 'For Review'
	});

	if (!validated.ok) {
		return json(
			{
				ok: false,
				error: validated.error,
				fieldErrors: validated.fieldErrors
			},
			{ status: 400 }
		);
	}

	if (submission.requiresResolvedRequestedLines) {
		const activeCatalogProducts = await lookupActiveProductsBySkus(
			supabase,
			validated.data.lines.map((line) => line.sku)
		);
		const unresolvedSkus = findUnresolvedRequestedSkus(
			validated.data.lines,
			activeCatalogProducts.map((product) => product.sku)
		);
		if (unresolvedSkus.length > 0) {
			const message = `Cannot skip review while "Will be requested" products are on this order. Replace them with catalog products or set skip_review=false. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`;
			return json(
				{
					ok: false,
					error: message,
					fieldErrors: { lines: message }
				},
				{ status: 400 }
			);
		}
	}

	const matchedOption = findShippingOptionByName(shippingOptions, validated.data.shipping_option);
	if (!matchedOption) {
		return json(
			{
				ok: false,
				error: `Selected shipping option "${validated.data.shipping_option}" is inactive or does not exist.`,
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

	const netProductSubtotal = computeNetProductSubtotal(validated.data.lines);
	const resolvedRate = resolveShippingRateForOption(
		matchedOption,
		netProductSubtotal,
		validated.data.shipping_cost,
		{
			taxInclusive: validated.data.tax_inclusive,
			taxRate: validated.data.tax_rate
		}
	);

	const result = await createOrderWithLines(
		supabase,
		requestor.matchedUserId,
		{ ...validated.data, status: submission.status },
		{
			shippingOption: matchedOption.name,
			shippingCost: resolvedRate.cost,
			taxFreeShipping: resolvedRate.taxFree
		},
		{
			requestor: {
				email: requestor.emailAddress,
				name: requestor.profileName
			}
		}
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

	const fallbackTotals =
		result.grandTotal == null || result.taxAmount == null
			? calculateOrderTotals(validated.data.lines, {
					taxInclusive: validated.data.tax_inclusive,
					taxRate: validated.data.tax_rate,
					shippingCost: resolvedRate.cost,
					shippingDiscountAmount: 0,
					taxFreeShipping: resolvedRate.taxFree,
					surchargePercent: validated.data.surcharge_percent,
					amountPaid: 0
				})
			: null;
	const grandTotal = result.grandTotal ?? fallbackTotals!.grandTotal;
	const taxAmount = result.taxAmount ?? fallbackTotals!.taxAmount;

	const reviewNotification =
		submission.shouldNotifyForReview && shouldNotify
			? await notifyOrderForReview({
					supabase,
					orderId: result.orderId,
					orderNumber: result.orderNumber ?? `#${result.orderId}`,
					orderType: validated.data.order_type,
					trigger: 'created',
					customerDisplayName: buildOrderCustomerDisplayName(validated.data),
					actorUserId: requestor.matchedUserId,
					actorEmail: requestor.emailAddress,
					actorName: requestor.profileName,
					salesChannel: validated.data.sales_channel,
					purchaseOrderNumber: validated.data.purchase_order_number,
					dateRequired: validated.data.date_required,
					shippingOption: matchedOption.name,
					shippingCost: resolvedRate.cost,
					lines: validated.data.lines,
					grandTotal,
					taxAmount,
					taxInclusive: validated.data.tax_inclusive,
					customerInstructions: validated.data.customer_instructions,
					internalNotes: validated.data.internal_notes,
					origin: url.origin
				})
			: null;

	const lineCount = validated.data.lines.length;
	const lineSummary = `${lineCount} item${lineCount === 1 ? '' : 's'} · ${formatCurrency(grandTotal, 2)}`;
	const createdDescription =
		submission.status === 'Quote Approved'
			? `Created as Quote Approved — review & customer confirmation skipped (${lineSummary})`
			: submission.status === 'Quote Ready'
				? `Created as Quote Ready — review skipped (${lineSummary})`
				: `Submitted as For Review (${lineSummary})`;

	const historyEvents: RecordOrderHistoryInput[] = [
		{
			orderId: result.orderId,
			eventType: 'order_created',
			category: 'status',
			severity: 'success',
			title: `${validated.data.order_type} created`,
			description: createdDescription,
			actor: requestor.historyActor,
			metadata: {
				orderNumber: result.orderNumber ?? `#${result.orderId}`,
				orderType: validated.data.order_type,
				status: submission.status,
				skippedReview: submission.skipReview,
				skippedCustomerConfirmation: submission.skipCustomerConfirmation,
				viaAgentApi: true,
				lineCount,
				grandTotal
			}
		}
	];

	if (reviewNotification) {
		if (reviewNotification.sent) {
			historyEvents.push({
				orderId: result.orderId,
				eventType: 'email_for_review_sent',
				category: 'email',
				severity: 'info',
				title: 'For Review email sent',
				description: `Notified ${reviewNotification.recipients.join(', ')}`,
				actor: requestor.historyActor,
				metadata: {
					recipients: reviewNotification.recipients,
					fromEmail: reviewNotification.fromEmail ?? null,
					viaAgentApi: true
				}
			});
		} else {
			historyEvents.push({
				orderId: result.orderId,
				eventType: 'email_for_review_failed',
				category: 'email',
				severity: 'warning',
				title: 'For Review email not sent',
				description: reviewNotification.warning ?? 'Notification email was not sent.',
				actor: requestor.historyActor,
				metadata: {
					recipients: reviewNotification.recipients,
					warning: reviewNotification.warning ?? null,
					viaAgentApi: true
				}
			});
		}
	}

	await recordOrderHistoryEvents(supabase, historyEvents);

	const loaded = await loadOrderAndLinesByIdOrNumber(supabase, String(result.orderId));

	return json(
		{
			ok: true,
			order: loaded.ok ? loaded.order : { id: result.orderId, order_number: result.orderNumber },
			lines: loaded.ok ? loaded.lines : [],
			notification: reviewNotification
		},
		{ status: 201 }
	);
};
