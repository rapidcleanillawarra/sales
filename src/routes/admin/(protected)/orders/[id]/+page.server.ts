import { error, fail, redirect } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import { isSuperAdmin } from '#lib/auth/rbac.ts';
import { calculateOrderTotals } from '#lib/orders/calculations.ts';
import {
	ORDER_FIELD_LIMITS,
	ORDER_LINE_STATUS_OPTIONS,
	ORDER_STATUS_OPTIONS,
	ORDER_TYPE_OPTIONS,
	buildOrderCustomerDisplayName,
	createEmptyOrderLine,
	isOrderLockedForRole,
	normalizeShippingOption,
	type OrderFormValues,
	type OrderLineDraft,
	type OrderLineStatus,
	type OrderStatus,
	type OrderType
} from '#lib/orders/constants.ts';
import { shouldNotifyOrderForReview } from '#lib/orders/for-review-email.ts';
import {
	extractRemoteMaropostStatusFromResponse,
	isMaropostQuoteSyncStatus,
	isOrderMaropostSourceOfTruth,
	shouldCreateMaropostOrderOnSave,
	shouldSyncExistingMaropostQuoteOnSave
} from '#lib/orders/maropost-order.ts';
import {
	canCancelOrder,
	canMarkQuoteApproved,
	canOverrideOrderStatus,
	canReopenCancelledOrder,
	canSubmitForReview,
	isOrderLocallyCancelled,
	isValidOverrideTargetStatus
} from '#lib/orders/status-flow.ts';
import {
	findUnresolvedRequestedSkus,
	normalizeUnderReviewSubmitIntent,
	resolveUnderReviewSubmission
} from '#lib/orders/quote-ready-email.ts';
import { parseAndValidateOrderForm } from '#lib/orders/validation.ts';
import { requireAdmin, requireRole } from '#lib/server/auth.ts';
import { checkInlineCustomerUsernameConflict } from '#lib/server/customer-maropost.ts';
import {
	buildCustomerQuotePreviewData,
	loadOrderQuoteApprovals,
	loadOrderQuoteSendLogs,
	lookupCatalogImagesBySkus
} from '#lib/server/customer-quote.ts';
import {
	computeOrderEditDiff,
	type OrderEditDiffResult
} from '#lib/orders/order-history.ts';
import { computeQuoteSnapshotHash } from '#lib/orders/quote-approval.ts';
import { getStoredEmailSettings, resolveTenantEmailDomains } from '#lib/server/email.ts';
import {
	convertMaropostQuoteToNewOrder,
	executeOrderMaropostPush,
	syncOrderFromMaropost,
	syncUpdatedQuoteToMaropost,
	type SyncOrderFromMaropostResult
} from '#lib/server/maropost-orders.ts';
import {
	buildSnapshotFromDbOrder,
	buildSnapshotFromValidatedOrder,
	loadOrderHistory,
	recordOrderHistoryEvent,
	recordOrderHistoryEvents,
	resolveHistoryActor,
	type HistoryActor,
	type RecordOrderHistoryInput
} from '#lib/server/order-history.ts';
import {
	loadOrderCreatorSummary,
	notifyOrderCreatorQuoteReady,
	notifyOrderForReview
} from '#lib/server/order-notifications.ts';
import { markNotificationsRead } from '#lib/server/notifications.ts';
import { loadOrderEmails } from '#lib/server/order-email-sync.ts';
import {
	cleanupUploadedOrderLineImages,
	extractAndValidateLineImageUploads,
	uploadOrderLineImages
} from '#lib/server/order-line-images.ts';
import {
	computeNetProductSubtotal,
	loadCustomerWithAddresses,
	updateOrderWithLines
} from '#lib/server/orders.ts';
import { lookupActiveProductsBySkus } from '#lib/server/products.ts';
import { loadActiveShippingOptions } from '#lib/server/shipping.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import {
	findShippingOptionByName,
	normalizeShippingCostForOrderTaxMode,
	resolveShippingRateForOption,
	type ShippingOptionItem
} from '#lib/shipping/constants.ts';
import type { Actions, PageServerLoad } from './$types';

function parseOrderId(raw: string): number | null {
	if (!/^\d+$/.test(raw)) return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

async function revokeOpenQuoteApprovalLinks(
	supabase: SupabaseClient<Database>,
	orderId: number,
	revokedAt: string
): Promise<void> {
	const writer = getSupabaseAdminClient() ?? supabase;
	await writer
		.from('order_quote_approvals')
		.update({ revoked_at: revokedAt })
		.eq('order_id', orderId)
		.is('approved_at', null)
		.is('responded_at', null)
		.is('revoked_at', null);
}

async function loadOrderAndLinesForAction(
	supabase: SupabaseClient<Database>,
	orderId: number
) {
	const [orderRes, linesRes] = await Promise.all([
		supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
		supabase
			.from('order_lines')
			.select('*')
			.eq('order_id', orderId)
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true })
	]);
	return { orderRes, linesRes };
}

export const load: PageServerLoad = async ({ locals, params, url, parent, fetch }) => {
	const { user, role } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const orderId = parseOrderId(params.id);
	if (!orderId) {
		error(404, 'Order not found.');
	}

	const [orderRes, linesRes, activeShippingOptions, parentData] = await Promise.all([
		supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
		supabase
			.from('order_lines')
			.select('*')
			.eq('order_id', orderId)
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true }),
		loadActiveShippingOptions(supabase),
		parent()
	]);

	if (orderRes.error) {
		error(500, orderRes.error.message);
	}
	if (!orderRes.data) {
		error(404, 'Order not found.');
	}
	if (linesRes.error) {
		error(500, linesRes.error.message);
	}

	let order = orderRes.data;
	let dbLines = linesRes.data ?? [];

	const shouldPullFromMaropost = isOrderMaropostSourceOfTruth({
		status: order.status,
		maropostOrderId: order.maropost_order_id
	});
	let pullResult: SyncOrderFromMaropostResult | null = null;
	if (shouldPullFromMaropost) {
		const writeClient = getSupabaseAdminClient() ?? supabase;
		pullResult = await syncOrderFromMaropost({
			supabase,
			writeClient,
			fetch,
			order,
			existingLines: dbLines
		});
		if (pullResult.ok && !pullResult.skipped) {
			order = pullResult.updatedOrder;
			dbLines = pullResult.updatedLines;
		}
	}

	const isSourceOfTruth = isOrderMaropostSourceOfTruth({
		status: order.status,
		maropostOrderId: order.maropost_order_id
	});
	const rawMaropostStatus =
		pullResult && pullResult.ok && !pullResult.skipped
			? pullResult.rawMaropostStatus
			: extractRemoteMaropostStatusFromResponse(order.maropost_response);

	const lineSkus = dbLines.map((line) => line.sku).filter(Boolean);

	const rootOrderId = order.parent_order_id ?? order.id;

	const [
		initialCustomer,
		matchedCatalogProducts,
		creatorSummary,
		parentOrderRes,
		relatedBackordersRes,
		orderEmails,
		storedEmailSettings,
		currentUserSummary,
		quoteSendLogs,
		quoteApprovals,
		orderHistory,
		tenantDomainsRes
	] = await Promise.all([
		order.customer_id
			? loadCustomerWithAddresses(supabase, order.customer_id)
			: Promise.resolve(null),
		lineSkus.length > 0 ? lookupActiveProductsBySkus(supabase, lineSkus) : Promise.resolve([]),
		isSuperAdmin(role)
			? loadOrderCreatorSummary(supabase, order.created_by).then((summary) =>
					summary ??
					(order.requestor_email?.trim()
						? {
								name: order.requestor_name?.trim() || null,
								email: order.requestor_email.trim()
							}
						: null)
				)
			: Promise.resolve(null),
		order.parent_order_id
			? supabase
					.from('orders')
					.select('id, order_number, status, maropost_order_id, grand_total, created_at')
					.eq('id', order.parent_order_id)
					.maybeSingle()
			: Promise.resolve({ data: null, error: null }),
		supabase
			.from('orders')
			.select(
				'id, order_number, status, maropost_order_id, tax_inclusive, tax_rate, tax_amount, product_subtotal, discount_subtotal, grand_total, created_at'
			)
			.eq('parent_order_id', rootOrderId)
			.neq('id', order.id)
			.order('id', { ascending: true }),
		loadOrderEmails(supabase, order.id),
		getStoredEmailSettings(supabase),
		loadOrderCreatorSummary(supabase, user.id),
		loadOrderQuoteSendLogs(supabase, order.id),
		loadOrderQuoteApprovals(supabase, order.id),
		loadOrderHistory(supabase, order.id),
		resolveTenantEmailDomains(supabase).catch(() => null)
	]);

	const parentOrder = parentOrderRes.data
		? {
				id: parentOrderRes.data.id,
				orderNumber: parentOrderRes.data.order_number,
				status: parentOrderRes.data.status,
				maropostOrderId: parentOrderRes.data.maropost_order_id,
				grandTotal: Number(parentOrderRes.data.grand_total ?? 0),
				createdAt: parentOrderRes.data.created_at
			}
		: null;

	const matchedCatalogBySku = new Map(
		matchedCatalogProducts.map((product) => [product.sku.trim().toLowerCase(), product])
	);

	const childBackorderRows = relatedBackordersRes.data ?? [];
	const childLinesByOrderId = new Map<
		number,
		Array<{
			id: number;
			sku: string;
			name: string;
			qty: number;
			unitPrice: number;
			buyPrice: number | null;
			discountType: 'percent' | 'amount';
			discountPercent: number;
			discountAmount: number;
			couponDiscount: number;
			lineTotal: number;
			taxFree: boolean;
			lineNote: string | null;
			imageUrl: string | null;
		}>
	>();

	if (childBackorderRows.length > 0) {
		const { data: childLinesRows } = await supabase
			.from('order_lines')
			.select(
				'id, order_id, sort_order, sku, name, qty, unit_price, buy_price, discount_type, discount_percent, discount_amount, coupon_discount, line_total, tax_free, line_note, image_url'
			)
			.in(
				'order_id',
				childBackorderRows.map((row) => row.id)
			)
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true });

		const missingChildSkus = [
			...new Set(
				(childLinesRows ?? [])
					.map((row) => row.sku.trim())
					.filter((sku) => sku.length > 0 && !matchedCatalogBySku.has(sku.toLowerCase()))
			)
		];
		if (missingChildSkus.length > 0) {
			const extraCatalogProducts = await lookupActiveProductsBySkus(supabase, missingChildSkus);
			for (const product of extraCatalogProducts) {
				matchedCatalogBySku.set(product.sku.trim().toLowerCase(), product);
			}
		}

		for (const row of childLinesRows ?? []) {
			const matchedProduct = matchedCatalogBySku.get(row.sku.trim().toLowerCase());
			const savedBuyPrice = Number(row.buy_price ?? 0);
			const buyPrice = matchedProduct
				? Number(matchedProduct.default_purchase_price ?? 0)
				: Number.isFinite(savedBuyPrice) && savedBuyPrice > 0
					? savedBuyPrice
					: null;
			const bucket = childLinesByOrderId.get(row.order_id) ?? [];
			bucket.push({
				id: row.id,
				sku: row.sku,
				name: row.name,
				qty: Number(row.qty ?? 0),
				unitPrice: Number(row.unit_price ?? 0),
				buyPrice,
				discountType: row.discount_type === 'amount' ? 'amount' : 'percent',
				discountPercent: Number(row.discount_percent ?? 0),
				discountAmount: Number(row.discount_amount ?? 0),
				couponDiscount: Number(row.coupon_discount ?? 0),
				lineTotal: Number(row.line_total ?? 0),
				taxFree: Boolean(row.tax_free),
				lineNote: row.line_note ?? null,
				imageUrl: row.image_url ?? matchedProduct?.image_url ?? null
			});
			childLinesByOrderId.set(row.order_id, bucket);
		}
	}

	const childBackorders = childBackorderRows.map((row) => ({
		id: row.id,
		orderNumber: row.order_number,
		status: row.status,
		maropostOrderId: row.maropost_order_id,
		taxInclusive: Boolean(row.tax_inclusive),
		taxRate: Number(row.tax_rate ?? 0),
		taxAmount: Number(row.tax_amount ?? 0),
		productSubtotal: Number(row.product_subtotal ?? 0),
		discountSubtotal: Number(row.discount_subtotal ?? 0),
		grandTotal: Number(row.grand_total ?? 0),
		createdAt: row.created_at,
		lines: childLinesByOrderId.get(row.id) ?? []
	}));

	const lines: OrderLineDraft[] = dbLines.map((line) => {
		const matchedProduct = matchedCatalogBySku.get(line.sku.trim().toLowerCase());
		const savedBuyPrice = Number(line.buy_price ?? 0);
		const buyPrice = matchedProduct
			? Number(matchedProduct.default_purchase_price ?? 0).toFixed(2)
			: Number.isFinite(savedBuyPrice) && savedBuyPrice > 0
				? savedBuyPrice.toFixed(2)
				: '';
		const savedUnitPrice = Number(line.unit_price ?? 0);
		const unitPrice =
			!matchedProduct && (!Number.isFinite(savedUnitPrice) || savedUnitPrice <= 0)
				? ''
				: String(savedUnitPrice);
		return {
			clientKey: `db-line-${line.id}`,
			id: line.id,
			status: ORDER_LINE_STATUS_OPTIONS.includes(line.status as OrderLineStatus)
				? (line.status as OrderLineStatus)
				: 'New',
			qty: String(line.qty),
			bko: String(line.bko),
			sku: line.sku,
			name: line.name,
			warehouse: line.warehouse,
			buy_price: buyPrice,
			unit_price: unitPrice,
			discount_type: line.discount_type === 'amount' ? 'amount' : 'percent',
			discount_percent: String(Number(line.discount_percent ?? 0)),
			discount_amount: String(Number(line.discount_amount ?? 0)),
			coupon_discount: Number(line.coupon_discount ?? 0).toFixed(2),
			tax_free: line.tax_free,
			line_note: line.line_note ?? '',
			image_url: line.image_url ?? matchedProduct?.image_url ?? null,
			from_catalog: Boolean(matchedProduct),
			ignore_backorder: Boolean(line.ignore_backorder)
		};
	});

	const orderType: OrderType = ORDER_TYPE_OPTIONS.includes(order.order_type as OrderType)
		? (order.order_type as OrderType)
		: 'Sales Order';

	const orderStatus: OrderStatus = ORDER_STATUS_OPTIONS.includes(order.status as OrderStatus)
		? (order.status as OrderStatus)
		: 'For Review';

	const normalizedOrderOption = normalizeShippingOption(
		order.shipping_option,
		activeShippingOptions[0]?.name ?? 'North'
	);
	const matchedActiveShipping = findShippingOptionByName(
		activeShippingOptions,
		normalizedOrderOption
	);
	const shippingOptions: ShippingOptionItem[] = matchedActiveShipping
		? activeShippingOptions
		: [
				...activeShippingOptions,
				{
					id: -1,
					name: normalizedOrderOption,
					description: 'Saved on this order (currently inactive)',
					pricing_mode: 'flat',
					default_cost: Number(order.shipping_cost ?? 0),
					tax_free: order.tax_free_shipping,
					tax_inclusive: order.tax_inclusive,
					is_active: false,
					is_default: false,
					sort_order: 9999,
					tiers: []
				}
			];

	const initialShippingCost =
		matchedActiveShipping?.pricing_mode === 'manual'
			? normalizeShippingCostForOrderTaxMode(Number(order.shipping_cost ?? 0), {
					shippingTaxFree: matchedActiveShipping.tax_free,
					shippingTaxInclusive: order.tax_inclusive,
					orderTaxInclusive: matchedActiveShipping.tax_inclusive,
					taxRate: Number(order.tax_rate ?? 10)
				})
			: Number(order.shipping_cost ?? 0);

	const initialValues: OrderFormValues = {
		customer_id: order.customer_id,
		shipping_address_id: order.shipping_address_id,
		create_new_customer: false,
		new_customer_username: '',
		new_customer_password: '',
		new_customer_internal_note: '',
		new_customer_user_group: 'List Price',
		new_customer_is_active: true,
		sales_channel: order.sales_channel,
		order_type: orderType,
		status: orderStatus,
		doc_template: order.doc_template,
		billing_first_name: order.billing_first_name ?? '',
		billing_last_name: order.billing_last_name ?? '',
		billing_company: order.billing_company ?? '',
		billing_street_address: order.billing_street_address ?? '',
		billing_street_address_2: order.billing_street_address_2 ?? '',
		billing_country: order.billing_country || 'Australia',
		billing_postal_code: order.billing_postal_code ?? '',
		billing_suburb_city: order.billing_suburb_city ?? '',
		billing_state: order.billing_state ?? '',
		billing_phone: order.billing_phone ?? '',
		billing_fax: order.billing_fax ?? '',
		billing_email: order.billing_email ?? '',
		save_to_account: false,
		purchase_order_number: order.purchase_order_number ?? '',
		date_required: order.date_required ?? '',
		shipping_first_name: order.shipping_first_name ?? '',
		shipping_last_name: order.shipping_last_name ?? '',
		shipping_company: order.shipping_company ?? '',
		shipping_street_address: order.shipping_street_address ?? '',
		shipping_street_address_2: order.shipping_street_address_2 ?? '',
		shipping_country: order.shipping_country || 'Australia',
		shipping_postal_code: order.shipping_postal_code ?? '',
		shipping_suburb_city: order.shipping_suburb_city ?? '',
		shipping_state: order.shipping_state ?? '',
		shipping_phone: order.shipping_phone ?? '',
		shipping_fax: order.shipping_fax ?? '',
		save_to_address_book: false,
		tax_reference: order.tax_reference ?? '',
		customer_instructions: order.customer_instructions ?? '',
		internal_notes: order.internal_notes ?? '',
		tax_inclusive: order.tax_inclusive,
		tax_rate: Number(order.tax_rate ?? 10).toFixed(3),
		shipping_option: matchedActiveShipping ? matchedActiveShipping.name : normalizedOrderOption,
		shipping_cost: initialShippingCost.toFixed(2),
		surcharge_percent: Number(order.surcharge_percent ?? 0).toFixed(2),
		amount_paid: Number(order.amount_paid ?? 0).toFixed(2),
		lines: lines.length > 0 ? lines : [createEmptyOrderLine('line-1')]
	};

	const created = url.searchParams.get('created') === '1';
	const reviewNotified = created && url.searchParams.get('reviewNotified') === '1';
	const reviewNotifyWarning = created
		? url.searchParams.get('reviewNotifyWarning')?.trim() || null
		: null;
	const reviewNotifyRecipients = reviewNotified
		? storedEmailSettings.forReviewRecipients
		: ([] as string[]);

	const catalogImageBySku = new Map(
		Array.from(matchedCatalogBySku.entries(), ([sku, product]) => [sku, product.image_url ?? null])
	);
	const missingQuoteImageSkus = [
		...new Set(
			[
				...dbLines
					.filter((line) => !line.image_url?.trim())
					.map((line) => line.sku?.trim() ?? ''),
				...childBackorders.flatMap((group) =>
					group.lines
						.filter((line) => !line.imageUrl?.trim())
						.map((line) => line.sku.trim())
				)
			]
				.filter(Boolean)
				.filter((sku) => !catalogImageBySku.get(sku.toLowerCase()))
		)
	];
	if (missingQuoteImageSkus.length > 0) {
		const fallbackImages = await lookupCatalogImagesBySkus(supabase, missingQuoteImageSkus);
		for (const [skuKey, imageUrl] of fallbackImages.entries()) {
			if (imageUrl && !catalogImageBySku.get(skuKey)) {
				catalogImageBySku.set(skuKey, imageUrl);
			}
		}
	}

	const quotePreviewData = buildCustomerQuotePreviewData({
		order,
		lines: dbLines,
		childBackorders,
		catalogImageBySku,
		customerSecondaryEmailsRaw: initialCustomer?.secondary_emails ?? null,
		defaultSenderEmail: storedEmailSettings.senderEmail,
		currentUserName: currentUserSummary?.name ?? null,
		currentUserEmail: currentUserSummary?.email ?? user.email ?? null,
		tenantDomains: tenantDomainsRes?.domains,
		companyProfile: parentData.companyProfile
	});

	const [withoutBackordersHash, withBackordersHash, notificationsSummary] = await Promise.all([
		computeQuoteSnapshotHash(quotePreviewData, false),
		computeQuoteSnapshotHash(quotePreviewData, true),
		markNotificationsRead(supabase, user.id, { orderId: order.id }).catch(() => null)
	]);

	const unresolvedRequestedSkus = findUnresolvedRequestedSkus(
		dbLines.filter((line) => Number(line.qty) > 0),
		matchedCatalogProducts.map((product) => product.sku)
	);

	return {
		orderId: order.id,
		orderNumber: order.order_number,
		orderType,
		status: orderStatus,
		unresolvedRequestedSkus,
		displayName: buildOrderCustomerDisplayName(order),
		createdAt: order.created_at,
		updatedAt: order.updated_at,
		maropostOrderId: order.maropost_order_id,
		maropostSyncedAt: order.maropost_synced_at,
		maropostSyncError: order.maropost_sync_error ?? null,
		maropostPullSync: {
			isSourceOfTruth,
			attempted: shouldPullFromMaropost,
			ok: pullResult ? pullResult.ok : true,
			changed: pullResult && pullResult.ok && !pullResult.skipped ? pullResult.changed : false,
			rawMaropostStatus,
			changeSummary:
				pullResult && pullResult.ok && !pullResult.skipped ? pullResult.changeSummary : null,
			syncedAt: order.maropost_synced_at,
			error: pullResult && !pullResult.ok ? pullResult.error : null
		},
		parentOrder,
		childBackorders,
		initialCustomer,
		creatorSummary,
		initialValues,
		shippingOptions,
		orderEmails,
		emailsLastSyncedAt: order.emails_last_synced_at ?? null,
		quotePreviewData,
		quoteSendLogs,
		quoteApprovals,
		orderHistory,
		tenantDomains: tenantDomainsRes?.domains ?? [],
		quoteSnapshotHashes: {
			withoutBackorders: withoutBackordersHash,
			withBackorders: withBackordersHash
		},
		created,
		reviewNotified,
		reviewNotifyRecipients,
		reviewNotifyWarning,
		notificationsSummary
	};
};

export const actions: Actions = {
	update: async ({ request, locals, params, url, fetch }) => {
		const { user, role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const [formData, activeShippingOptions, existingOrderRes, existingLinesRes] = await Promise.all([
			request.formData(),
			loadActiveShippingOptions(supabase),
			supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
			supabase
				.from('order_lines')
				.select('*')
				.eq('order_id', orderId)
				.order('sort_order', { ascending: true })
				.order('id', { ascending: true })
		]);

		if (existingOrderRes.error) {
			const fallbackValidated = parseAndValidateOrderForm(formData);
			return fail(500, {
				error: existingOrderRes.error.message,
				fieldErrors: {},
				values: fallbackValidated.values
			});
		}
		if (!existingOrderRes.data) {
			const fallbackValidated = parseAndValidateOrderForm(formData);
			return fail(404, {
				error: 'Order not found.',
				fieldErrors: {},
				values: fallbackValidated.values
			});
		}

		const existingOrder = existingOrderRes.data;
		const existingOrderStatus: OrderStatus = ORDER_STATUS_OPTIONS.includes(
			existingOrder.status as OrderStatus
		)
			? (existingOrder.status as OrderStatus)
			: 'For Review';
		const submitIntent = normalizeUnderReviewSubmitIntent(formData.get('submit_intent'));
		const rawSubmittedStatus = String(formData.get('status') ?? '').trim();
		const submittedStatus: OrderStatus = ORDER_STATUS_OPTIONS.includes(
			rawSubmittedStatus as OrderStatus
		)
			? (rawSubmittedStatus as OrderStatus)
			: existingOrderStatus;

		const submissionPlan = resolveUnderReviewSubmission({
			role,
			existingStatus: existingOrder.status,
			submittedStatus,
			submitIntent
		});

		const validated = parseAndValidateOrderForm(formData, {
			statusOverride:
				submissionPlan.mode !== 'standard'
					? submissionPlan.effectiveStatus
					: existingOrderStatus
		});

		const failureValues = (): OrderFormValues =>
			existingOrder.status === 'Under Review'
				? { ...validated.values, status: 'Under Review' }
				: validated.values;

		if (
			isOrderMaropostSourceOfTruth({
				status: existingOrder.status,
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return fail(403, {
				error: 'This order is managed in Maropost and is read-only in this app.',
				fieldErrors: {},
				values: failureValues()
			});
		}

		if (
			isOrderLocallyCancelled({
				status: existingOrder.status,
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return fail(403, {
				error: 'This order is Cancelled. Reopen it for review before editing.',
				fieldErrors: {},
				values: failureValues()
			});
		}

		if (isOrderLockedForRole(existingOrder.status, role)) {
			return fail(403, {
				error: 'This order is currently Under Review and cannot be edited by sales users.',
				fieldErrors: {},
				values: failureValues()
			});
		}

		if (!validated.ok) {
			return fail(400, {
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: failureValues()
			});
		}

		if (!isSuperAdmin(role) && validated.data.status === 'Under Review') {
			return fail(403, {
				error: 'Only superadmins can set an order to Under Review.',
				fieldErrors: {
					status: 'Only superadmins can set an order to Under Review.'
				},
				values: failureValues()
			});
		}

		const shouldCreateInMaropost = shouldCreateMaropostOrderOnSave({
			effectiveStatus: validated.data.status,
			existingMaropostOrderId: existingOrder.maropost_order_id
		});
		const shouldSyncExistingQuote = shouldSyncExistingMaropostQuoteOnSave({
			existingStatus: existingOrder.status,
			effectiveStatus: validated.data.status,
			existingMaropostOrderId: existingOrder.maropost_order_id
		});

		if (
			submissionPlan.requiresResolvedRequestedLines ||
			shouldCreateInMaropost ||
			(shouldSyncExistingQuote && validated.data.status !== 'Cancelled')
		) {
			const activeCatalogProducts = await lookupActiveProductsBySkus(
				supabase,
				validated.data.lines.map((line) => line.sku)
			);
			const unresolvedSkus = findUnresolvedRequestedSkus(
				validated.data.lines,
				activeCatalogProducts.map((product) => product.sku)
			);
			if (unresolvedSkus.length > 0) {
				const message = `All "Will be requested" products must be resolved (created in Maropost or replaced with catalog products) before marking this order as Quote Ready. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`;
				return fail(400, {
					error: message,
					fieldErrors: {
						lines: message
					},
					values: failureValues()
				});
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
			return fail(400, {
				error: 'Selected shipping option is inactive or no longer exists.',
				fieldErrors: {
					shipping_option: 'Please select an active shipping option.'
				},
				values: validated.values
			});
		}

		if (validated.data.create_new_customer) {
			const usernameConflict = await checkInlineCustomerUsernameConflict({
				supabase,
				fetch,
				username: validated.data.new_customer_username
			});
			if (usernameConflict) {
				return fail(400, {
					error: usernameConflict.error,
					fieldErrors: {
						new_customer_username: usernameConflict.fieldError
					},
					values: validated.values
				});
			}
		}

		const imageExtraction = extractAndValidateLineImageUploads(formData, validated.data.lines);
		if (!imageExtraction.ok) {
			return fail(400, {
				error: imageExtraction.error,
				fieldErrors: { lines: imageExtraction.error },
				values: validated.values
			});
		}

		let uploadedPaths: string[] = [];
		if (imageExtraction.filesByClientKey.size > 0) {
			const uploadResult = await uploadOrderLineImages(supabase, imageExtraction.filesByClientKey);
			if (!uploadResult.ok) {
				return fail(500, {
					error: uploadResult.error,
					fieldErrors: { lines: uploadResult.error },
					values: validated.values
				});
			}
			uploadedPaths = uploadResult.uploadedPaths;
			for (const line of validated.data.lines) {
				const uploadedUrl = uploadResult.urlsByClientKey.get(line.clientKey);
				if (uploadedUrl) {
					line.image_url = uploadedUrl;
				}
			}
		}

		const savePayload =
			shouldCreateInMaropost || shouldSyncExistingQuote
				? { ...validated.data, status: existingOrderStatus }
				: validated.data;

		const result = await updateOrderWithLines(supabase, orderId, savePayload, resolvedShipping);

		if (!result.ok) {
			await cleanupUploadedOrderLineImages(supabase, uploadedPaths);
			return fail(result.status, {
				error: result.error,
				fieldErrors: result.fieldErrors ?? {},
				values: failureValues()
			});
		}

		const buildRetryValues = (): OrderFormValues => {
			const baseRetry = failureValues();
			return validated.data.create_new_customer
				? {
						...baseRetry,
						create_new_customer: false,
						customer_id: result.customerId ?? baseRetry.customer_id,
						shipping_address_id: result.shippingAddressId ?? baseRetry.shipping_address_id,
						new_customer_username: '',
						new_customer_password: ''
					}
				: baseRetry;
		};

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
			buildSnapshotFromDbOrder(existingOrder, existingLinesRes.data ?? []),
			buildSnapshotFromValidatedOrder(validated.data, resolvedShipping, savedTotals.grandTotal)
		);
		const actor = await resolveHistoryActor(supabase, user, role);

		const appendStatusOrReviewEvents = (
			events: RecordOrderHistoryInput[],
			finalStatus: string,
			extra?: { maropostOrderId?: string | null; grandTotal?: number }
		) => {
			if (submissionPlan.mode === 'quote_ready') {
				events.push({
					orderId,
					eventType: 'review_approved',
					category: 'status',
					severity: 'success',
					title: 'Superadmin approved review',
					description: `Status moved from ${existingOrder.status} to ${finalStatus}`,
					actor,
					metadata: {
						previousStatus: existingOrder.status,
						nextStatus: finalStatus,
						...(extra?.maropostOrderId ? { maropostOrderId: extra.maropostOrderId } : {}),
						...(extra?.grandTotal !== undefined ? { grandTotal: extra.grandTotal } : {})
					}
				});
			} else if (submissionPlan.mode === 'cancel') {
				events.push({
					orderId,
					eventType: 'review_cancelled',
					category: 'status',
					severity: 'warning',
					title: 'Order cancelled during review',
					description: `Status changed from ${existingOrder.status} to Cancelled`,
					actor,
					metadata: {
						previousStatus: existingOrder.status,
						nextStatus: 'Cancelled'
					}
				});
			} else if (existingOrder.status !== finalStatus) {
				events.push({
					orderId,
					eventType: 'status_changed',
					category: 'status',
					severity: finalStatus === 'Cancelled' ? 'warning' : 'info',
					title: `Status changed to ${finalStatus}`,
					description: `${existingOrder.status} → ${finalStatus}`,
					actor,
					metadata: {
						previousStatus: existingOrder.status,
						nextStatus: finalStatus
					}
				});
			}
		};

		const appendEditEvent = (events: RecordOrderHistoryInput[], diff: OrderEditDiffResult) => {
			if (!diff.hasChanges) return;
			events.push({
				orderId,
				eventType: 'order_updated',
				category: 'edit',
				severity: 'info',
				title: 'Order details updated',
				description: diff.summary,
				actor,
				metadata: {
					fieldChanges: diff.fieldChanges,
					lineChanges: diff.lineChanges,
					totalBefore: diff.totalBefore,
					totalAfter: diff.totalAfter
				}
			});
		};

		const appendNotificationEvents = (
			events: RecordOrderHistoryInput[],
			opts: {
				forReview?: Awaited<ReturnType<typeof notifyOrderForReview>>;
				quoteReady?: Awaited<ReturnType<typeof notifyOrderCreatorQuoteReady>>;
			}
		) => {
			if (opts.quoteReady) {
				if (opts.quoteReady.sent) {
					events.push({
						orderId,
						eventType: 'email_quote_ready_sent',
						category: 'email',
						severity: 'info',
						title: 'Quote Ready email sent',
						description: opts.quoteReady.recipientEmail
							? `Notified ${opts.quoteReady.recipientEmail}`
							: 'Notified order creator',
						actor,
						metadata: {
							recipientEmail: opts.quoteReady.recipientEmail
						}
					});
				} else {
					events.push({
						orderId,
						eventType: 'email_quote_ready_failed',
						category: 'email',
						severity: 'warning',
						title: 'Quote Ready email not sent',
						description: opts.quoteReady.warning ?? 'Quote Ready notification was not sent.',
						actor,
						metadata: {
							recipientEmail: opts.quoteReady.recipientEmail,
							warning: opts.quoteReady.warning
						}
					});
				}
			}

			if (opts.forReview) {
				if (opts.forReview.sent) {
					events.push({
						orderId,
						eventType: 'email_for_review_sent',
						category: 'email',
						severity: 'info',
						title: 'For Review email sent',
						description: `Notified ${opts.forReview.recipients.join(', ')}`,
						actor,
						metadata: {
							recipients: opts.forReview.recipients,
							fromEmail: opts.forReview.fromEmail ?? null
						}
					});
				} else {
					events.push({
						orderId,
						eventType: 'email_for_review_failed',
						category: 'email',
						severity: 'warning',
						title: 'For Review email not sent',
						description: opts.forReview.warning ?? 'For Review notification was not sent.',
						actor,
						metadata: {
							recipients: opts.forReview.recipients,
							warning: opts.forReview.warning
						}
					});
				}
			}
		};

		const appendChildBackorderHistory = (
			events: RecordOrderHistoryInput[],
			childBackorder: { id: number; orderNumber: string } | null,
			maropostOrderId: string | null,
			actorOverride: HistoryActor
		) => {
			if (!childBackorder) return;
			events.push({
				orderId: childBackorder.id,
				eventType: 'backorder_created',
				category: 'status',
				severity: 'warning',
				title: 'Backorder created',
				description: `Split from parent order ${existingOrder.order_number}${maropostOrderId ? ` (Maropost ${maropostOrderId})` : ''}`,
				actor: actorOverride,
				metadata: {
					orderNumber: childBackorder.orderNumber,
					status: 'Backorder',
					parentOrderId: orderId,
					parentOrderNumber: existingOrder.order_number,
					maropostOrderId
				}
			});
		};

		if (shouldCreateInMaropost) {
			const writeClient = getSupabaseAdminClient() ?? supabase;
			const maropostPush = await executeOrderMaropostPush({
				supabase,
				writeClient,
				fetch,
				orderId,
				targetStatus: 'New',
				allowAnyCurrentStatus: true,
				newCustomerPassword: validated.data.create_new_customer
					? validated.data.new_customer_password
					: null
			});

			if (!maropostPush.ok) {
				const failEvents: RecordOrderHistoryInput[] = [];
				appendEditEvent(failEvents, editDiff);
				failEvents.push({
					orderId,
					eventType: 'maropost_sync_failed',
					category: 'maropost',
					severity: 'error',
					title: 'Maropost order creation failed',
					description: maropostPush.error,
					actor,
					metadata: { error: maropostPush.error }
				});
				await recordOrderHistoryEvents(supabase, failEvents);

				return fail(maropostPush.status, {
					error: maropostPush.error,
					maropostError: maropostPush.error,
					maropostOrderSaved: true,
					fieldErrors: maropostPush.fieldErrors ?? {},
					values: buildRetryValues()
				});
			}

			const maropostResult = {
				action: maropostPush.action,
				maropostOrderId: maropostPush.maropostOrderId,
				previousMaropostOrderId: null,
				childBackorder: maropostPush.childBackorder,
				warnings: maropostPush.warnings
			};

			let quoteReadyNotification:
				| Awaited<ReturnType<typeof notifyOrderCreatorQuoteReady>>
				| undefined;

			if (maropostPush.action === 'held_backorder') {
				if (submissionPlan.shouldNotifyQuoteReady) {
					const customerDisplayName = buildOrderCustomerDisplayName(validated.data);
					quoteReadyNotification = await notifyOrderCreatorQuoteReady({
						supabase,
						orderId,
						orderNumber: existingOrder.order_number,
						maropostOrderId: null,
						orderType: validated.data.order_type,
						customerDisplayName,
						createdByUserId: existingOrder.created_by,
						fallbackRecipientEmail: existingOrder.requestor_email,
						fallbackRecipientName: existingOrder.requestor_name,
						reviewerUserId: user.id,
						reviewerEmail: user.email ?? null,
						lineCount: validated.data.lines.length,
						grandTotal: savedTotals.grandTotal,
						taxAmount: savedTotals.taxAmount,
						taxInclusive: validated.data.tax_inclusive,
						origin: url.origin
					});
				}

				const events: RecordOrderHistoryInput[] = [];
				appendStatusOrReviewEvents(events, maropostPush.finalStatus, {
					grandTotal: savedTotals.grandTotal
				});
				appendEditEvent(events, editDiff);
				events.push({
					orderId,
					eventType: 'maropost_held_backorder',
					category: 'maropost',
					severity: 'warning',
					title: 'Held locally as Backorder',
					description: 'Moved to Backorder locally (0 available stock in Maropost).',
					actor,
					metadata: {
						previousStatus: existingOrder.status,
						nextStatus: maropostPush.finalStatus,
						warnings: maropostPush.warnings
					}
				});
				appendNotificationEvents(events, { quoteReady: quoteReadyNotification });
				await recordOrderHistoryEvents(supabase, events);

				return {
					success: true,
					reviewAction: submissionPlan.mode === 'quote_ready' ? ('quote_ready' as const) : undefined,
					...(quoteReadyNotification ? { quoteReadyNotification } : {}),
					maropostResult
				};
			}

			if (submissionPlan.shouldNotifyQuoteReady) {
				const customerDisplayName = buildOrderCustomerDisplayName(validated.data);
				quoteReadyNotification = await notifyOrderCreatorQuoteReady({
					supabase,
					orderId,
					orderNumber: existingOrder.order_number,
					maropostOrderId: maropostPush.maropostOrderId,
					orderType: validated.data.order_type,
					customerDisplayName,
					createdByUserId: existingOrder.created_by,
					fallbackRecipientEmail: existingOrder.requestor_email,
					fallbackRecipientName: existingOrder.requestor_name,
					reviewerUserId: user.id,
					reviewerEmail: user.email ?? null,
					lineCount: maropostPush.fulfillLineCount,
					grandTotal: maropostPush.fulfillGrandTotal,
					taxAmount: maropostPush.fulfillTaxAmount,
					taxInclusive: validated.data.tax_inclusive,
					origin: url.origin
				});
			}

			const events: RecordOrderHistoryInput[] = [];
			appendStatusOrReviewEvents(events, maropostPush.finalStatus, {
				maropostOrderId: maropostPush.maropostOrderId,
				grandTotal: maropostPush.fulfillGrandTotal
			});
			appendEditEvent(events, editDiff);
			events.push({
				orderId,
				eventType:
					maropostPush.action === 'split_and_created'
						? 'maropost_order_split'
						: 'maropost_order_created',
				category: 'maropost',
				severity: 'success',
				title:
					maropostPush.action === 'split_and_created'
						? 'Split & created Quote in Maropost'
						: 'Created Quote in Maropost',
				description: maropostPush.childBackorder
					? `Maropost ID ${maropostPush.maropostOrderId} · Backorder ${maropostPush.childBackorder.orderNumber} created`
					: `Maropost Order ID: ${maropostPush.maropostOrderId}`,
				actor,
				metadata: {
					maropostOrderId: maropostPush.maropostOrderId,
					childBackorder: maropostPush.childBackorder,
					warnings: maropostPush.warnings
				}
			});
			appendChildBackorderHistory(
				events,
				maropostPush.childBackorder,
				maropostPush.maropostOrderId,
				actor
			);
			appendNotificationEvents(events, { quoteReady: quoteReadyNotification });
			await recordOrderHistoryEvents(supabase, events);

			return {
				success: true,
				reviewAction: submissionPlan.mode === 'quote_ready' ? ('quote_ready' as const) : undefined,
				...(quoteReadyNotification ? { quoteReadyNotification } : {}),
				maropostResult
			};
		}

		if (shouldSyncExistingQuote) {
			const writeClient = getSupabaseAdminClient() ?? supabase;
			const maropostSync = await syncUpdatedQuoteToMaropost({
				supabase,
				writeClient,
				fetch,
				orderId,
				targetStatus: validated.data.status,
				newCustomerPassword: validated.data.create_new_customer
					? validated.data.new_customer_password
					: null
			});

			if (!maropostSync.ok) {
				const failEvents: RecordOrderHistoryInput[] = [];
				appendEditEvent(failEvents, editDiff);
				failEvents.push({
					orderId,
					eventType: 'maropost_sync_failed',
					category: 'maropost',
					severity: 'error',
					title: 'Maropost quote sync failed',
					description: maropostSync.error,
					actor,
					metadata: { error: maropostSync.error }
				});
				await recordOrderHistoryEvents(supabase, failEvents);

				return fail(maropostSync.status, {
					error: maropostSync.error,
					maropostError: maropostSync.error,
					maropostOrderSaved: true,
					fieldErrors: maropostSync.fieldErrors ?? {},
					values: buildRetryValues()
				});
			}

			let forReviewNotification:
				| Awaited<ReturnType<typeof notifyOrderForReview>>
				| undefined;
			let quoteReadyNotification:
				| Awaited<ReturnType<typeof notifyOrderCreatorQuoteReady>>
				| undefined;

			if (
				shouldNotifyOrderForReview({
					isNewOrder: false,
					previousStatus: existingOrder.status,
					nextStatus: maropostSync.finalStatus
				})
			) {
				forReviewNotification = await notifyOrderForReview({
					supabase,
					orderId,
					orderNumber: existingOrder.order_number,
					maropostOrderId: maropostSync.maropostOrderId,
					orderType: validated.data.order_type,
					trigger: 'status_changed',
					previousStatus: existingOrder.status,
					customerDisplayName: buildOrderCustomerDisplayName(validated.data),
					actorUserId: user.id,
					actorEmail: user.email ?? null,
					salesChannel: validated.data.sales_channel,
					purchaseOrderNumber: validated.data.purchase_order_number,
					dateRequired: validated.data.date_required,
					shippingOption: resolvedShipping.shippingOption,
					shippingCost: resolvedShipping.shippingCost,
					lines: validated.data.lines,
					grandTotal: maropostSync.fulfillGrandTotal,
					taxAmount: maropostSync.fulfillTaxAmount,
					taxInclusive: validated.data.tax_inclusive,
					customerInstructions: validated.data.customer_instructions,
					internalNotes: validated.data.internal_notes,
					origin: url.origin
				});
			}

			if (submissionPlan.shouldNotifyQuoteReady) {
				const grandTotal =
					maropostSync.fulfillGrandTotal > 0
						? maropostSync.fulfillGrandTotal
						: savedTotals.grandTotal;
				const taxAmount =
					maropostSync.fulfillGrandTotal > 0
						? maropostSync.fulfillTaxAmount
						: savedTotals.taxAmount;
				const lineCount =
					maropostSync.fulfillLineCount > 0
						? maropostSync.fulfillLineCount
						: validated.data.lines.length;
				const customerDisplayName = buildOrderCustomerDisplayName(validated.data);

				quoteReadyNotification = await notifyOrderCreatorQuoteReady({
					supabase,
					orderId,
					orderNumber: existingOrder.order_number,
					maropostOrderId: maropostSync.maropostOrderId,
					orderType: validated.data.order_type,
					customerDisplayName,
					createdByUserId: existingOrder.created_by,
					fallbackRecipientEmail: existingOrder.requestor_email,
					fallbackRecipientName: existingOrder.requestor_name,
					reviewerUserId: user.id,
					reviewerEmail: user.email ?? null,
					lineCount,
					grandTotal,
					taxAmount,
					taxInclusive: validated.data.tax_inclusive,
					origin: url.origin
				});
			}

			const events: RecordOrderHistoryInput[] = [];
			appendStatusOrReviewEvents(events, maropostSync.finalStatus, {
				maropostOrderId: maropostSync.maropostOrderId,
				grandTotal:
					maropostSync.fulfillGrandTotal > 0
						? maropostSync.fulfillGrandTotal
						: savedTotals.grandTotal
			});
			appendEditEvent(events, editDiff);

			if (maropostSync.action === 'updated_in_place') {
				events.push({
					orderId,
					eventType: 'maropost_quote_updated',
					category: 'maropost',
					severity: 'success',
					title: 'Updated Quote in Maropost',
					description: `Maropost Order ID: ${maropostSync.maropostOrderId}`,
					actor,
					metadata: {
						maropostOrderId: maropostSync.maropostOrderId,
						warnings: maropostSync.warnings
					}
				});
			} else if (maropostSync.action === 'cancelled_to_backorder') {
				events.push({
					orderId,
					eventType: 'maropost_cancelled_to_backorder',
					category: 'maropost',
					severity: 'warning',
					title: 'Cancelled Maropost Quote & moved to Backorder',
					description: `Cancelled ${maropostSync.previousMaropostOrderId} (0 stock available)`,
					actor,
					metadata: {
						previousMaropostOrderId: maropostSync.previousMaropostOrderId,
						warnings: maropostSync.warnings
					}
				});
			} else {
				events.push({
					orderId,
					eventType: 'maropost_quote_replaced',
					category: 'maropost',
					severity: 'success',
					title:
						maropostSync.action === 'replaced_and_split'
							? 'Replaced & split Quote in Maropost'
							: 'Replaced Quote in Maropost',
					description: maropostSync.childBackorder
						? `New ID ${maropostSync.maropostOrderId} (cancelled ${maropostSync.previousMaropostOrderId}) · Backorder ${maropostSync.childBackorder.orderNumber}`
						: `New ID ${maropostSync.maropostOrderId} (cancelled ${maropostSync.previousMaropostOrderId})`,
					actor,
					metadata: {
						maropostOrderId: maropostSync.maropostOrderId,
						previousMaropostOrderId: maropostSync.previousMaropostOrderId,
						childBackorder: maropostSync.childBackorder,
						warnings: maropostSync.warnings
					}
				});
				appendChildBackorderHistory(
					events,
					maropostSync.childBackorder,
					maropostSync.maropostOrderId,
					actor
				);
			}

			appendNotificationEvents(events, {
				forReview: forReviewNotification,
				quoteReady: quoteReadyNotification
			});
			await recordOrderHistoryEvents(supabase, events);

			return {
				success: true,
				reviewAction: submissionPlan.mode === 'quote_ready' ? ('quote_ready' as const) : undefined,
				...(forReviewNotification ? { forReviewNotification } : {}),
				...(quoteReadyNotification ? { quoteReadyNotification } : {}),
				maropostResult: {
					action: maropostSync.action,
					maropostOrderId: maropostSync.maropostOrderId,
					previousMaropostOrderId: maropostSync.previousMaropostOrderId,
					childBackorder: maropostSync.childBackorder,
					warnings: maropostSync.warnings
				}
			};
		}

		if (submissionPlan.shouldNotifyQuoteReady) {
			const customerDisplayName = buildOrderCustomerDisplayName(validated.data);
			const quoteReadyNotification = await notifyOrderCreatorQuoteReady({
				supabase,
				orderId,
				orderNumber: existingOrder.order_number,
				maropostOrderId: existingOrder.maropost_order_id,
				orderType: validated.data.order_type,
				customerDisplayName,
				createdByUserId: existingOrder.created_by,
				fallbackRecipientEmail: existingOrder.requestor_email,
				fallbackRecipientName: existingOrder.requestor_name,
				reviewerUserId: user.id,
				reviewerEmail: user.email ?? null,
				lineCount: validated.data.lines.length,
				grandTotal: savedTotals.grandTotal,
				taxAmount: savedTotals.taxAmount,
				taxInclusive: validated.data.tax_inclusive,
				origin: url.origin
			});

			const events: RecordOrderHistoryInput[] = [];
			appendStatusOrReviewEvents(events, validated.data.status, {
				grandTotal: savedTotals.grandTotal
			});
			appendEditEvent(events, editDiff);
			appendNotificationEvents(events, { quoteReady: quoteReadyNotification });
			await recordOrderHistoryEvents(supabase, events);

			return {
				success: true,
				reviewAction: 'quote_ready' as const,
				quoteReadyNotification
			};
		}

		if (submissionPlan.mode === 'save_draft') {
			if (editDiff.hasChanges) {
				await recordOrderHistoryEvent(supabase, {
					orderId,
					eventType: 'review_draft_saved',
					category: 'edit',
					severity: 'info',
					title: 'Review draft saved',
					description: editDiff.summary,
					actor,
					metadata: {
						fieldChanges: editDiff.fieldChanges,
						lineChanges: editDiff.lineChanges,
						totalBefore: editDiff.totalBefore,
						totalAfter: editDiff.totalAfter
					}
				});
			}
			return {
				success: true,
				reviewAction: 'save_draft' as const
			};
		}

		if (submissionPlan.mode === 'cancel') {
			const events: RecordOrderHistoryInput[] = [];
			appendStatusOrReviewEvents(events, 'Cancelled');
			appendEditEvent(events, editDiff);
			await recordOrderHistoryEvents(supabase, events);

			return {
				success: true,
				reviewAction: 'cancel' as const
			};
		}

		if (
			shouldNotifyOrderForReview({
				isNewOrder: false,
				previousStatus: existingOrder.status,
				nextStatus: validated.data.status
			})
		) {
			const forReviewNotification = await notifyOrderForReview({
				supabase,
				orderId,
				orderNumber: existingOrder.order_number,
				maropostOrderId: existingOrder.maropost_order_id,
				orderType: validated.data.order_type,
				trigger: 'status_changed',
				previousStatus: existingOrder.status,
				customerDisplayName: buildOrderCustomerDisplayName(validated.data),
				actorUserId: user.id,
				actorEmail: user.email ?? null,
				salesChannel: validated.data.sales_channel,
				purchaseOrderNumber: validated.data.purchase_order_number,
				dateRequired: validated.data.date_required,
				shippingOption: resolvedShipping.shippingOption,
				shippingCost: resolvedShipping.shippingCost,
				lines: validated.data.lines,
				grandTotal: savedTotals.grandTotal,
				taxAmount: savedTotals.taxAmount,
				taxInclusive: validated.data.tax_inclusive,
				customerInstructions: validated.data.customer_instructions,
				internalNotes: validated.data.internal_notes,
				origin: url.origin
			});

			const events: RecordOrderHistoryInput[] = [];
			appendStatusOrReviewEvents(events, validated.data.status);
			appendEditEvent(events, editDiff);
			appendNotificationEvents(events, { forReview: forReviewNotification });
			await recordOrderHistoryEvents(supabase, events);

			return {
				success: true,
				forReviewNotification
			};
		}

		const events: RecordOrderHistoryInput[] = [];
		appendStatusOrReviewEvents(events, validated.data.status);
		appendEditEvent(events, editDiff);
		await recordOrderHistoryEvents(supabase, events);

		return {
			success: true
		};
	},

	startReview: async ({ locals, params, url }) => {
		const { user, role } = await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const { data: existing, error: lookupError } = await supabase
			.from('orders')
			.select('id, status')
			.eq('id', orderId)
			.maybeSingle();

		if (lookupError) {
			return fail(500, { error: lookupError.message });
		}
		if (!existing) {
			return fail(404, { error: 'Order not found.' });
		}
		if (existing.status === 'Under Review') {
			return { reviewStarted: true };
		}
		if (existing.status !== 'For Review') {
			return fail(409, {
				error: `Order is currently "${existing.status}" and cannot be moved to Under Review.`
			});
		}

		const { data: updatedRow, error: updateError } = await supabase
			.from('orders')
			.update({ status: 'Under Review' })
			.eq('id', orderId)
			.eq('status', 'For Review')
			.select('id')
			.maybeSingle();

		if (updateError) {
			return fail(500, { error: updateError.message });
		}
		if (!updatedRow) {
			return fail(409, {
				error: 'Order status changed before review could start. Please refresh.'
			});
		}

		const actor = await resolveHistoryActor(supabase, user, role);
		await recordOrderHistoryEvent(supabase, {
			orderId,
			eventType: 'review_started',
			category: 'status',
			severity: 'info',
			title: 'Superadmin started review',
			description: 'Status changed from For Review to Under Review',
			actor,
			metadata: {
				previousStatus: 'For Review',
				nextStatus: 'Under Review'
			}
		});

		return { reviewStarted: true };
	},

	convertQuoteToNew: async ({ locals, params, url, fetch }) => {
		const { user, role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const writeClient = getSupabaseAdminClient() ?? supabase;
		const result = await convertMaropostQuoteToNewOrder({
			supabase,
			writeClient,
			fetch,
			orderId
		});

		const actor = await resolveHistoryActor(supabase, user, role);

		if (!result.ok) {
			if (result.status !== 404 && result.status !== 400) {
				await recordOrderHistoryEvent(supabase, {
					orderId,
					eventType: 'maropost_sync_failed',
					category: 'maropost',
					severity: 'error',
					title: 'Failed to change Maropost Quote to New',
					description: result.error,
					actor,
					metadata: { error: result.error }
				});
			}

			return fail(result.status, {
				error: result.error,
				maropostError: result.error
			});
		}

		const previousStatus = result.previousStatus;

		await recordOrderHistoryEvents(supabase, [
			{
				orderId,
				eventType: 'status_changed',
				category: 'status',
				severity: 'info',
				title: 'Status changed to New',
				description: `${previousStatus} → New`,
				actor,
				metadata: {
					previousStatus,
					nextStatus: 'New',
					maropostOrderId: result.maropostOrderId
				}
			},
			{
				orderId,
				eventType: 'maropost_quote_updated',
				category: 'maropost',
				severity: 'success',
				title: 'Converted Maropost Quote to New order',
				description: result.alreadyNewInMaropost
					? `Maropost Order ID: ${result.maropostOrderId} (already New in Maropost)`
					: `Maropost Order ID: ${result.maropostOrderId} (${previousStatus} → New)`,
				actor,
				metadata: {
					previousStatus,
					nextStatus: 'New',
					maropostOrderId: result.maropostOrderId,
					warnings: result.warnings
				}
			}
		]);

		return {
			quoteConvertedToNew: {
				maropostOrderId: result.maropostOrderId,
				alreadyNewInMaropost: result.alreadyNewInMaropost,
				warnings: result.warnings
			}
		};
	},

	submitForReview: async ({ locals, params, url }) => {
		const { user, role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const { orderRes, linesRes } = await loadOrderAndLinesForAction(supabase, orderId);
		if (orderRes.error) {
			return fail(500, { error: orderRes.error.message });
		}
		if (!orderRes.data) {
			return fail(404, { error: 'Order not found.' });
		}
		if (linesRes.error) {
			return fail(500, { error: linesRes.error.message });
		}

		const existingOrder = orderRes.data;
		const existingLines = linesRes.data ?? [];

		if (
			!canSubmitForReview({
				status: existingOrder.status,
				role,
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return fail(409, {
				error: `Orders with status "${existingOrder.status}" cannot be submitted for review.`
			});
		}

		const nowIso = new Date().toISOString();
		const { error: updateError } = await supabase
			.from('orders')
			.update({ status: 'For Review' })
			.eq('id', orderId);

		if (updateError) {
			return fail(500, { error: updateError.message });
		}

		await revokeOpenQuoteApprovalLinks(supabase, orderId, nowIso);

		const orderType: OrderType = ORDER_TYPE_OPTIONS.includes(existingOrder.order_type as OrderType)
			? (existingOrder.order_type as OrderType)
			: 'Sales Order';
		const actor = await resolveHistoryActor(supabase, user, role);

		const forReviewNotification = await notifyOrderForReview({
			supabase,
			orderId,
			orderNumber: existingOrder.order_number,
			maropostOrderId: existingOrder.maropost_order_id,
			orderType,
			trigger: 'status_changed',
			previousStatus: existingOrder.status,
			customerDisplayName: buildOrderCustomerDisplayName(existingOrder),
			actorUserId: user.id,
			actorEmail: user.email ?? null,
			salesChannel: existingOrder.sales_channel,
			purchaseOrderNumber: existingOrder.purchase_order_number,
			dateRequired: existingOrder.date_required,
			shippingOption: existingOrder.shipping_option,
			shippingCost: Number(existingOrder.shipping_cost ?? 0),
			lines: existingLines
				.filter((line) => Number(line.qty) > 0)
				.map((line) => ({
					sku: line.sku,
					name: line.name,
					qty: Number(line.qty ?? 0),
					unit_price: Number(line.unit_price ?? 0),
					line_total: Number(line.line_total ?? 0),
					tax_free: Boolean(line.tax_free),
					line_note: line.line_note ?? null
				})),
			grandTotal: Number(existingOrder.grand_total ?? 0),
			taxAmount: Number(existingOrder.tax_amount ?? 0),
			taxInclusive: Boolean(existingOrder.tax_inclusive),
			customerInstructions: existingOrder.customer_instructions,
			internalNotes: existingOrder.internal_notes,
			origin: url.origin
		});

		const events: RecordOrderHistoryInput[] = [
			{
				orderId,
				eventType: 'status_changed',
				category: 'status',
				severity: 'info',
				title: 'Status changed to For Review',
				description: `${existingOrder.status} → For Review`,
				actor,
				metadata: {
					previousStatus: existingOrder.status,
					nextStatus: 'For Review'
				}
			}
		];
		if (forReviewNotification.sent) {
			events.push({
				orderId,
				eventType: 'email_for_review_sent',
				category: 'email',
				severity: 'info',
				title: 'For Review email sent',
				description: `Notified ${forReviewNotification.recipients.join(', ')}`,
				actor,
				metadata: {
					recipients: forReviewNotification.recipients,
					fromEmail: forReviewNotification.fromEmail ?? null
				}
			});
		} else {
			events.push({
				orderId,
				eventType: 'email_for_review_failed',
				category: 'email',
				severity: 'warning',
				title: 'For Review email not sent',
				description:
					forReviewNotification.warning ?? 'For Review notification was not sent.',
				actor,
				metadata: {
					recipients: forReviewNotification.recipients,
					warning: forReviewNotification.warning
				}
			});
		}
		await recordOrderHistoryEvents(supabase, events);

		return {
			statusAction: 'submit_for_review' as const,
			forReviewNotification
		};
	},

	markQuoteApproved: async ({ request, locals, params, url }) => {
		const { user, role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const [formData, loaded] = await Promise.all([
			request.formData(),
			loadOrderAndLinesForAction(supabase, orderId)
		]);

		if (loaded.orderRes.error) {
			return fail(500, { error: loaded.orderRes.error.message });
		}
		if (!loaded.orderRes.data) {
			return fail(404, { error: 'Order not found.' });
		}
		if (loaded.linesRes.error) {
			return fail(500, { error: loaded.linesRes.error.message });
		}

		const existingOrder = loaded.orderRes.data;
		const existingLines = (loaded.linesRes.data ?? []).filter((line) => Number(line.qty) > 0);

		if (
			!canMarkQuoteApproved({
				status: existingOrder.status,
				role,
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return fail(409, {
				error: `Orders with status "${existingOrder.status}" cannot be marked as Quote Approved.`
			});
		}

		const purchaseOrderNumber = String(formData.get('purchase_order_number') ?? '').trim();
		const approvalNote = String(formData.get('approval_note') ?? '').trim();

		if (purchaseOrderNumber.length > ORDER_FIELD_LIMITS.purchase_order_number) {
			return fail(400, {
				error: `Purchase Order # must be ${ORDER_FIELD_LIMITS.purchase_order_number} characters or fewer.`
			});
		}
		if (approvalNote.length > 1000) {
			return fail(400, {
				error: 'Approval note must be 1,000 characters or fewer.'
			});
		}

		const lineSkus = existingLines.map((line) => line.sku).filter(Boolean);
		const activeCatalogProducts =
			lineSkus.length > 0 ? await lookupActiveProductsBySkus(supabase, lineSkus) : [];
		const unresolvedSkus = findUnresolvedRequestedSkus(
			existingLines,
			activeCatalogProducts.map((product) => product.sku)
		);
		if (unresolvedSkus.length > 0) {
			return fail(400, {
				error: `All "Will be requested" products must be resolved before marking as Quote Approved. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`
			});
		}

		const orderPatch: { status: string; purchase_order_number?: string } = {
			status: 'Quote Approved'
		};
		if (purchaseOrderNumber) {
			orderPatch.purchase_order_number = purchaseOrderNumber;
		}

		const nowIso = new Date().toISOString();
		const { error: updateError } = await supabase
			.from('orders')
			.update(orderPatch)
			.eq('id', orderId);

		if (updateError) {
			return fail(500, { error: updateError.message });
		}

		await revokeOpenQuoteApprovalLinks(supabase, orderId, nowIso);

		const actor = await resolveHistoryActor(supabase, user, role);
		const descParts = [
			purchaseOrderNumber ? `PO #: ${purchaseOrderNumber}` : null,
			approvalNote || null
		].filter(Boolean);

		await recordOrderHistoryEvent(supabase, {
			orderId,
			eventType: 'quote_approved',
			category: 'quote',
			severity: 'success',
			title: 'Quote marked as approved',
			description: descParts.length > 0 ? descParts.join(' · ') : `${existingOrder.status} → Quote Approved`,
			actor,
			occurredAt: nowIso,
			metadata: {
				previousStatus: existingOrder.status,
				nextStatus: 'Quote Approved',
				manualApproval: true,
				purchaseOrderNumber: purchaseOrderNumber || null,
				note: approvalNote || null
			}
		});

		return {
			statusAction: 'mark_quote_approved' as const
		};
	},

	cancelOrder: async ({ request, locals, params, url, fetch }) => {
		const { user, role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const [formData, orderRes] = await Promise.all([
			request.formData(),
			supabase.from('orders').select('*').eq('id', orderId).maybeSingle()
		]);

		if (orderRes.error) {
			return fail(500, { error: orderRes.error.message });
		}
		if (!orderRes.data) {
			return fail(404, { error: 'Order not found.' });
		}

		const existingOrder = orderRes.data;
		if (
			!canCancelOrder({
				status: existingOrder.status,
				role,
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return fail(409, {
				error: `Orders with status "${existingOrder.status}" cannot be cancelled here.`
			});
		}

		const cancellationReason = String(formData.get('cancellation_reason') ?? '').trim();
		if (cancellationReason.length > 1000) {
			return fail(400, {
				error: 'Cancellation reason must be 1,000 characters or fewer.'
			});
		}

		const actor = await resolveHistoryActor(supabase, user, role);
		const nowIso = new Date().toISOString();

		if (existingOrder.maropost_order_id && isMaropostQuoteSyncStatus(existingOrder.status)) {
			const writeClient = getSupabaseAdminClient() ?? supabase;
			const maropostSync = await syncUpdatedQuoteToMaropost({
				supabase,
				writeClient,
				fetch,
				orderId,
				targetStatus: 'Cancelled'
			});

			if (!maropostSync.ok) {
				await recordOrderHistoryEvent(supabase, {
					orderId,
					eventType: 'maropost_sync_failed',
					category: 'maropost',
					severity: 'error',
					title: 'Maropost quote cancellation failed',
					description: maropostSync.error,
					actor,
					metadata: { error: maropostSync.error }
				});
				return fail(maropostSync.status, {
					error: maropostSync.error,
					maropostError: maropostSync.error
				});
			}
		} else {
			const { error: updateError } = await supabase
				.from('orders')
				.update({ status: 'Cancelled' })
				.eq('id', orderId);

			if (updateError) {
				return fail(500, { error: updateError.message });
			}
		}

		await revokeOpenQuoteApprovalLinks(supabase, orderId, nowIso);

		await recordOrderHistoryEvent(supabase, {
			orderId,
			eventType: 'status_changed',
			category: 'status',
			severity: 'warning',
			title: 'Order cancelled',
			description: cancellationReason
				? `${existingOrder.status} → Cancelled · Reason: ${cancellationReason}`
				: `${existingOrder.status} → Cancelled`,
			actor,
			occurredAt: nowIso,
			metadata: {
				previousStatus: existingOrder.status,
				nextStatus: 'Cancelled',
				note: cancellationReason || null
			}
		});

		return {
			statusAction: 'cancel_order' as const
		};
	},

	reopenOrder: async ({ locals, params, url }) => {
		const { user, role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const { orderRes, linesRes } = await loadOrderAndLinesForAction(supabase, orderId);
		if (orderRes.error) {
			return fail(500, { error: orderRes.error.message });
		}
		if (!orderRes.data) {
			return fail(404, { error: 'Order not found.' });
		}
		if (linesRes.error) {
			return fail(500, { error: linesRes.error.message });
		}

		const existingOrder = orderRes.data;
		const existingLines = linesRes.data ?? [];

		if (
			!canReopenCancelledOrder({
				status: existingOrder.status,
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return fail(409, {
				error: `Orders with status "${existingOrder.status}" cannot be reopened.`
			});
		}

		const { error: updateError } = await supabase
			.from('orders')
			.update({ status: 'For Review' })
			.eq('id', orderId);

		if (updateError) {
			return fail(500, { error: updateError.message });
		}

		const orderType: OrderType = ORDER_TYPE_OPTIONS.includes(existingOrder.order_type as OrderType)
			? (existingOrder.order_type as OrderType)
			: 'Sales Order';
		const actor = await resolveHistoryActor(supabase, user, role);

		const forReviewNotification = await notifyOrderForReview({
			supabase,
			orderId,
			orderNumber: existingOrder.order_number,
			maropostOrderId: existingOrder.maropost_order_id,
			orderType,
			trigger: 'status_changed',
			previousStatus: 'Cancelled',
			customerDisplayName: buildOrderCustomerDisplayName(existingOrder),
			actorUserId: user.id,
			actorEmail: user.email ?? null,
			salesChannel: existingOrder.sales_channel,
			purchaseOrderNumber: existingOrder.purchase_order_number,
			dateRequired: existingOrder.date_required,
			shippingOption: existingOrder.shipping_option,
			shippingCost: Number(existingOrder.shipping_cost ?? 0),
			lines: existingLines
				.filter((line) => Number(line.qty) > 0)
				.map((line) => ({
					sku: line.sku,
					name: line.name,
					qty: Number(line.qty ?? 0),
					unit_price: Number(line.unit_price ?? 0),
					line_total: Number(line.line_total ?? 0),
					tax_free: Boolean(line.tax_free),
					line_note: line.line_note ?? null
				})),
			grandTotal: Number(existingOrder.grand_total ?? 0),
			taxAmount: Number(existingOrder.tax_amount ?? 0),
			taxInclusive: Boolean(existingOrder.tax_inclusive),
			customerInstructions: existingOrder.customer_instructions,
			internalNotes: existingOrder.internal_notes,
			origin: url.origin
		});

		const events: RecordOrderHistoryInput[] = [
			{
				orderId,
				eventType: 'status_changed',
				category: 'status',
				severity: 'info',
				title: 'Order reopened for review',
				description: 'Cancelled → For Review',
				actor,
				metadata: {
					previousStatus: 'Cancelled',
					nextStatus: 'For Review',
					reopened: true
				}
			}
		];
		if (forReviewNotification.sent) {
			events.push({
				orderId,
				eventType: 'email_for_review_sent',
				category: 'email',
				severity: 'info',
				title: 'For Review email sent',
				description: `Notified ${forReviewNotification.recipients.join(', ')}`,
				actor,
				metadata: {
					recipients: forReviewNotification.recipients,
					fromEmail: forReviewNotification.fromEmail ?? null
				}
			});
		} else {
			events.push({
				orderId,
				eventType: 'email_for_review_failed',
				category: 'email',
				severity: 'warning',
				title: 'For Review email not sent',
				description:
					forReviewNotification.warning ?? 'For Review notification was not sent.',
				actor,
				metadata: {
					recipients: forReviewNotification.recipients,
					warning: forReviewNotification.warning
				}
			});
		}
		await recordOrderHistoryEvents(supabase, events);

		return {
			statusAction: 'reopen_order' as const,
			forReviewNotification
		};
	},

	overrideStatus: async ({ request, locals, params, url }) => {
		const { user, role } = await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const [formData, orderRes] = await Promise.all([
			request.formData(),
			supabase
				.from('orders')
				.select('id, status, maropost_order_id')
				.eq('id', orderId)
				.maybeSingle()
		]);

		if (orderRes.error) {
			return fail(500, { error: orderRes.error.message });
		}
		if (!orderRes.data) {
			return fail(404, { error: 'Order not found.' });
		}

		const existingOrder = orderRes.data;
		if (
			!canOverrideOrderStatus({
				status: existingOrder.status,
				role,
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return fail(403, {
				error: 'This order is managed in Maropost and its status cannot be overridden locally.'
			});
		}

		const targetStatus = String(formData.get('target_status') ?? '').trim();
		const reason = String(formData.get('reason') ?? '').trim();

		if (!isValidOverrideTargetStatus(existingOrder.status, targetStatus)) {
			return fail(400, {
				error: 'Please select a valid target local status different from the current status.'
			});
		}
		if (reason.length < 3 || reason.length > 1000) {
			return fail(400, {
				error: 'Please provide an override reason (between 3 and 1,000 characters).'
			});
		}

		const nowIso = new Date().toISOString();
		const { error: updateError } = await supabase
			.from('orders')
			.update({ status: targetStatus })
			.eq('id', orderId);

		if (updateError) {
			return fail(500, { error: updateError.message });
		}

		if (targetStatus === 'For Review' || targetStatus === 'Cancelled') {
			await revokeOpenQuoteApprovalLinks(supabase, orderId, nowIso);
		}

		const actor = await resolveHistoryActor(supabase, user, role);
		await recordOrderHistoryEvent(supabase, {
			orderId,
			eventType: 'status_changed',
			category: 'status',
			severity: 'warning',
			title: `Superadmin overrode status to ${targetStatus}`,
			description: `${existingOrder.status} → ${targetStatus} · Reason: ${reason}`,
			actor,
			occurredAt: nowIso,
			metadata: {
				previousStatus: existingOrder.status,
				nextStatus: targetStatus,
				override: true,
				reason
			}
		});

		return {
			statusAction: 'override_status' as const,
			overrideTargetStatus: targetStatus
		};
	},

	delete: async ({ locals, params, url }) => {
		const { role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const orderId = parseOrderId(params.id);
		if (!orderId) {
			return fail(404, { error: 'Order not found.' });
		}

		const { data: existing, error: lookupError } = await supabase
			.from('orders')
			.select('status, maropost_order_id')
			.eq('id', orderId)
			.maybeSingle();

		if (lookupError) {
			return fail(500, { error: lookupError.message });
		}
		if (
			existing &&
			isOrderMaropostSourceOfTruth({
				status: existing.status,
				maropostOrderId: existing.maropost_order_id
			})
		) {
			return fail(403, {
				error: 'This order is managed in Maropost and cannot be deleted from this app.'
			});
		}
		if (existing && isOrderLockedForRole(existing.status, role)) {
			return fail(403, {
				error: 'This order is currently Under Review and cannot be deleted by sales users.'
			});
		}

		const { error: deleteError } = await supabase.from('orders').delete().eq('id', orderId);

		if (deleteError) {
			return fail(500, { error: deleteError.message });
		}

		redirect(303, '/admin/orders?deleted=1');
	}
};
