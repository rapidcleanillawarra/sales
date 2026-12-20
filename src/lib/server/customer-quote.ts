import type { SupabaseClient } from '@supabase/supabase-js';
import { createDefaultCompanyProfile, type CompanyProfile } from '#lib/company-profile.ts';
import type { Database } from '#lib/database.types.ts';
import {
	buildOrderCustomerDisplayName,
	type OrderType
} from '#lib/orders/constants.ts';
import { normalizeQuoteBrochureSnapshots } from '#lib/orders/brochures.ts';
import {
	buildDefaultCustomerQuoteSubject,
	resolveCustomerQuoteSender,
	type CustomerQuoteAddress,
	type CustomerQuoteBackorderGroup,
	type CustomerQuoteLineItem,
	type CustomerQuotePreviewData,
	type OrderQuoteSendLogEntry
} from '#lib/orders/customer-quote-email.ts';
import { toEmailCompanyBranding } from '#lib/orders/email-branding.ts';
import { parseRecipientEmails } from '#lib/orders/for-review-email.ts';
import {
	computeQuoteSnapshotHash,
	evaluateQuoteApprovalState,
	hashQuoteApprovalToken,
	type OrderQuoteApprovalSummary,
	type QuoteApprovalState,
	type QuoteResponseAction
} from '#lib/orders/quote-approval.ts';
import { getCompanyProfile } from './company-profile.ts';
import { getStoredEmailSettings, resolveTenantEmailDomains } from './email.ts';
import { loadOrderCreatorSummary } from './order-notifications.ts';

type OrderRow = Database['public']['Tables']['orders']['Row'];

export interface QuoteSourceLineRow {
	sku: string;
	name: string;
	qty: number | string;
	unit_price: number | string;
	discount_percent?: number | string | null;
	line_total: number | string;
	image_url?: string | null;
}

export interface QuoteSourceBackorder {
	orderNumber: string;
	status: string;
	lines: Array<{
		sku: string;
		name: string;
		qty: number;
		unitPrice: number;
		discountPercent: number;
		lineTotal: number;
		imageUrl?: string | null;
	}>;
}

function buildQuoteAddress(
	company: string | null | undefined,
	firstName: string | null | undefined,
	lastName: string | null | undefined,
	street1: string | null | undefined,
	street2: string | null | undefined,
	suburb: string | null | undefined,
	state: string | null | undefined,
	postalCode: string | null | undefined,
	country: string | null | undefined
): CustomerQuoteAddress | null {
	const hasAnyValue = [company, firstName, lastName, street1, street2, suburb, state, postalCode].some(
		(part) => Boolean(part?.trim())
	);
	if (!hasAnyValue) return null;
	return {
		company: company ?? null,
		firstName: firstName ?? null,
		lastName: lastName ?? null,
		street1: street1 ?? null,
		street2: street2 ?? null,
		suburb: suburb ?? null,
		state: state ?? null,
		postalCode: postalCode ?? null,
		country: country ?? null
	};
}

function resolveLineImageUrl(
	explicitUrl: string | null | undefined,
	sku: string,
	catalogImageBySku?: ReadonlyMap<string, string | null>
): string | null {
	const direct = explicitUrl?.trim();
	if (direct) return direct;
	const normalizedSku = sku.trim().toLowerCase();
	if (!normalizedSku || !catalogImageBySku) return null;
	return catalogImageBySku.get(normalizedSku)?.trim() || null;
}

function mapQuoteLine(
	row: QuoteSourceLineRow,
	catalogImageBySku?: ReadonlyMap<string, string | null>
): CustomerQuoteLineItem {
	return {
		sku: row.sku ?? '',
		title: row.name ?? '',
		qty: Number(row.qty ?? 0),
		unitPrice: Number(row.unit_price ?? 0),
		discountPercent: Number(row.discount_percent ?? 0),
		lineTotal: Number(row.line_total ?? 0),
		imageUrl: resolveLineImageUrl(row.image_url, row.sku ?? '', catalogImageBySku)
	};
}

export function buildCustomerQuotePreviewData(params: {
	order: OrderRow;
	lines: QuoteSourceLineRow[];
	childBackorders: QuoteSourceBackorder[];
	catalogImageBySku?: ReadonlyMap<string, string | null>;
	customerSecondaryEmailsRaw?: string | null;
	defaultSenderEmail: string;
	currentUserName?: string | null;
	currentUserEmail?: string | null;
	tenantDomains?: readonly string[];
	companyProfile?: Pick<CompanyProfile, 'companyName' | 'logoUrl' | 'website'> | null;
}): CustomerQuotePreviewData {
	const {
		order,
		lines,
		childBackorders,
		catalogImageBySku,
		customerSecondaryEmailsRaw,
		defaultSenderEmail,
		currentUserName,
		currentUserEmail,
		tenantDomains,
		companyProfile
	} = params;

	const companyBranding = toEmailCompanyBranding(companyProfile);

	const orderType: OrderType = order.order_type === 'Quote' ? 'Quote' : 'Sales Order';
	const defaultTo = order.billing_email?.trim() ?? '';
	const normalizedDefaultTo = defaultTo.toLowerCase();
	const secondaryEmails = parseRecipientEmails(customerSecondaryEmailsRaw)
		.recipients.filter((email) => email.toLowerCase() !== normalizedDefaultTo);

	const billingName =
		[order.billing_first_name?.trim(), order.billing_last_name?.trim()]
			.filter(Boolean)
			.join(' ') || null;

	const resolvedSender = resolveCustomerQuoteSender({
		currentUserEmail: currentUserEmail ?? null,
		defaultSenderEmail,
		tenantDomains
	});

	const backorders: CustomerQuoteBackorderGroup[] = childBackorders
		.filter((group) => group.lines.length > 0)
		.map((group) => ({
			orderNumber: group.orderNumber,
			status: group.status,
			lines: group.lines.map((line) => ({
				sku: line.sku,
				title: line.name,
				qty: Number(line.qty ?? 0),
				unitPrice: Number(line.unitPrice ?? 0),
				discountPercent: Number(line.discountPercent ?? 0),
				lineTotal: Number(line.lineTotal ?? 0),
				imageUrl: resolveLineImageUrl(line.imageUrl, line.sku, catalogImageBySku)
			}))
		}));

	return {
		orderId: order.id,
		orderNumber: order.order_number,
		orderType,
		status: order.status,
		createdAt: order.created_at,
		dateRequired: order.date_required ?? null,
		purchaseOrderNumber: order.purchase_order_number ?? null,
		customerDisplayName: buildOrderCustomerDisplayName(order),
		defaultTo,
		secondaryEmails,
		defaultSubject: buildDefaultCustomerQuoteSubject(order.order_number, companyBranding.companyName),
		companyBranding,
		sender: {
			fromEmail: resolvedSender.fromEmail,
			usesLoggedInMailbox: resolvedSender.usesLoggedInMailbox,
			fallbackReason: resolvedSender.fallbackReason,
			senderName: currentUserName?.trim() || null
		},
		billingFirstName: order.billing_first_name?.trim() || null,
		billingName,
		shippingFirstName: order.shipping_first_name?.trim() || null,
		billingCompany: order.billing_company?.trim() || null,
		billingAddress: buildQuoteAddress(
			order.billing_company,
			order.billing_first_name,
			order.billing_last_name,
			order.billing_street_address,
			order.billing_street_address_2,
			order.billing_suburb_city,
			order.billing_state,
			order.billing_postal_code,
			order.billing_country
		),
		shippingAddress: buildQuoteAddress(
			order.shipping_company,
			order.shipping_first_name,
			order.shipping_last_name,
			order.shipping_street_address,
			order.shipping_street_address_2,
			order.shipping_suburb_city,
			order.shipping_state,
			order.shipping_postal_code,
			order.shipping_country
		),
		shippingOption: order.shipping_option?.trim() || null,
		customerInstructions: order.customer_instructions?.trim() || null,
		taxInclusive: Boolean(order.tax_inclusive),
		taxRate: Number(order.tax_rate ?? 0),
		productSubtotal: Number(order.product_subtotal ?? 0),
		discountSubtotal: Number(order.discount_subtotal ?? 0),
		shippingCost: Number(order.shipping_cost ?? 0),
		surchargeAmount: Number(order.surcharge_amount ?? 0),
		taxAmount: Number(order.tax_amount ?? 0),
		grandTotal: Number(order.grand_total ?? 0),
		lines: lines.map((line) => mapQuoteLine(line, catalogImageBySku)),
		backorders
	};
}

export async function loadAuthoritativeCustomerQuotePreview(
	supabase: SupabaseClient<Database>,
	orderId: number,
	currentUser: { id: string | null; email?: string | null; name?: string | null }
): Promise<CustomerQuotePreviewData | null> {
	const [orderRes, linesRes, emailSettings, userSummary, tenantDomainsRes, companyProfile] =
		await Promise.all([
			supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
			supabase
				.from('order_lines')
				.select('sku, name, qty, unit_price, discount_percent, line_total, image_url')
				.eq('order_id', orderId)
				.order('sort_order', { ascending: true })
				.order('id', { ascending: true }),
			getStoredEmailSettings(supabase),
			currentUser.id
				? loadOrderCreatorSummary(supabase, currentUser.id)
				: Promise.resolve(null),
			resolveTenantEmailDomains(supabase).catch(() => null),
			getCompanyProfile(supabase).catch(() => createDefaultCompanyProfile())
		]);

	if (orderRes.error) {
		throw new Error(orderRes.error.message);
	}
	if (!orderRes.data) {
		return null;
	}
	if (linesRes.error) {
		throw new Error(linesRes.error.message);
	}

	const order = orderRes.data;
	const rootOrderId = order.parent_order_id ?? order.id;

	const [customerRes, backordersRes] = await Promise.all([
		order.customer_id
			? supabase
					.from('customers')
					.select('secondary_emails')
					.eq('id', order.customer_id)
					.maybeSingle()
			: Promise.resolve({ data: null, error: null }),
		supabase
			.from('orders')
			.select('id, order_number, status')
			.eq('parent_order_id', rootOrderId)
			.neq('id', order.id)
			.order('id', { ascending: true })
	]);

	if (backordersRes.error) {
		throw new Error(backordersRes.error.message);
	}

	const childBackorderRows = backordersRes.data ?? [];
	const childLinesByOrderId = new Map<number, QuoteSourceBackorder['lines']>();

	if (childBackorderRows.length > 0) {
		const { data: childLinesRows, error: childLinesError } = await supabase
			.from('order_lines')
			.select('order_id, sku, name, qty, unit_price, discount_percent, line_total, image_url')
			.in(
				'order_id',
				childBackorderRows.map((row) => row.id)
			)
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true });

		if (childLinesError) {
			throw new Error(childLinesError.message);
		}

		for (const row of childLinesRows ?? []) {
			const bucket = childLinesByOrderId.get(row.order_id) ?? [];
			bucket.push({
				sku: row.sku ?? '',
				name: row.name ?? '',
				qty: Number(row.qty ?? 0),
				unitPrice: Number(row.unit_price ?? 0),
				discountPercent: Number(row.discount_percent ?? 0),
				lineTotal: Number(row.line_total ?? 0),
				imageUrl: row.image_url ?? null
			});
			childLinesByOrderId.set(row.order_id, bucket);
		}
	}

	const childBackorders: QuoteSourceBackorder[] = childBackorderRows.map((row) => ({
		orderNumber: row.order_number,
		status: row.status,
		lines: childLinesByOrderId.get(row.id) ?? []
	}));

	const mainLines = linesRes.data ?? [];
	const missingImageSkus = [
		...new Set(
			[
				...mainLines
					.filter((line) => !line.image_url?.trim())
					.map((line) => line.sku?.trim() ?? ''),
				...childBackorders.flatMap((group) =>
					group.lines
						.filter((line) => !line.imageUrl?.trim())
						.map((line) => line.sku.trim())
				)
			].filter(Boolean)
		)
	];

	const catalogImageBySku =
		missingImageSkus.length > 0
			? await lookupCatalogImagesBySkus(supabase, missingImageSkus)
			: new Map<string, string | null>();

	return buildCustomerQuotePreviewData({
		order,
		lines: mainLines,
		childBackorders,
		catalogImageBySku,
		customerSecondaryEmailsRaw: customerRes.data?.secondary_emails ?? null,
		defaultSenderEmail: emailSettings.senderEmail,
		currentUserName: userSummary?.name ?? currentUser.name ?? null,
		currentUserEmail: userSummary?.email ?? currentUser.email ?? null,
		tenantDomains: tenantDomainsRes?.domains,
		companyProfile
	});
}

export async function loadOrderQuoteSendLogs(
	supabase: SupabaseClient<Database>,
	orderId: number
): Promise<OrderQuoteSendLogEntry[]> {
	const { data, error } = await supabase
		.from('order_quote_logs')
		.select(
			'id, order_id, sent_by, sent_by_name, sent_by_email, from_email, to_recipients, cc_recipients, subject, included_backorders, sent_at'
		)
		.eq('order_id', orderId)
		.order('sent_at', { ascending: false })
		.order('id', { ascending: false });

	if (error || !data) {
		return [];
	}

	return data.map((row) => ({
		id: row.id,
		orderId: row.order_id,
		sentBy: row.sent_by,
		sentByName: row.sent_by_name,
		sentByEmail: row.sent_by_email,
		fromEmail: row.from_email,
		toRecipients: Array.isArray(row.to_recipients) ? row.to_recipients : [],
		ccRecipients: Array.isArray(row.cc_recipients) ? row.cc_recipients : [],
		subject: row.subject,
		includedBackorders: Boolean(row.included_backorders),
		sentAt: row.sent_at
	}));
}

export async function lookupCatalogImagesBySkus(
	supabase: SupabaseClient<Database>,
	skus: string[]
): Promise<Map<string, string | null>> {
	const imageBySku = new Map<string, string | null>();
	const uniqueCandidates = [
		...new Set(
			skus
				.map((sku) => sku.trim())
				.filter(Boolean)
				.flatMap((sku) => [sku, sku.toUpperCase(), sku.toLowerCase()])
		)
	];
	if (uniqueCandidates.length === 0) {
		return imageBySku;
	}

	const { data: productRows } = await supabase
		.from('products')
		.select('sku, image_url, is_active')
		.in('sku', uniqueCandidates);

	const activeSetBySku = new Map<string, boolean>();
	for (const row of productRows ?? []) {
		const key = row.sku.trim().toLowerCase();
		const imageUrl = row.image_url?.trim() || null;
		if (!key || !imageUrl) continue;
		const existingIsActive = activeSetBySku.get(key) ?? false;
		if (!imageBySku.has(key) || (row.is_active && !existingIsActive)) {
			imageBySku.set(key, imageUrl);
			activeSetBySku.set(key, Boolean(row.is_active));
		}
	}

	const unresolvedSkus = [
		...new Set(
			skus
				.map((sku) => sku.trim())
				.filter(Boolean)
				.filter((sku) => !imageBySku.get(sku.toLowerCase()))
				.flatMap((sku) => [sku, sku.toUpperCase(), sku.toLowerCase()])
		)
	];

	if (unresolvedSkus.length > 0) {
		const { data: requestedRows } = await supabase
			.from('maropost_created_products')
			.select('sku, image_url')
			.in('sku', unresolvedSkus)
			.order('created_at', { ascending: false });

		for (const row of requestedRows ?? []) {
			const key = row.sku.trim().toLowerCase();
			const imageUrl = row.image_url?.trim() || null;
			if (key && imageUrl && !imageBySku.get(key)) {
				imageBySku.set(key, imageUrl);
			}
		}
	}

	return imageBySku;
}

type QuoteApprovalRow = Database['public']['Tables']['order_quote_approvals']['Row'];

function normalizeResponseAction(
	raw: string | null | undefined,
	approvedAt: string | null | undefined
): QuoteResponseAction | null {
	const cleaned = raw?.trim().toLowerCase();
	if (cleaned === 'approve' || cleaned === 'adjust' || cleaned === 'cancel') {
		return cleaned;
	}
	return approvedAt ? 'approve' : null;
}

function mapOrderQuoteApprovalRow(row: QuoteApprovalRow): OrderQuoteApprovalSummary {
	return {
		id: row.id,
		orderId: row.order_id,
		quoteLogId: row.quote_log_id,
		quoteSnapshotHash: row.quote_snapshot_hash,
		includedBackorders: Boolean(row.included_backorders),
		sentToEmails: Array.isArray(row.sent_to_emails) ? row.sent_to_emails : [],
		sentFromEmail: row.sent_from_email,
		sentBy: row.sent_by,
		sentByName: row.sent_by_name,
		sentByEmail: row.sent_by_email,
		expiresAt: row.expires_at,
		revokedAt: row.revoked_at,
		approvedAt: row.approved_at,
		approvedByName: row.approved_by_name,
		approvedPoNumber: row.approved_po_number,
		approvalNote: row.approval_note,
		responseAction: normalizeResponseAction(row.response_action, row.approved_at),
		respondedAt: row.responded_at ?? row.approved_at,
		respondedByName: row.responded_by_name ?? row.approved_by_name,
		responseNote: row.response_note ?? row.approval_note,
		attachedBrochures: normalizeQuoteBrochureSnapshots(row.attached_brochures),
		createdAt: row.created_at
	};
}

export async function loadOrderQuoteApprovals(
	supabase: SupabaseClient<Database>,
	orderId: number
): Promise<OrderQuoteApprovalSummary[]> {
	const { data, error } = await supabase
		.from('order_quote_approvals')
		.select('*')
		.eq('order_id', orderId)
		.order('created_at', { ascending: false })
		.order('id', { ascending: false });

	if (error || !data) {
		return [];
	}

	return data.map(mapOrderQuoteApprovalRow);
}

export type PublicQuoteApprovalLookupResult =
	| { found: false }
	| {
			found: true;
			state: QuoteApprovalState;
			approval: OrderQuoteApprovalSummary;
			preview: CustomerQuotePreviewData;
			currentSnapshotHash: string;
			orderCreatedBy: string | null;
			orderStatus: string;
			orderMaropostId: string | null;
	  };

export async function loadPublicQuoteApprovalByToken(
	adminClient: SupabaseClient<Database>,
	rawToken: string
): Promise<PublicQuoteApprovalLookupResult> {
	const tokenHash = await hashQuoteApprovalToken(rawToken);
	if (!tokenHash) {
		return { found: false };
	}

	const { data: approvalRow, error: approvalError } = await adminClient
		.from('order_quote_approvals')
		.select('*')
		.eq('token_hash', tokenHash)
		.maybeSingle();

	if (approvalError || !approvalRow) {
		return { found: false };
	}

	const preview = await loadAuthoritativeCustomerQuotePreview(adminClient, approvalRow.order_id, {
		id: approvalRow.sent_by ?? '00000000-0000-0000-0000-000000000000',
		email: approvalRow.sent_from_email
	});

	if (!preview) {
		return { found: false };
	}

	const { data: orderMeta } = await adminClient
		.from('orders')
		.select('created_by, status, maropost_order_id')
		.eq('id', approvalRow.order_id)
		.maybeSingle();

	const normalizedPreview: CustomerQuotePreviewData = {
		...preview,
		backorders: approvalRow.included_backorders ? preview.backorders : [],
		sender: {
			fromEmail: approvalRow.sent_from_email,
			usesLoggedInMailbox: true,
			fallbackReason: null,
			senderName: approvalRow.sent_by_name ?? preview.sender.senderName
		}
	};

	const currentSnapshotHash = await computeQuoteSnapshotHash(
		normalizedPreview,
		Boolean(approvalRow.included_backorders)
	);

	const state = evaluateQuoteApprovalState({
		approval: {
			approvedAt: approvalRow.approved_at,
			responseAction: approvalRow.response_action,
			respondedAt: approvalRow.responded_at,
			revokedAt: approvalRow.revoked_at,
			expiresAt: approvalRow.expires_at,
			quoteSnapshotHash: approvalRow.quote_snapshot_hash
		},
		currentOrderStatus: orderMeta?.status ?? normalizedPreview.status,
		currentSnapshotHash
	});

	return {
		found: true,
		state,
		approval: mapOrderQuoteApprovalRow(approvalRow),
		preview: normalizedPreview,
		currentSnapshotHash,
		orderCreatedBy: orderMeta?.created_by ?? null,
		orderStatus: orderMeta?.status ?? normalizedPreview.status,
		orderMaropostId: orderMeta?.maropost_order_id ?? null
	};
}
