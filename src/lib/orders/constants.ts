import type { AppRole } from '#lib/auth/rbac.ts';
import {
	AU_STATE_OPTIONS,
	COUNTRY_OPTIONS,
	DOCUMENT_TEMPLATE_OPTIONS,
	USER_GROUP_OPTIONS
} from '#lib/customers/constants.ts';

export { AU_STATE_OPTIONS, COUNTRY_OPTIONS, DOCUMENT_TEMPLATE_OPTIONS, USER_GROUP_OPTIONS };

export const ORDER_FIELD_LIMITS = {
	first_name: 50,
	last_name: 50,
	company: 100,
	street_address: 100,
	street_address_2: 100,
	postal_code: 20,
	suburb_city: 100,
	state: 50,
	phone: 30,
	fax: 30,
	email: 250,
	purchase_order_number: 100,
	tax_reference: 50,
	sku: 100,
	line_name: 250,
	line_note: 250,
	customer_instructions: 2000,
	internal_notes: 2000,
	shipping_option: 100
} as const;

export const SALES_CHANNEL_OPTIONS = [
	'Control Panel',
	'Website',
	'Phone',
	'Email',
	'In-Store'
] as const;

export const ORDER_TYPE_OPTIONS = ['Sales Order', 'Quote'] as const;

export const ORDER_STATUS_OPTIONS = [
	'For Review',
	'Under Review',
	'Quote Ready',
	'Quote',
	'Quote Sent',
	'Quote Adjustment',
	'Quote Approved',
	'Backorder',
	'New',
	'Pending',
	'Pick',
	'Pack',
	'Dispatched',
	'Completed',
	'Cancelled'
] as const;

export const ORDER_LINE_STATUS_OPTIONS = [
	'New',
	'Backorder',
	'Committed',
	'Dispatched',
	'Cancelled'
] as const;

export const ORDER_LINE_DISCOUNT_TYPES = ['percent', 'amount'] as const;

export const WAREHOUSE_OPTIONS = ['Rapidclean'] as const;

export const SHIPPING_OPTION_OPTIONS = [
	'North',
	'South',
	'West',
	'Local',
	'Special Shipping'
] as const;

export const DEFAULT_TAX_RATE = 10;

export type OrderType = (typeof ORDER_TYPE_OPTIONS)[number];
export type OrderStatus = (typeof ORDER_STATUS_OPTIONS)[number];
export type OrderLineStatus = (typeof ORDER_LINE_STATUS_OPTIONS)[number];
export type OrderLineDiscountType = (typeof ORDER_LINE_DISCOUNT_TYPES)[number];
export type ShippingOption = string;

export function isOrderLockedForRole(
	status: string,
	role: AppRole | null | undefined
): boolean {
	return status === 'Under Review' && role !== 'superadmin';
}

export function getOrderDisplayNumber(order: {
	order_number?: string | null;
	orderNumber?: string | null;
	maropost_order_id?: string | null;
	maropostOrderId?: string | null;
}): string {
	const maropostId = (order.maropost_order_id ?? order.maropostOrderId ?? '').trim();
	if (maropostId) return maropostId;
	return (order.order_number ?? order.orderNumber ?? '').trim();
}

export function normalizeShippingOption(
	raw: string | null | undefined,
	fallbackOption: string = SHIPPING_OPTION_OPTIONS[0]
): ShippingOption {
	const trimmed = (raw ?? '').trim();
	if (!trimmed) {
		return fallbackOption;
	}
	if (trimmed.startsWith('Special Shipping |')) {
		return 'Special Shipping';
	}
	return trimmed;
}

export interface OrderLineDraft {
	clientKey: string;
	id: number | null;
	status: OrderLineStatus;
	qty: string;
	bko: string;
	sku: string;
	name: string;
	warehouse: string;
	buy_price: string;
	unit_price: string;
	discount_type: OrderLineDiscountType;
	discount_percent: string;
	discount_amount: string;
	coupon_discount: string;
	tax_free: boolean;
	line_note: string;
	image_url: string | null;
	from_catalog: boolean;
	ignore_backorder?: boolean;
}

export interface ProductSearchOption {
	id: number;
	sku: string;
	model: string;
	default_price: number;
	default_purchase_price: number;
	tax_free: boolean;
	image_url: string | null;
}

export type ProductSuggestionScope = 'customer' | 'store' | 'catalog';

export interface SuggestedProductOption extends ProductSearchOption {
	order_count: number;
	total_qty: number;
	last_ordered_at: string | null;
	last_unit_price: number | null;
	last_qty: number | null;
}

export interface CustomerShippingAddressOption {
	id: number;
	title: string;
	contact_name: string;
	street_address: string | null;
	street_address_2: string | null;
	suburb_city: string | null;
	state: string | null;
	postal_code: string | null;
	country: string;
	phone: string | null;
	fax: string | null;
	status: string;
}

export interface CustomerSearchOption {
	id: number;
	username: string;
	company: string | null;
	first_name: string | null;
	last_name: string | null;
	email: string;
	secondary_emails?: string | null;
	phone: string | null;
	fax: string | null;
	user_group: string;
	billing_street_address: string | null;
	billing_street_address_2: string | null;
	billing_country: string;
	billing_postal_code: string | null;
	billing_suburb_city: string | null;
	billing_state: string | null;
	default_shipping_address_id: number | null;
	default_document_template: string;
	default_invoice_terms: string;
	default_discount_percentage: number;
	shipping_addresses: CustomerShippingAddressOption[];
}

export interface OrderFormValues {
	customer_id: number | null;
	shipping_address_id: number | null;
	create_new_customer: boolean;
	new_customer_username: string;
	new_customer_password: string;
	new_customer_internal_note: string;
	new_customer_user_group: string;
	new_customer_is_active: boolean;
	sales_channel: string;
	order_type: OrderType;
	status: OrderStatus;
	doc_template: string;
	billing_first_name: string;
	billing_last_name: string;
	billing_company: string;
	billing_street_address: string;
	billing_street_address_2: string;
	billing_country: string;
	billing_postal_code: string;
	billing_suburb_city: string;
	billing_state: string;
	billing_phone: string;
	billing_fax: string;
	billing_email: string;
	save_to_account: boolean;
	purchase_order_number: string;
	date_required: string;
	shipping_first_name: string;
	shipping_last_name: string;
	shipping_company: string;
	shipping_street_address: string;
	shipping_street_address_2: string;
	shipping_country: string;
	shipping_postal_code: string;
	shipping_suburb_city: string;
	shipping_state: string;
	shipping_phone: string;
	shipping_fax: string;
	save_to_address_book: boolean;
	tax_reference: string;
	customer_instructions: string;
	internal_notes: string;
	tax_inclusive: boolean;
	tax_rate: string;
	shipping_option: ShippingOption;
	shipping_cost: string;
	surcharge_percent: string;
	amount_paid: string;
	lines: OrderLineDraft[];
}

export interface OrderTotalsSummary {
	productSubtotal: number;
	lineDiscountTotal: number;
	shippingCost: number;
	shippingDiscountAmount: number;
	shippingSubtotal: number;
	discountSubtotal: number;
	surchargePercent: number;
	surchargeAmount: number;
	taxInclusive: boolean;
	taxRate: number;
	taxableProductSubtotal: number;
	taxableShippingSubtotal: number;
	taxableBase: number;
	productTaxAmount: number;
	shippingTaxAmount: number;
	surchargeTaxAmount: number;
	taxAmount: number;
	grandTotal: number;
	amountPaid: number;
	amountOwed: number;
}

export function createClientKey(prefix = 'line'): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
		return `${prefix}-${crypto.randomUUID()}`;
	}
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createEmptyOrderLine(clientKey?: string): OrderLineDraft {
	return {
		clientKey: clientKey ?? createClientKey('line'),
		id: null,
		status: 'New',
		qty: '1',
		bko: '',
		sku: '',
		name: '',
		warehouse: WAREHOUSE_OPTIONS[0],
		buy_price: '',
		unit_price: '0.00',
		discount_type: 'percent',
		discount_percent: '0.00',
		discount_amount: '0.00',
		coupon_discount: '0.00',
		tax_free: false,
		line_note: '',
		image_url: null,
		from_catalog: false,
		ignore_backorder: false
	};
}

export function isRequestedProductLine(
	line: Pick<OrderLineDraft, 'sku' | 'name' | 'from_catalog'>
): boolean {
	return Boolean((line.sku.trim() || line.name.trim()) && !line.from_catalog);
}

export function createEmptyOrderFormValues(
	defaultShippingOption: string = SHIPPING_OPTION_OPTIONS[0]
): OrderFormValues {
	return {
		customer_id: null,
		shipping_address_id: null,
		create_new_customer: false,
		new_customer_username: '',
		new_customer_password: '',
		new_customer_internal_note: '',
		new_customer_user_group: USER_GROUP_OPTIONS[0],
		new_customer_is_active: true,
		sales_channel: SALES_CHANNEL_OPTIONS[0],
		order_type: 'Sales Order',
		status: 'For Review',
		doc_template: DOCUMENT_TEMPLATE_OPTIONS[0],
		billing_first_name: '',
		billing_last_name: '',
		billing_company: '',
		billing_street_address: '',
		billing_street_address_2: '',
		billing_country: 'Australia',
		billing_postal_code: '',
		billing_suburb_city: '',
		billing_state: '',
		billing_phone: '',
		billing_fax: '',
		billing_email: '',
		save_to_account: false,
		purchase_order_number: '',
		date_required: '',
		shipping_first_name: '',
		shipping_last_name: '',
		shipping_company: '',
		shipping_street_address: '',
		shipping_street_address_2: '',
		shipping_country: 'Australia',
		shipping_postal_code: '',
		shipping_suburb_city: '',
		shipping_state: '',
		shipping_phone: '',
		shipping_fax: '',
		save_to_address_book: false,
		tax_reference: '',
		customer_instructions: '',
		internal_notes: '',
		tax_inclusive: false,
		tax_rate: DEFAULT_TAX_RATE.toFixed(3),
		shipping_option: defaultShippingOption || SHIPPING_OPTION_OPTIONS[0],
		shipping_cost: '0.00',
		surcharge_percent: '0.00',
		amount_paid: '0.00',
		lines: [createEmptyOrderLine('line-1')]
	};
}

export function formatCurrency(amount: number, decimals = 2): string {
	const safe = Number.isFinite(amount) ? amount : 0;
	const abs = Math.abs(safe).toFixed(decimals);
	return safe < 0 ? `-$${abs}` : `$${abs}`;
}

export function extractFirstName(fullName: string | null | undefined): string {
	const trimmed = (fullName ?? '').trim();
	if (!trimmed) return '';
	return trimmed.split(/\s+/)[0] ?? '';
}

export function resolveGrandTotalTaxLabel(
	taxAmount: number | null | undefined
): 'incl. GST' | '' {
	return typeof taxAmount === 'number' && Number.isFinite(taxAmount) && taxAmount > 0
		? 'incl. GST'
		: '';
}

export function splitFullName(fullName: string | null | undefined): {
	firstName: string;
	lastName: string;
} {
	const trimmed = (fullName ?? '').trim();
	if (!trimmed) return { firstName: '', lastName: '' };
	const spaceIndex = trimmed.indexOf(' ');
	if (spaceIndex === -1) {
		return { firstName: trimmed, lastName: '' };
	}
	return {
		firstName: trimmed.slice(0, spaceIndex).trim(),
		lastName: trimmed.slice(spaceIndex + 1).trim()
	};
}

export function buildOrderCustomerDisplayName(order: {
	billing_company?: string | null;
	billing_first_name?: string | null;
	billing_last_name?: string | null;
	shipping_company?: string | null;
	shipping_first_name?: string | null;
	shipping_last_name?: string | null;
	billing_email?: string | null;
}): string {
	const billingName = [order.billing_first_name, order.billing_last_name]
		.filter((part) => Boolean(part?.trim()))
		.join(' ')
		.trim();
	const shippingName = [order.shipping_first_name, order.shipping_last_name]
		.filter((part) => Boolean(part?.trim()))
		.join(' ')
		.trim();

	return (
		order.billing_company?.trim() ||
		billingName ||
		order.shipping_company?.trim() ||
		shippingName ||
		order.billing_email?.trim() ||
		'Walk-in / Unassigned'
	);
}

export function applyCustomerToOrderFormValues(
	current: OrderFormValues,
	customer: CustomerSearchOption
): OrderFormValues {
	const next: OrderFormValues = {
		...current,
		customer_id: customer.id,
		doc_template: customer.default_document_template || current.doc_template || 'Default',
		billing_first_name: customer.first_name ?? '',
		billing_last_name: customer.last_name ?? '',
		billing_company: customer.company ?? '',
		billing_street_address: customer.billing_street_address ?? '',
		billing_street_address_2: customer.billing_street_address_2 ?? '',
		billing_country: customer.billing_country || 'Australia',
		billing_postal_code: customer.billing_postal_code ?? '',
		billing_suburb_city: customer.billing_suburb_city ?? '',
		billing_state: customer.billing_state ?? '',
		billing_phone: customer.phone ?? '',
		billing_fax: customer.fax ?? '',
		billing_email: customer.email ?? ''
	};

	const preferredAddress =
		customer.shipping_addresses.find(
			(addr) => addr.id === customer.default_shipping_address_id
		) ??
		customer.shipping_addresses[0] ??
		null;

	if (preferredAddress) {
		return applyShippingAddressToOrderFormValues(next, preferredAddress, customer.company ?? '');
	}

	return {
		...next,
		shipping_address_id: null
	};
}

export function applyShippingAddressToOrderFormValues(
	current: OrderFormValues,
	address: CustomerShippingAddressOption | null,
	fallbackCompany = ''
): OrderFormValues {
	if (!address) {
		return {
			...current,
			shipping_address_id: null
		};
	}

	const { firstName, lastName } = splitFullName(address.contact_name);

	return {
		...current,
		shipping_address_id: address.id,
		shipping_first_name: firstName,
		shipping_last_name: lastName,
		shipping_company: fallbackCompany || current.shipping_company || current.billing_company,
		shipping_street_address: address.street_address ?? '',
		shipping_street_address_2: address.street_address_2 ?? '',
		shipping_country: address.country || 'Australia',
		shipping_postal_code: address.postal_code ?? '',
		shipping_suburb_city: address.suburb_city ?? '',
		shipping_state: address.state ?? '',
		shipping_phone: address.phone ?? '',
		shipping_fax: address.fax ?? ''
	};
}
