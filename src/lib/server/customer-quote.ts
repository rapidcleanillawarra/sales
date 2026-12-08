import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import {
	buildOrderCustomerDisplayName,
	type OrderType
} from '#lib/orders/constants.ts';
import {
	buildDefaultCustomerQuoteSubject,
	resolveCustomerQuoteSender,
	type CustomerQuoteAddress,
	type CustomerQuoteBackorderGroup,
	type CustomerQuoteLineItem,
	type CustomerQuotePreviewData
} from '#lib/orders/customer-quote-email.ts';
import { parseRecipientEmails } from '#lib/orders/for-review-email.ts';
import { getStoredEmailSettings } from './email.ts';
import { loadOrderCreatorSummary } from './order-notifications.ts';

type OrderRow = Database['public']['Tables']['orders']['Row'];

export interface QuoteSourceLineRow {
	sku: string;
	name: string;
	qty: number | string;
	unit_price: number | string;
	discount_percent?: number | string | null;
	line_total: number | string;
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

function mapQuoteLine(row: QuoteSourceLineRow): CustomerQuoteLineItem {
	return {
		sku: row.sku ?? '',
		title: row.name ?? '',
		qty: Number(row.qty ?? 0),
		unitPrice: Number(row.unit_price ?? 0),
		discountPercent: Number(row.discount_percent ?? 0),
		lineTotal: Number(row.line_total ?? 0)
	};
}

export function buildCustomerQuotePreviewData(params: {
	order: OrderRow;
	lines: QuoteSourceLineRow[];
	childBackorders: QuoteSourceBackorder[];
	customerSecondaryEmailsRaw?: string | null;
	defaultSenderEmail: string;
	currentUserName?: string | null;
	currentUserEmail?: string | null;
}): CustomerQuotePreviewData {
	const {
		order,
		lines,
		childBackorders,
		customerSecondaryEmailsRaw,
		defaultSenderEmail,
		currentUserName,
		currentUserEmail
	} = params;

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
		defaultSenderEmail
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
				lineTotal: Number(line.lineTotal ?? 0)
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
		defaultSubject: buildDefaultCustomerQuoteSubject(order.order_number),
		sender: {
			fromEmail: resolvedSender.fromEmail,
			usesLoggedInMailbox: resolvedSender.usesLoggedInMailbox,
			fallbackReason: resolvedSender.fallbackReason,
			senderName: currentUserName?.trim() || null
		},
		billingName,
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
		lines: lines.map(mapQuoteLine),
		backorders
	};
}

export async function loadAuthoritativeCustomerQuotePreview(
	supabase: SupabaseClient<Database>,
	orderId: number,
	currentUser: { id: string; email?: string | null }
): Promise<CustomerQuotePreviewData | null> {
	const [orderRes, linesRes, emailSettings, userSummary] = await Promise.all([
		supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
		supabase
			.from('order_lines')
			.select('sku, name, qty, unit_price, discount_percent, line_total')
			.eq('order_id', orderId)
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true }),
		getStoredEmailSettings(supabase),
		loadOrderCreatorSummary(supabase, currentUser.id)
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
			.select('order_id, sku, name, qty, unit_price, discount_percent, line_total')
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
				lineTotal: Number(row.line_total ?? 0)
			});
			childLinesByOrderId.set(row.order_id, bucket);
		}
	}

	const childBackorders: QuoteSourceBackorder[] = childBackorderRows.map((row) => ({
		orderNumber: row.order_number,
		status: row.status,
		lines: childLinesByOrderId.get(row.id) ?? []
	}));

	return buildCustomerQuotePreviewData({
		order,
		lines: linesRes.data ?? [],
		childBackorders,
		customerSecondaryEmailsRaw: customerRes.data?.secondary_emails ?? null,
		defaultSenderEmail: emailSettings.senderEmail,
		currentUserName: userSummary?.name ?? null,
		currentUserEmail: userSummary?.email ?? currentUser.email ?? null
	});
}
