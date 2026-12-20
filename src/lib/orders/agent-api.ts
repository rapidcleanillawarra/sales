import {
	applyCustomerToOrderFormValues,
	applyShippingAddressToOrderFormValues,
	createClientKey,
	createEmptyOrderLine,
	normalizeShippingOption,
	type CustomerSearchOption,
	type OrderFormValues,
	type OrderLineDiscountType,
	type OrderLineDraft,
	type OrderLineStatus,
	type OrderStatus,
	type OrderType,
	type ProductSearchOption,
	ORDER_LINE_STATUS_OPTIONS,
	ORDER_STATUS_OPTIONS,
	ORDER_TYPE_OPTIONS,
	USER_GROUP_OPTIONS
} from './constants.ts';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const AGENT_REQUESTOR_EMAIL_MAX_LENGTH = 250;
export const AGENT_REQUESTOR_NAME_MAX_LENGTH = 160;

export const AGENT_SUBMISSION_ACTIONS = [
	'start_review',
	'mark_quote_ready',
	'submit_for_review',
	'send_quote',
	'mark_quote_approved',
	'preview_maropost',
	'push_maropost',
	'convert_quote_to_new',
	'sync_from_maropost',
	'cancel',
	'reopen',
	'override_status',
	'add_note'
] as const;

export type AgentSubmissionAction = (typeof AGENT_SUBMISSION_ACTIONS)[number];

const AGENT_SUBMISSION_ACTION_SET = new Set<string>(AGENT_SUBMISSION_ACTIONS);

export function parseAgentSubmissionAction(raw: unknown): AgentSubmissionAction | null {
	if (typeof raw !== 'string') return null;
	const normalized = raw.trim();
	return AGENT_SUBMISSION_ACTION_SET.has(normalized)
		? (normalized as AgentSubmissionAction)
		: null;
}

export function extractApiKeyFromHeaders(headers: Headers): string | null {
	const authHeader = headers.get('authorization')?.trim() ?? '';
	if (authHeader) {
		const match = /^bearer\s+(.+)$/i.exec(authHeader);
		if (match?.[1]) {
			const token = match[1].trim();
			if (token.length > 0) return token;
		}
	}

	const headerKey = headers.get('x-api-key')?.trim() ?? '';
	return headerKey.length > 0 ? headerKey : null;
}

export function verifyApiKeyConstantTime(
	provided: string | null | undefined,
	expected: string | null | undefined
): boolean {
	if (typeof provided !== 'string' || typeof expected !== 'string') {
		return false;
	}
	const encoder = new TextEncoder();
	const a = encoder.encode(provided);
	const b = encoder.encode(expected);
	const maxLen = Math.max(a.length, b.length);
	let diff = a.length ^ b.length;
	for (let i = 0; i < maxLen; i++) {
		const byteA = i < a.length ? a[i] : 0;
		const byteB = i < b.length ? b[i] : 0;
		diff |= byteA ^ byteB;
	}
	return a.length > 0 && diff === 0;
}

function readTrimmedString(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

export type ParseAgentRequestorResult =
	| {
			ok: true;
			emailAddress: string;
			profileName: string;
	  }
	| {
			ok: false;
			error: string;
			fieldErrors: Record<string, string>;
	  };

export function parseAgentRequestorInput(
	body: Record<string, unknown> | null | undefined,
	headers: Headers
): ParseAgentRequestorResult {
	const nested =
		body &&
		typeof body.requestor === 'object' &&
		body.requestor !== null &&
		!Array.isArray(body.requestor)
			? (body.requestor as Record<string, unknown>)
			: null;

	const emailAddress =
		readTrimmedString(nested?.email_address) ||
		readTrimmedString(body?.email_address) ||
		headers.get('x-requestor-email')?.trim() ||
		'';

	const profileName =
		readTrimmedString(nested?.profile_name) ||
		readTrimmedString(body?.profile_name) ||
		headers.get('x-requestor-name')?.trim() ||
		'';

	const fieldErrors: Record<string, string> = {};

	if (!emailAddress) {
		fieldErrors.email_address =
			'email_address is required (in requestor.email_address, email_address, or X-Requestor-Email header).';
	} else if (emailAddress.length > AGENT_REQUESTOR_EMAIL_MAX_LENGTH) {
		fieldErrors.email_address = `email_address must be ${AGENT_REQUESTOR_EMAIL_MAX_LENGTH} characters or fewer.`;
	} else if (!EMAIL_PATTERN.test(emailAddress)) {
		fieldErrors.email_address = 'email_address must be a valid email address.';
	}

	if (!profileName) {
		fieldErrors.profile_name =
			'profile_name is required (in requestor.profile_name, profile_name, or X-Requestor-Name header).';
	} else if (profileName.length > AGENT_REQUESTOR_NAME_MAX_LENGTH) {
		fieldErrors.profile_name = `profile_name must be ${AGENT_REQUESTOR_NAME_MAX_LENGTH} characters or fewer.`;
	}

	if (Object.keys(fieldErrors).length > 0) {
		const firstError = Object.values(fieldErrors)[0] ?? 'Valid requestor details are required.';
		return {
			ok: false,
			error: firstError,
			fieldErrors
		};
	}

	return {
		ok: true,
		emailAddress: emailAddress.toLowerCase(),
		profileName
	};
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined;
}

function coerceString(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'string') return value;
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	if (typeof value === 'boolean') return value ? 'true' : 'false';
	return '';
}

function coerceBoolean(value: unknown, fallback: boolean): boolean {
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
	if (typeof value === 'number') {
		return value !== 0;
	}
	return fallback;
}

function coercePositiveIntOrNull(value: unknown): number | null {
	if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
		return value;
	}
	if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
		const parsed = Number.parseInt(value.trim(), 10);
		return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
	}
	return null;
}

const STRING_SCALAR_FIELDS = [
	'sales_channel',
	'doc_template',
	'billing_first_name',
	'billing_last_name',
	'billing_company',
	'billing_street_address',
	'billing_street_address_2',
	'billing_country',
	'billing_postal_code',
	'billing_suburb_city',
	'billing_state',
	'billing_phone',
	'billing_fax',
	'billing_email',
	'purchase_order_number',
	'date_required',
	'shipping_first_name',
	'shipping_last_name',
	'shipping_company',
	'shipping_street_address',
	'shipping_street_address_2',
	'shipping_country',
	'shipping_postal_code',
	'shipping_suburb_city',
	'shipping_state',
	'shipping_phone',
	'shipping_fax',
	'tax_reference',
	'customer_instructions',
	'internal_notes',
	'tax_rate',
	'shipping_option',
	'shipping_cost',
	'surcharge_percent',
	'amount_paid',
	'new_customer_username',
	'new_customer_password',
	'new_customer_internal_note',
	'new_customer_user_group'
] as const;

const BOOLEAN_SCALAR_FIELDS = [
	'create_new_customer',
	'new_customer_is_active',
	'save_to_account',
	'save_to_address_book',
	'tax_inclusive'
] as const;

function normalizeAgentOrderLine(
	rawItem: unknown,
	index: number,
	catalogProductsBySku: Map<string, ProductSearchOption>
): OrderLineDraft {
	const fallback = createEmptyOrderLine(createClientKey(`line-${index + 1}`));
	if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
		return fallback;
	}

	const item = rawItem as Record<string, unknown>;
	const sku = readTrimmedString(item.sku);
	const matched = sku ? catalogProductsBySku.get(sku.toLowerCase()) : undefined;

	const rawStatus = readTrimmedString(item.status);
	const status: OrderLineStatus = ORDER_LINE_STATUS_OPTIONS.includes(rawStatus as OrderLineStatus)
		? (rawStatus as OrderLineStatus)
		: fallback.status;

	const explicitDiscountType = readTrimmedString(item.discount_type);
	const hasExplicitDiscountAmount = hasOwn(item, 'discount_amount');
	const hasExplicitDiscountPercent = hasOwn(item, 'discount_percent');
	const discount_type: OrderLineDiscountType =
		explicitDiscountType === 'amount'
			? 'amount'
			: explicitDiscountType === 'percent'
				? 'percent'
				: hasExplicitDiscountAmount && !hasExplicitDiscountPercent
					? 'amount'
					: 'percent';

	const fromCatalog = matched ? true : coerceBoolean(item.from_catalog, false);

	return {
		clientKey: readTrimmedString(item.clientKey) || fallback.clientKey,
		id: coercePositiveIntOrNull(item.id),
		status,
		qty: hasOwn(item, 'qty') ? coerceString(item.qty) : fallback.qty,
		bko: hasOwn(item, 'bko') ? coerceString(item.bko) : fallback.bko,
		sku: matched ? matched.sku : sku,
		name: hasOwn(item, 'name')
			? coerceString(item.name)
			: matched
				? matched.model || matched.sku
				: '',
		warehouse: readTrimmedString(item.warehouse) || fallback.warehouse,
		buy_price: hasOwn(item, 'buy_price')
			? coerceString(item.buy_price)
			: matched
				? String(matched.default_purchase_price ?? 0)
				: fallback.buy_price,
		unit_price: hasOwn(item, 'unit_price')
			? coerceString(item.unit_price)
			: matched
				? String(matched.default_price ?? 0)
				: fallback.unit_price,
		discount_type,
		discount_percent: hasExplicitDiscountPercent
			? coerceString(item.discount_percent)
			: fallback.discount_percent,
		discount_amount: hasExplicitDiscountAmount
			? coerceString(item.discount_amount)
			: fallback.discount_amount,
		coupon_discount: hasOwn(item, 'coupon_discount')
			? coerceString(item.coupon_discount)
			: fallback.coupon_discount,
		tax_free: hasOwn(item, 'tax_free')
			? coerceBoolean(item.tax_free, false)
			: matched
				? Boolean(matched.tax_free)
				: fallback.tax_free,
		line_note: hasOwn(item, 'line_note') ? coerceString(item.line_note) : fallback.line_note,
		image_url: hasOwn(item, 'image_url')
			? readTrimmedString(item.image_url) || null
			: matched
				? matched.image_url ?? null
				: null,
		from_catalog: fromCatalog,
		ignore_backorder: coerceBoolean(item.ignore_backorder, false)
	};
}

export function buildOrderFormDataFromAgentPayload(params: {
	body: Record<string, unknown>;
	baseValues: OrderFormValues;
	matchedCustomer?: CustomerSearchOption | null;
	catalogProductsBySku: Map<string, ProductSearchOption>;
	defaultShippingOption: string;
	defaultShippingCost?: string;
}): FormData {
	const {
		body,
		matchedCustomer = null,
		catalogProductsBySku,
		defaultShippingOption,
		defaultShippingCost
	} = params;

	let working: OrderFormValues = {
		...params.baseValues,
		lines: params.baseValues.lines.map((line) => ({ ...line }))
	};

	if (matchedCustomer) {
		working = applyCustomerToOrderFormValues(working, matchedCustomer);

		const requestedAddressId = coercePositiveIntOrNull(body.shipping_address_id);
		if (requestedAddressId !== null) {
			const matchedAddr = matchedCustomer.shipping_addresses.find(
				(addr) => addr.id === requestedAddressId
			);
			if (matchedAddr) {
				working = applyShippingAddressToOrderFormValues(
					working,
					matchedAddr,
					matchedCustomer.company ?? ''
				);
			}
		}
	} else if (hasOwn(body, 'customer_id')) {
		working.customer_id = coercePositiveIntOrNull(body.customer_id);
	}

	if (!working.shipping_option && defaultShippingOption) {
		working.shipping_option = defaultShippingOption;
	}
	if (!hasOwn(body, 'shipping_cost') && defaultShippingCost !== undefined && !working.shipping_cost) {
		working.shipping_cost = defaultShippingCost;
	}

	if (hasOwn(body, 'order_type')) {
		const rawType = readTrimmedString(body.order_type);
		if (ORDER_TYPE_OPTIONS.includes(rawType as OrderType)) {
			working.order_type = rawType as OrderType;
		}
	}

	if (hasOwn(body, 'shipping_address_id') && !matchedCustomer) {
		working.shipping_address_id = coercePositiveIntOrNull(body.shipping_address_id);
	}

	for (const key of STRING_SCALAR_FIELDS) {
		if (hasOwn(body, key)) {
			working[key] = coerceString(body[key]);
		}
	}

	for (const key of BOOLEAN_SCALAR_FIELDS) {
		if (hasOwn(body, key)) {
			working[key] = coerceBoolean(body[key], working[key]);
		}
	}

	if (Array.isArray(body.lines)) {
		working.lines = body.lines.map((line, idx) =>
			normalizeAgentOrderLine(line, idx, catalogProductsBySku)
		);
	}

	const fd = new FormData();
	fd.set('customer_id', working.customer_id ? String(working.customer_id) : '');
	fd.set(
		'shipping_address_id',
		working.shipping_address_id ? String(working.shipping_address_id) : ''
	);
	fd.set('create_new_customer', working.create_new_customer ? 'true' : 'false');
	fd.set('new_customer_username', working.new_customer_username);
	fd.set('new_customer_password', working.new_customer_password);
	fd.set('new_customer_internal_note', working.new_customer_internal_note);
	fd.set('new_customer_user_group', working.new_customer_user_group);
	fd.set('new_customer_is_active', working.new_customer_is_active ? 'true' : 'false');
	fd.set('sales_channel', working.sales_channel);
	fd.set('order_type', working.order_type);
	fd.set('status', working.status);
	fd.set('doc_template', working.doc_template);
	fd.set('billing_first_name', working.billing_first_name);
	fd.set('billing_last_name', working.billing_last_name);
	fd.set('billing_company', working.billing_company);
	fd.set('billing_street_address', working.billing_street_address);
	fd.set('billing_street_address_2', working.billing_street_address_2);
	fd.set('billing_country', working.billing_country);
	fd.set('billing_postal_code', working.billing_postal_code);
	fd.set('billing_suburb_city', working.billing_suburb_city);
	fd.set('billing_state', working.billing_state);
	fd.set('billing_phone', working.billing_phone);
	fd.set('billing_fax', working.billing_fax);
	fd.set('billing_email', working.billing_email);
	fd.set('save_to_account', working.save_to_account ? 'true' : 'false');
	fd.set('purchase_order_number', working.purchase_order_number);
	fd.set('date_required', working.date_required);
	fd.set('shipping_first_name', working.shipping_first_name);
	fd.set('shipping_last_name', working.shipping_last_name);
	fd.set('shipping_company', working.shipping_company);
	fd.set('shipping_street_address', working.shipping_street_address);
	fd.set('shipping_street_address_2', working.shipping_street_address_2);
	fd.set('shipping_country', working.shipping_country);
	fd.set('shipping_postal_code', working.shipping_postal_code);
	fd.set('shipping_suburb_city', working.shipping_suburb_city);
	fd.set('shipping_state', working.shipping_state);
	fd.set('shipping_phone', working.shipping_phone);
	fd.set('shipping_fax', working.shipping_fax);
	fd.set('save_to_address_book', working.save_to_address_book ? 'true' : 'false');
	fd.set('tax_reference', working.tax_reference);
	fd.set('customer_instructions', working.customer_instructions);
	fd.set('internal_notes', working.internal_notes);
	fd.set('tax_inclusive', working.tax_inclusive ? 'true' : 'false');
	fd.set('tax_rate', working.tax_rate);
	fd.set('shipping_option', working.shipping_option);
	fd.set('shipping_cost', working.shipping_cost);
	fd.set('surcharge_percent', working.surcharge_percent);
	fd.set('amount_paid', working.amount_paid);
	fd.set('orderLinesJson', JSON.stringify(working.lines));

	return fd;
}

export interface DbOrderLikeForForm {
	customer_id: number | null;
	shipping_address_id: number | null;
	sales_channel: string;
	order_type: string;
	status: string;
	doc_template: string;
	billing_first_name: string | null;
	billing_last_name: string | null;
	billing_company: string | null;
	billing_street_address: string | null;
	billing_street_address_2: string | null;
	billing_country: string;
	billing_postal_code: string | null;
	billing_suburb_city: string | null;
	billing_state: string | null;
	billing_phone: string | null;
	billing_fax: string | null;
	billing_email: string | null;
	purchase_order_number: string | null;
	date_required: string | null;
	shipping_first_name: string | null;
	shipping_last_name: string | null;
	shipping_company: string | null;
	shipping_street_address: string | null;
	shipping_street_address_2: string | null;
	shipping_country: string;
	shipping_postal_code: string | null;
	shipping_suburb_city: string | null;
	shipping_state: string | null;
	shipping_phone: string | null;
	shipping_fax: string | null;
	tax_reference: string | null;
	customer_instructions: string | null;
	internal_notes: string | null;
	tax_inclusive: boolean;
	tax_rate: number;
	shipping_option: string;
	shipping_cost: number;
	surcharge_percent: number;
	amount_paid: number;
}

export interface DbOrderLineLikeForForm {
	id: number;
	status: string;
	qty: number;
	bko: number;
	sku: string;
	name: string;
	warehouse: string;
	buy_price: number;
	unit_price: number;
	discount_type: string;
	discount_percent: number;
	discount_amount: number;
	coupon_discount: number;
	tax_free: boolean;
	line_note: string | null;
	image_url: string | null;
	ignore_backorder: boolean;
}

export function dbOrderAndLinesToFormValues(
	order: DbOrderLikeForForm,
	lines: readonly DbOrderLineLikeForForm[],
	activeCatalogSkus?: Set<string>
): OrderFormValues {
	const orderType: OrderType = ORDER_TYPE_OPTIONS.includes(order.order_type as OrderType)
		? (order.order_type as OrderType)
		: 'Sales Order';
	const orderStatus: OrderStatus = ORDER_STATUS_OPTIONS.includes(order.status as OrderStatus)
		? (order.status as OrderStatus)
		: 'For Review';

	return {
		customer_id: order.customer_id,
		shipping_address_id: order.shipping_address_id,
		create_new_customer: false,
		new_customer_username: '',
		new_customer_password: '',
		new_customer_internal_note: '',
		new_customer_user_group: USER_GROUP_OPTIONS[0],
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
		tax_inclusive: Boolean(order.tax_inclusive),
		tax_rate: Number(order.tax_rate ?? 10).toFixed(3),
		shipping_option: normalizeShippingOption(order.shipping_option),
		shipping_cost: Number(order.shipping_cost ?? 0).toFixed(2),
		surcharge_percent: Number(order.surcharge_percent ?? 0).toFixed(2),
		amount_paid: Number(order.amount_paid ?? 0).toFixed(2),
		lines: lines.map((line) => ({
			clientKey: `line-${line.id}`,
			id: line.id,
			status: ORDER_LINE_STATUS_OPTIONS.includes(line.status as OrderLineStatus)
				? (line.status as OrderLineStatus)
				: 'New',
			qty: String(Number(line.qty ?? 0)),
			bko: Number(line.bko ?? 0) > 0 ? String(Number(line.bko)) : '',
			sku: line.sku,
			name: line.name,
			warehouse: line.warehouse,
			buy_price: Number(line.buy_price ?? 0) > 0 ? String(Number(line.buy_price)) : '',
			unit_price: Number(line.unit_price ?? 0).toFixed(2),
			discount_type: line.discount_type === 'amount' ? 'amount' : 'percent',
			discount_percent: Number(line.discount_percent ?? 0).toFixed(2),
			discount_amount: Number(line.discount_amount ?? 0).toFixed(2),
			coupon_discount: Number(line.coupon_discount ?? 0).toFixed(2),
			tax_free: Boolean(line.tax_free),
			line_note: line.line_note ?? '',
			image_url: line.image_url ?? null,
			from_catalog: activeCatalogSkus
				? activeCatalogSkus.has(line.sku.trim().toLowerCase())
				: Boolean(line.sku.trim()),
			ignore_backorder: Boolean(line.ignore_backorder)
		}))
	};
}
