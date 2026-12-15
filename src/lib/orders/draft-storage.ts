import {
	ORDER_FIELD_LIMITS,
	ORDER_LINE_STATUS_OPTIONS,
	ORDER_STATUS_OPTIONS,
	ORDER_TYPE_OPTIONS,
	WAREHOUSE_OPTIONS,
	createClientKey,
	createEmptyOrderFormValues,
	createEmptyOrderLine,
	normalizeShippingOption,
	type CustomerSearchOption,
	type CustomerShippingAddressOption,
	type OrderFormValues,
	type OrderLineDraft,
	type OrderLineStatus,
	type OrderStatus,
	type OrderType,
	type ShippingOption
} from './constants.ts';

export const ORDER_DRAFT_STORAGE_PREFIX = 'sales-admin:order-draft:new';
export const ORDER_DRAFT_STORAGE_VERSION = 1;

export interface SavedOrderDraft {
	version: typeof ORDER_DRAFT_STORAGE_VERSION;
	updatedAt: string;
	values: OrderFormValues;
	selectedCustomer: CustomerSearchOption | null;
}

export function buildOrderDraftStorageKey(userId?: string | null): string {
	const trimmed = userId?.trim();
	return trimmed ? `${ORDER_DRAFT_STORAGE_PREFIX}:${trimmed}` : ORDER_DRAFT_STORAGE_PREFIX;
}

export function isLineBlankForDraft(line: OrderLineDraft): boolean {
	return (
		line.id === null &&
		!line.sku.trim() &&
		!line.name.trim() &&
		!line.line_note.trim() &&
		!line.image_url &&
		line.status === 'New' &&
		String(line.qty ?? '') === '1' &&
		String(line.bko ?? '') === '' &&
		line.warehouse === WAREHOUSE_OPTIONS[0] &&
		String(line.buy_price ?? '').trim() === '' &&
		String(line.unit_price ?? '') === '0.00' &&
		line.discount_type === 'percent' &&
		String(line.discount_percent ?? '') === '0.00' &&
		String(line.discount_amount ?? '') === '0.00' &&
		String(line.coupon_discount ?? '') === '0.00' &&
		line.tax_free === false &&
		line.from_catalog === false
	);
}

export function hasOrderDraftContent(
	values: OrderFormValues,
	defaultShippingOption?: string
): boolean {
	const defaults = createEmptyOrderFormValues(defaultShippingOption);

	const scalarKeys = (Object.keys(defaults) as Array<keyof OrderFormValues>).filter(
		(key) => key !== 'lines' && key !== 'new_customer_password'
	);

	for (const key of scalarKeys) {
		if (values[key] !== defaults[key]) {
			return true;
		}
	}

	if (values.lines.length !== 1) {
		return true;
	}

	return !isLineBlankForDraft(values.lines[0]);
}

export function countDraftNonBlankLines(values: OrderFormValues): number {
	return values.lines.filter((line) => !isLineBlankForDraft(line)).length;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback: string): string {
	return typeof value === 'string' ? value : fallback;
}

function readNullableString(value: unknown, fallback: string | null): string | null {
	if (value === null) return null;
	return typeof value === 'string' ? value : fallback;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

function readPositiveIntOrNull(value: unknown): number | null {
	if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
		return value;
	}
	return null;
}

function readNumericString(value: unknown, fallback: string): string {
	if (typeof value === 'string') return value;
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	return fallback;
}

function readBuyPriceString(value: unknown): string {
	if (typeof value === 'string') return value;
	if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
		return String(value);
	}
	return '';
}

function sanitizeLine(raw: unknown, index: number, usedKeys: Set<string>): OrderLineDraft {
	const fallback = createEmptyOrderLine(`line-${index + 1}`);
	if (!isRecord(raw)) {
		usedKeys.add(fallback.clientKey);
		return fallback;
	}

	let clientKey = readString(raw.clientKey, '').trim();
	if (!clientKey || usedKeys.has(clientKey)) {
		clientKey = createClientKey('line');
		while (usedKeys.has(clientKey)) {
			clientKey = createClientKey('line');
		}
	}
	usedKeys.add(clientKey);

	const statusRaw = readString(raw.status, fallback.status);
	const status: OrderLineStatus = ORDER_LINE_STATUS_OPTIONS.includes(statusRaw as OrderLineStatus)
		? (statusRaw as OrderLineStatus)
		: fallback.status;

	const imageUrl = readNullableString(raw.image_url, fallback.image_url);

	return {
		clientKey,
		id: readPositiveIntOrNull(raw.id),
		status,
		qty: readNumericString(raw.qty, fallback.qty),
		bko: readNumericString(raw.bko, fallback.bko),
		sku: readString(raw.sku, fallback.sku),
		name: readString(raw.name, fallback.name),
		warehouse: readString(raw.warehouse, fallback.warehouse) || fallback.warehouse,
		buy_price: readBuyPriceString(raw.buy_price),
		unit_price: readNumericString(raw.unit_price, fallback.unit_price),
		discount_type: raw.discount_type === 'amount' ? 'amount' : 'percent',
		discount_percent: readNumericString(raw.discount_percent, fallback.discount_percent),
		discount_amount: readNumericString(raw.discount_amount, fallback.discount_amount),
		coupon_discount: readNumericString(raw.coupon_discount, fallback.coupon_discount),
		tax_free: readBoolean(raw.tax_free, fallback.tax_free),
		line_note: readString(raw.line_note, fallback.line_note),
		image_url: imageUrl,
		from_catalog: readBoolean(raw.from_catalog, Boolean(imageUrl)),
		ignore_backorder: readBoolean(raw.ignore_backorder, false)
	};
}

function sanitizeOrderFormValues(
	raw: unknown,
	defaultShippingOption?: string
): OrderFormValues | null {
	if (!isRecord(raw)) return null;

	const defaults = createEmptyOrderFormValues(defaultShippingOption);

	const orderTypeRaw = readString(raw.order_type, defaults.order_type);
	const order_type: OrderType = ORDER_TYPE_OPTIONS.includes(orderTypeRaw as OrderType)
		? (orderTypeRaw as OrderType)
		: defaults.order_type;

	const rawStatus = readString(raw.status, defaults.status);
	const statusRaw = rawStatus === 'Approved' ? 'Quote Approved' : rawStatus;
	const status: OrderStatus = ORDER_STATUS_OPTIONS.includes(statusRaw as OrderStatus)
		? (statusRaw as OrderStatus)
		: defaults.status;

	const shippingOptionRaw = readString(raw.shipping_option, defaults.shipping_option);
	const normalizedShipping = normalizeShippingOption(shippingOptionRaw, defaults.shipping_option);
	const shipping_option: ShippingOption =
		normalizedShipping.length > 0 && normalizedShipping.length <= ORDER_FIELD_LIMITS.shipping_option
			? normalizedShipping
			: defaults.shipping_option;

	const usedKeys = new Set<string>();
	const lines: OrderLineDraft[] =
		Array.isArray(raw.lines) && raw.lines.length > 0
			? raw.lines.map((item, idx) => sanitizeLine(item, idx, usedKeys))
			: [createEmptyOrderLine('line-1')];

	return {
		customer_id: readPositiveIntOrNull(raw.customer_id),
		shipping_address_id: readPositiveIntOrNull(raw.shipping_address_id),
		create_new_customer: readBoolean(raw.create_new_customer, defaults.create_new_customer),
		new_customer_username: readString(raw.new_customer_username, defaults.new_customer_username),
		new_customer_password: '',
		new_customer_internal_note: readString(
			raw.new_customer_internal_note,
			defaults.new_customer_internal_note
		),
		new_customer_user_group:
			readString(raw.new_customer_user_group, defaults.new_customer_user_group) ||
			defaults.new_customer_user_group,
		new_customer_is_active: readBoolean(
			raw.new_customer_is_active,
			defaults.new_customer_is_active
		),
		sales_channel: readString(raw.sales_channel, defaults.sales_channel) || defaults.sales_channel,
		order_type,
		status,
		doc_template: readString(raw.doc_template, defaults.doc_template) || defaults.doc_template,
		billing_first_name: readString(raw.billing_first_name, defaults.billing_first_name),
		billing_last_name: readString(raw.billing_last_name, defaults.billing_last_name),
		billing_company: readString(raw.billing_company, defaults.billing_company),
		billing_street_address: readString(raw.billing_street_address, defaults.billing_street_address),
		billing_street_address_2: readString(
			raw.billing_street_address_2,
			defaults.billing_street_address_2
		),
		billing_country:
			readString(raw.billing_country, defaults.billing_country) || defaults.billing_country,
		billing_postal_code: readString(raw.billing_postal_code, defaults.billing_postal_code),
		billing_suburb_city: readString(raw.billing_suburb_city, defaults.billing_suburb_city),
		billing_state: readString(raw.billing_state, defaults.billing_state),
		billing_phone: readString(raw.billing_phone, defaults.billing_phone),
		billing_fax: readString(raw.billing_fax, defaults.billing_fax),
		billing_email: readString(raw.billing_email, defaults.billing_email),
		save_to_account: readBoolean(raw.save_to_account, defaults.save_to_account),
		purchase_order_number: readString(raw.purchase_order_number, defaults.purchase_order_number),
		date_required: readString(raw.date_required, defaults.date_required),
		shipping_first_name: readString(raw.shipping_first_name, defaults.shipping_first_name),
		shipping_last_name: readString(raw.shipping_last_name, defaults.shipping_last_name),
		shipping_company: readString(raw.shipping_company, defaults.shipping_company),
		shipping_street_address: readString(
			raw.shipping_street_address,
			defaults.shipping_street_address
		),
		shipping_street_address_2: readString(
			raw.shipping_street_address_2,
			defaults.shipping_street_address_2
		),
		shipping_country:
			readString(raw.shipping_country, defaults.shipping_country) || defaults.shipping_country,
		shipping_postal_code: readString(raw.shipping_postal_code, defaults.shipping_postal_code),
		shipping_suburb_city: readString(raw.shipping_suburb_city, defaults.shipping_suburb_city),
		shipping_state: readString(raw.shipping_state, defaults.shipping_state),
		shipping_phone: readString(raw.shipping_phone, defaults.shipping_phone),
		shipping_fax: readString(raw.shipping_fax, defaults.shipping_fax),
		save_to_address_book: readBoolean(raw.save_to_address_book, defaults.save_to_address_book),
		tax_reference: readString(raw.tax_reference, defaults.tax_reference),
		customer_instructions: readString(raw.customer_instructions, defaults.customer_instructions),
		internal_notes: readString(raw.internal_notes, defaults.internal_notes),
		tax_inclusive: readBoolean(raw.tax_inclusive, defaults.tax_inclusive),
		tax_rate: readString(raw.tax_rate, defaults.tax_rate),
		shipping_option,
		shipping_cost: readString(raw.shipping_cost, defaults.shipping_cost),
		surcharge_percent: readString(raw.surcharge_percent, defaults.surcharge_percent),
		amount_paid: readString(raw.amount_paid, defaults.amount_paid),
		lines
	};
}

function sanitizeShippingAddressOption(raw: unknown): CustomerShippingAddressOption | null {
	if (!isRecord(raw)) return null;
	const id = readPositiveIntOrNull(raw.id);
	if (id === null) return null;
	if (typeof raw.title !== 'string' || typeof raw.contact_name !== 'string') {
		return null;
	}

	return {
		id,
		title: raw.title,
		contact_name: raw.contact_name,
		street_address: readNullableString(raw.street_address, null),
		street_address_2: readNullableString(raw.street_address_2, null),
		suburb_city: readNullableString(raw.suburb_city, null),
		state: readNullableString(raw.state, null),
		postal_code: readNullableString(raw.postal_code, null),
		country: readString(raw.country, 'Australia') || 'Australia',
		phone: readNullableString(raw.phone, null),
		fax: readNullableString(raw.fax, null),
		status: readString(raw.status, 'active') || 'active'
	};
}

function sanitizeSelectedCustomer(
	raw: unknown,
	expectedCustomerId: number | null
): CustomerSearchOption | null {
	if (!isRecord(raw) || expectedCustomerId === null) return null;

	const id = readPositiveIntOrNull(raw.id);
	if (id === null || id !== expectedCustomerId) return null;

	if (
		typeof raw.username !== 'string' ||
		typeof raw.email !== 'string' ||
		typeof raw.user_group !== 'string'
	) {
		return null;
	}

	const rawAddresses = Array.isArray(raw.shipping_addresses) ? raw.shipping_addresses : [];
	const shipping_addresses = rawAddresses
		.map((addr) => sanitizeShippingAddressOption(addr))
		.filter((addr): addr is CustomerShippingAddressOption => addr !== null);

	const discountRaw = raw.default_discount_percentage;
	const default_discount_percentage =
		typeof discountRaw === 'number' && Number.isFinite(discountRaw) ? discountRaw : 0;

	return {
		id,
		username: raw.username,
		company: readNullableString(raw.company, null),
		first_name: readNullableString(raw.first_name, null),
		last_name: readNullableString(raw.last_name, null),
		email: raw.email,
		phone: readNullableString(raw.phone, null),
		fax: readNullableString(raw.fax, null),
		user_group: raw.user_group,
		billing_street_address: readNullableString(raw.billing_street_address, null),
		billing_street_address_2: readNullableString(raw.billing_street_address_2, null),
		billing_country: readString(raw.billing_country, 'Australia') || 'Australia',
		billing_postal_code: readNullableString(raw.billing_postal_code, null),
		billing_suburb_city: readNullableString(raw.billing_suburb_city, null),
		billing_state: readNullableString(raw.billing_state, null),
		default_shipping_address_id: readPositiveIntOrNull(raw.default_shipping_address_id),
		default_document_template: readString(raw.default_document_template, 'Default') || 'Default',
		default_invoice_terms: readString(raw.default_invoice_terms, ''),
		default_discount_percentage,
		shipping_addresses
	};
}

export function clearOrderDraft(storageKey: string): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.removeItem(storageKey);
	} catch {
		// Ignore storage quota or private-mode errors
	}
}

export function loadOrderDraft(
	storageKey: string,
	defaultShippingOption?: string
): SavedOrderDraft | null {
	if (typeof window === 'undefined') return null;

	let rawText: string | null = null;
	try {
		rawText = window.localStorage.getItem(storageKey);
	} catch {
		return null;
	}

	if (!rawText) return null;

	try {
		const parsed: unknown = JSON.parse(rawText);
		if (!isRecord(parsed) || parsed.version !== ORDER_DRAFT_STORAGE_VERSION) {
			clearOrderDraft(storageKey);
			return null;
		}

		const values = sanitizeOrderFormValues(parsed.values, defaultShippingOption);
		if (!values) {
			clearOrderDraft(storageKey);
			return null;
		}

		if (!hasOrderDraftContent(values, defaultShippingOption)) {
			clearOrderDraft(storageKey);
			return null;
		}

		const selectedCustomer = sanitizeSelectedCustomer(parsed.selectedCustomer, values.customer_id);
		const updatedAt =
			typeof parsed.updatedAt === 'string' && !Number.isNaN(Date.parse(parsed.updatedAt))
				? parsed.updatedAt
				: new Date().toISOString();

		return {
			version: ORDER_DRAFT_STORAGE_VERSION,
			updatedAt,
			values,
			selectedCustomer
		};
	} catch {
		clearOrderDraft(storageKey);
		return null;
	}
}

export function saveOrderDraft(
	storageKey: string,
	values: OrderFormValues,
	selectedCustomer: CustomerSearchOption | null,
	defaultShippingOption?: string
): SavedOrderDraft | null {
	if (typeof window === 'undefined') return null;

	const valuesToSave: OrderFormValues = {
		...values,
		new_customer_password: '',
		lines: values.lines.map((line) => ({ ...line }))
	};

	if (!hasOrderDraftContent(valuesToSave, defaultShippingOption)) {
		clearOrderDraft(storageKey);
		return null;
	}

	const customerToSave =
		selectedCustomer && selectedCustomer.id === valuesToSave.customer_id ? selectedCustomer : null;

	const draft: SavedOrderDraft = {
		version: ORDER_DRAFT_STORAGE_VERSION,
		updatedAt: new Date().toISOString(),
		values: valuesToSave,
		selectedCustomer: customerToSave
	};

	try {
		window.localStorage.setItem(storageKey, JSON.stringify(draft));
		return draft;
	} catch {
		return null;
	}
}
