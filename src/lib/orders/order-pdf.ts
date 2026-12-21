import type { CompanyProfile } from '../company-profile.ts';
import {
	buildOrderCustomerDisplayName,
	getOrderDisplayNumber,
	resolveGrandTotalTaxLabel,
	type OrderType
} from './constants.ts';
import { resolveEmailCompanyName } from './email-branding.ts';

export type OrderPdfStatusBadgeTone = 'emerald' | 'amber' | 'red' | 'slate';

export interface OrderPdfStatusBadge {
	label: string;
	tone: OrderPdfStatusBadgeTone;
}

export interface OrderPdfHeaderMeta {
	documentTitle: 'QUOTE' | 'SALES ORDER';
	referenceLabel: 'Quote Ref' | 'Order Ref';
	dateLabel: 'Quote Date' | 'Order Date';
	statusBadge: OrderPdfStatusBadge | null;
	isCancelled: boolean;
}

export interface OrderPdfCompanyInfo {
	companyName: string;
	abnAcn: string | null;
	phone: string | null;
	email: string | null;
	website: string | null;
	addressLines: string[];
	logoUrl: string | null;
}

export interface OrderPdfAddress {
	company: string | null;
	contactName: string | null;
	lines: string[];
	phone: string | null;
	email: string | null;
}

export interface OrderPdfLine {
	sku: string;
	title: string;
	qty: number;
	unitPrice: number;
	discountLabel: string;
	hasDiscount: boolean;
	lineTotal: number;
	imageUrl: string | null;
}

export interface OrderPdfDocument {
	orderId: number;
	orderNumber: string;
	displayOrderNumber: string;
	orderType: OrderType;
	status: string;
	headerMeta: OrderPdfHeaderMeta;
	createdAt: string;
	dateRequired: string | null;
	purchaseOrderNumber: string | null;
	shippingOption: string | null;
	customerDisplayName: string;
	company: OrderPdfCompanyInfo;
	billingAddress: OrderPdfAddress | null;
	shippingAddress: OrderPdfAddress | null;
	lines: OrderPdfLine[];
	hasDiscounts: boolean;
	taxInclusive: boolean;
	taxRate: number;
	productSubtotal: number;
	discountSubtotal: number;
	shippingCost: number;
	surchargeAmount: number;
	taxAmount: number;
	grandTotal: number;
	grandTotalTaxLabel: 'incl. GST' | '';
	customerInstructions: string | null;
}

export interface OrderPdfDataResponse {
	ok: true;
	document: OrderPdfDocument;
	filename: string;
	images: {
		logoDataUrl: string | null;
		lineImageDataUrls: Record<string, string>;
	};
}

export interface OrderPdfSourceOrder {
	id: number;
	order_number: string;
	maropost_order_id?: string | null;
	order_type: string;
	status: string;
	created_at: string;
	date_required?: string | null;
	purchase_order_number?: string | null;
	shipping_option?: string | null;
	customer_instructions?: string | null;
	billing_company?: string | null;
	billing_first_name?: string | null;
	billing_last_name?: string | null;
	billing_street_address?: string | null;
	billing_street_address_2?: string | null;
	billing_suburb_city?: string | null;
	billing_state?: string | null;
	billing_postal_code?: string | null;
	billing_country?: string | null;
	billing_phone?: string | null;
	billing_email?: string | null;
	shipping_company?: string | null;
	shipping_first_name?: string | null;
	shipping_last_name?: string | null;
	shipping_street_address?: string | null;
	shipping_street_address_2?: string | null;
	shipping_suburb_city?: string | null;
	shipping_state?: string | null;
	shipping_postal_code?: string | null;
	shipping_country?: string | null;
	shipping_phone?: string | null;
	tax_inclusive: boolean;
	tax_rate: number | string;
	product_subtotal: number | string;
	discount_subtotal: number | string;
	shipping_cost: number | string;
	surcharge_amount: number | string;
	tax_amount: number | string;
	grand_total: number | string;
}

export interface OrderPdfSourceLine {
	sku: string;
	name: string;
	qty: number | string;
	unit_price: number | string;
	discount_type?: string | null;
	discount_percent?: number | string | null;
	discount_amount?: number | string | null;
	coupon_discount?: number | string | null;
	line_total: number | string;
	image_url?: string | null;
}

const QUOTE_STAGE_STATUSES = new Set([
	'For Review',
	'Under Review',
	'Quote Ready',
	'Quote',
	'Quote Sent',
	'Quote Adjustment',
	'Quote Approved'
]);

// Extra characters supported by Windows-1252 (WinAnsiEncoding) outside U+0020..U+007E and U+00A0..U+00FF
const WIN_ANSI_EXTRA_CHARS = new Set([
	'\u20AC', // €
	'\u201A', // ‚
	'\u0192', // ƒ
	'\u201E', // „
	'\u2026', // …
	'\u2020', // †
	'\u2021', // ‡
	'\u02C6', // ˆ
	'\u2030', // ‰
	'\u0160', // Š
	'\u2039', // ‹
	'\u0152', // Œ
	'\u017D', // Ž
	'\u2018', // ‘
	'\u2019', // ’
	'\u201C', // “
	'\u201D', // ”
	'\u2022', // •
	'\u2013', // –
	'\u2014', // —
	'\u02DC', // ˜
	'\u2122', // ™
	'\u0161', // š
	'\u203A', // ›
	'\u0153', // œ
	'\u017E', // ž
	'\u0178' // Ÿ
]);

export function sanitizePdfText(value: string | null | undefined): string {
	if (typeof value !== 'string' || value.length === 0) return '';

	const normalized = value
		.replace(/\r\n|\r/g, '\n')
		.replace(/[\u00A0\t]/g, ' ')
		.replace(/[\u200B-\u200D\uFEFF]/g, '')
		.replace(/\u2192/g, '->') // →
		.replace(/\u2190/g, '<-') // ←
		.replace(/[\u2713\u2714]/g, 'OK') // ✓ ✔
		.replace(/\u00D7/g, 'x') // ×
		.replace(/\u2212/g, '-') // −
		.replace(/\u2265/g, '>=') // ≥
		.replace(/\u2264/g, '<=') // ≤
		.replace(/\u2260/g, '!='); // ≠

	let output = '';
	for (const char of normalized) {
		if (char === '\n') {
			output += char;
			continue;
		}
		const code = char.codePointAt(0);
		if (code === undefined) continue;
		if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
			output += char;
			continue;
		}
		if (WIN_ANSI_EXTRA_CHARS.has(char)) {
			output += char;
		}
	}

	return output;
}

export function sanitizePdfHttpUrl(url: string | null | undefined): string | null {
	if (typeof url !== 'string') return null;
	const trimmed = url.trim();
	if (!trimmed || trimmed.length > 1000) return null;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return null;
		}
		return trimmed;
	} catch {
		return null;
	}
}

export function formatPdfCurrency(value: number): string {
	const numeric = Number.isFinite(value) ? value : 0;
	const formatted = Math.abs(numeric).toLocaleString('en-AU', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	});
	return numeric < 0 ? `-$${formatted}` : `$${formatted}`;
}

export function formatPdfQty(value: number): string {
	const numeric = Number.isFinite(value) ? value : 0;
	return Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(2).replace(/\.?0+$/, '');
}

export function formatPdfPercent(value: number): string {
	const numeric = Number.isFinite(value) ? value : 0;
	return Number.isInteger(numeric)
		? `${numeric}%`
		: `${numeric.toFixed(2).replace(/\.?0+$/, '')}%`;
}

export function formatPdfDate(isoOrDate: string | null | undefined): string | null {
	if (!isoOrDate?.trim()) return null;
	const trimmed = isoOrDate.trim();
	const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	const parsed = isoDateOnly
		? new Date(
				Date.UTC(Number(isoDateOnly[1]), Number(isoDateOnly[2]) - 1, Number(isoDateOnly[3]), 12)
			)
		: new Date(trimmed);

	if (Number.isNaN(parsed.getTime())) {
		return trimmed;
	}

	return parsed.toLocaleDateString('en-AU', {
		day: '2-digit',
		month: 'short',
		year: 'numeric',
		timeZone: 'Australia/Sydney'
	});
}

export function resolveOrderPdfHeaderMeta(params: {
	orderType: OrderType;
	status: string;
}): OrderPdfHeaderMeta {
	const trimmedStatus = params.status.trim();

	if (trimmedStatus === 'Cancelled') {
		const isQuote = params.orderType === 'Quote';
		return {
			documentTitle: isQuote ? 'QUOTE' : 'SALES ORDER',
			referenceLabel: isQuote ? 'Quote Ref' : 'Order Ref',
			dateLabel: isQuote ? 'Quote Date' : 'Order Date',
			statusBadge: { label: 'CANCELLED', tone: 'red' },
			isCancelled: true
		};
	}

	if (QUOTE_STAGE_STATUSES.has(trimmedStatus)) {
		return {
			documentTitle: 'QUOTE',
			referenceLabel: 'Quote Ref',
			dateLabel: 'Quote Date',
			statusBadge: trimmedStatus === 'Quote Approved' ? { label: 'APPROVED', tone: 'emerald' } : null,
			isCancelled: false
		};
	}

	if (trimmedStatus === 'Completed' || trimmedStatus === 'Dispatched') {
		return {
			documentTitle: 'SALES ORDER',
			referenceLabel: 'Order Ref',
			dateLabel: 'Order Date',
			statusBadge: { label: trimmedStatus.toUpperCase(), tone: 'emerald' },
			isCancelled: false
		};
	}

	if (trimmedStatus === 'Backorder') {
		return {
			documentTitle: 'SALES ORDER',
			referenceLabel: 'Order Ref',
			dateLabel: 'Order Date',
			statusBadge: { label: 'BACKORDER', tone: 'amber' },
			isCancelled: false
		};
	}

	return {
		documentTitle: 'SALES ORDER',
		referenceLabel: 'Order Ref',
		dateLabel: 'Order Date',
		statusBadge: { label: (trimmedStatus || 'ORDER').toUpperCase(), tone: 'slate' },
		isCancelled: false
	};
}

export function formatOrderLineDiscount(line: {
	discount_type?: string | null;
	discount_percent?: number | string | null;
	discount_amount?: number | string | null;
	coupon_discount?: number | string | null;
}): { label: string; hasDiscount: boolean } {
	const discountType = line.discount_type === 'amount' ? 'amount' : 'percent';
	const discountPercent = Number(line.discount_percent ?? 0);
	const discountAmount = Number(line.discount_amount ?? 0);
	const couponDiscount = Number(line.coupon_discount ?? 0);

	const parts: string[] = [];

	if (discountType === 'amount') {
		if (Number.isFinite(discountAmount) && discountAmount > 0) {
			parts.push(`-${formatPdfCurrency(discountAmount)}`);
		}
	} else if (Number.isFinite(discountPercent) && discountPercent > 0) {
		parts.push(formatPdfPercent(discountPercent));
	}

	if (Number.isFinite(couponDiscount) && couponDiscount > 0) {
		parts.push(`-${formatPdfCurrency(couponDiscount)}`);
	}

	if (parts.length === 0) {
		return { label: '—', hasDiscount: false };
	}

	return {
		label: parts.join(' + '),
		hasDiscount: true
	};
}

function buildCompanyInfo(
	companyProfile?: Partial<CompanyProfile> | null
): OrderPdfCompanyInfo {
	const companyName = resolveEmailCompanyName(companyProfile?.companyName);
	const street1 = companyProfile?.streetAddress?.trim() || '';
	const street2 = companyProfile?.streetAddress2?.trim() || '';
	const cityLine = [
		companyProfile?.suburbCity?.trim(),
		companyProfile?.state?.trim(),
		companyProfile?.postalCode?.trim()
	]
		.filter(Boolean)
		.join(' ');
	const country = companyProfile?.country?.trim() || '';

	const addressLines = [
		street1,
		street2,
		cityLine,
		country && country.toLowerCase() !== 'australia' ? country : ''
	].filter(Boolean);

	return {
		companyName,
		abnAcn: companyProfile?.abnAcn?.trim() || null,
		phone: companyProfile?.phone?.trim() || null,
		email: companyProfile?.email?.trim() || null,
		website: companyProfile?.website?.trim() || null,
		addressLines,
		logoUrl: sanitizePdfHttpUrl(companyProfile?.logoUrl)
	};
}

function buildPdfAddress(params: {
	company?: string | null;
	firstName?: string | null;
	lastName?: string | null;
	street1?: string | null;
	street2?: string | null;
	suburb?: string | null;
	state?: string | null;
	postalCode?: string | null;
	country?: string | null;
	phone?: string | null;
	email?: string | null;
}): OrderPdfAddress | null {
	const company = params.company?.trim() || null;
	const personName = [params.firstName?.trim(), params.lastName?.trim()].filter(Boolean).join(' ') || null;
	const contactName = personName && personName !== company ? personName : null;
	const street1 = params.street1?.trim() || '';
	const street2 = params.street2?.trim() || '';
	const cityLine = [params.suburb?.trim(), params.state?.trim(), params.postalCode?.trim()]
		.filter(Boolean)
		.join(' ');
	const country = params.country?.trim() || '';
	const phone = params.phone?.trim() || null;
	const email = params.email?.trim() || null;

	const lines = [
		street1,
		street2,
		cityLine,
		country && country.toLowerCase() !== 'australia' ? country : ''
	].filter(Boolean);

	if (!company && !contactName && lines.length === 0 && !phone && !email) {
		return null;
	}

	return {
		company,
		contactName,
		lines,
		phone,
		email
	};
}

function resolveLineImageUrl(
	explicitUrl: string | null | undefined,
	sku: string,
	catalogImageBySku?: ReadonlyMap<string, string | null>
): string | null {
	const direct = sanitizePdfHttpUrl(explicitUrl);
	if (direct) return direct;
	const key = sku.trim().toLowerCase();
	if (!key || !catalogImageBySku) return null;
	return sanitizePdfHttpUrl(catalogImageBySku.get(key));
}

export function buildOrderPdfDocument(params: {
	order: OrderPdfSourceOrder;
	lines: readonly OrderPdfSourceLine[];
	catalogImageBySku?: ReadonlyMap<string, string | null>;
	companyProfile?: Partial<CompanyProfile> | null;
}): OrderPdfDocument {
	const { order, lines, catalogImageBySku, companyProfile } = params;
	const orderType: OrderType = order.order_type === 'Quote' ? 'Quote' : 'Sales Order';
	const status = order.status?.trim() || 'For Review';
	const headerMeta = resolveOrderPdfHeaderMeta({ orderType, status });
	const displayOrderNumber = getOrderDisplayNumber({
		order_number: order.order_number,
		maropost_order_id: order.maropost_order_id
	});
	const taxAmount = Number(order.tax_amount ?? 0);

	const mappedLines: OrderPdfLine[] = lines.map((line) => {
		const discount = formatOrderLineDiscount(line);
		return {
			sku: (line.sku ?? '').trim(),
			title: (line.name ?? '').trim(),
			qty: Number(line.qty ?? 0),
			unitPrice: Number(line.unit_price ?? 0),
			discountLabel: discount.label,
			hasDiscount: discount.hasDiscount,
			lineTotal: Number(line.line_total ?? 0),
			imageUrl: resolveLineImageUrl(line.image_url, line.sku ?? '', catalogImageBySku)
		};
	});

	return {
		orderId: order.id,
		orderNumber: order.order_number,
		displayOrderNumber: displayOrderNumber || order.order_number || String(order.id),
		orderType,
		status,
		headerMeta,
		createdAt: order.created_at,
		dateRequired: order.date_required?.trim() || null,
		purchaseOrderNumber: order.purchase_order_number?.trim() || null,
		shippingOption: order.shipping_option?.trim() || null,
		customerDisplayName: buildOrderCustomerDisplayName(order),
		company: buildCompanyInfo(companyProfile),
		billingAddress: buildPdfAddress({
			company: order.billing_company,
			firstName: order.billing_first_name,
			lastName: order.billing_last_name,
			street1: order.billing_street_address,
			street2: order.billing_street_address_2,
			suburb: order.billing_suburb_city,
			state: order.billing_state,
			postalCode: order.billing_postal_code,
			country: order.billing_country,
			phone: order.billing_phone,
			email: order.billing_email
		}),
		shippingAddress: buildPdfAddress({
			company: order.shipping_company,
			firstName: order.shipping_first_name,
			lastName: order.shipping_last_name,
			street1: order.shipping_street_address,
			street2: order.shipping_street_address_2,
			suburb: order.shipping_suburb_city,
			state: order.shipping_state,
			postalCode: order.shipping_postal_code,
			country: order.shipping_country,
			phone: order.shipping_phone
		}),
		lines: mappedLines,
		hasDiscounts: mappedLines.some((line) => line.hasDiscount),
		taxInclusive: Boolean(order.tax_inclusive),
		taxRate: Number(order.tax_rate ?? 0),
		productSubtotal: Number(order.product_subtotal ?? 0),
		discountSubtotal: Number(order.discount_subtotal ?? 0),
		shippingCost: Number(order.shipping_cost ?? 0),
		surchargeAmount: Number(order.surcharge_amount ?? 0),
		taxAmount,
		grandTotal: Number(order.grand_total ?? 0),
		grandTotalTaxLabel: resolveGrandTotalTaxLabel(taxAmount),
		customerInstructions: order.customer_instructions?.trim() || null
	};
}

export function buildOrderPdfFilename(doc: Pick<OrderPdfDocument, 'orderId' | 'displayOrderNumber' | 'headerMeta'>): string {
	const prefix = doc.headerMeta.documentTitle === 'QUOTE' ? 'Quote' : 'Sales-Order';
	const safeRef = sanitizePdfText(doc.displayOrderNumber)
		.replace(/[\\/:*?"<>|]+/g, '-')
		.replace(/\s+/g, '-')
		.replace(/[^A-Za-z0-9._-]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-+|-+$/g, '');

	if (!safeRef) {
		return `Order-${doc.orderId}.pdf`;
	}

	return `${prefix}-${safeRef}.pdf`;
}

export type BulkOrderPdfExportFormat = 'combined' | 'zip' | 'individual';

function formatSydneyDateStamp(date: Date): string {
	const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
	try {
		return new Intl.DateTimeFormat('en-CA', {
			timeZone: 'Australia/Sydney',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		}).format(safeDate);
	} catch {
		return safeDate.toISOString().slice(0, 10);
	}
}

export function buildBulkOrderPdfFilename(params: {
	format: 'combined' | 'zip';
	count: number;
	singleOrderFilename?: string | null;
	now?: Date;
}): string {
	if (params.format === 'combined' && params.count === 1 && params.singleOrderFilename?.trim()) {
		return params.singleOrderFilename.trim();
	}

	const dateStamp = formatSydneyDateStamp(params.now ?? new Date());
	const safeCount = Math.max(1, Math.trunc(params.count || 1));

	if (params.format === 'zip') {
		return `Orders-PDFs-${dateStamp}-${safeCount}.zip`;
	}

	return `Orders-Combined-${dateStamp}-${safeCount}.pdf`;
}
