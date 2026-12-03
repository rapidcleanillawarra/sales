import {
	CUSTOMER_FIELD_LIMITS,
	DOCUMENT_TEMPLATE_OPTIONS,
	USER_GROUP_OPTIONS
} from '#lib/customers/constants.ts';
import { calculateLineMetrics, roundTo } from './calculations.ts';
import {
	DEFAULT_TAX_RATE,
	ORDER_FIELD_LIMITS,
	ORDER_LINE_STATUS_OPTIONS,
	ORDER_STATUS_OPTIONS,
	ORDER_TYPE_OPTIONS,
	SALES_CHANNEL_OPTIONS,
	SHIPPING_OPTION_OPTIONS,
	WAREHOUSE_OPTIONS,
	createEmptyOrderLine,
	type OrderFormValues,
	type OrderLineDiscountType,
	type OrderLineDraft,
	type OrderLineStatus,
	type OrderStatus,
	type OrderType
} from './constants.ts';

export interface ValidatedOrderLine {
	id: number | null;
	clientKey: string;
	sort_order: number;
	status: OrderLineStatus;
	qty: number;
	bko: number;
	sku: string;
	name: string;
	warehouse: string;
	buy_price: number;
	unit_price: number;
	discount_type: OrderLineDiscountType;
	discount_percent: number;
	discount_amount: number;
	coupon_discount: number;
	line_total: number;
	tax_free: boolean;
	line_note: string | null;
	image_url: string | null;
}

export interface ValidatedOrderPayload {
	customer_id: number | null;
	shipping_address_id: number | null;
	create_new_customer: boolean;
	new_customer_username: string;
	new_customer_password: string;
	new_customer_internal_note: string | null;
	new_customer_user_group: string;
	new_customer_is_active: boolean;
	sales_channel: string;
	order_type: OrderType;
	status: OrderStatus;
	doc_template: string;
	billing_first_name: string;
	billing_last_name: string;
	billing_company: string | null;
	billing_street_address: string | null;
	billing_street_address_2: string | null;
	billing_country: string;
	billing_postal_code: string | null;
	billing_suburb_city: string | null;
	billing_state: string | null;
	billing_phone: string;
	billing_fax: string | null;
	billing_email: string;
	save_to_account: boolean;
	purchase_order_number: string | null;
	date_required: string | null;
	shipping_first_name: string;
	shipping_last_name: string;
	shipping_company: string | null;
	shipping_street_address: string | null;
	shipping_street_address_2: string | null;
	shipping_country: string;
	shipping_postal_code: string | null;
	shipping_suburb_city: string | null;
	shipping_state: string | null;
	shipping_phone: string;
	shipping_fax: string | null;
	save_to_address_book: boolean;
	tax_reference: string | null;
	customer_instructions: string | null;
	internal_notes: string | null;
	tax_inclusive: boolean;
	tax_rate: number;
	shipping_weight: number;
	shipping_option: string;
	shipping_discount_amount: number;
	shipping_discount_percent: number;
	shipping_cost: number;
	tax_free_shipping: boolean;
	signature_required: boolean;
	surcharge_percent: number;
	lines: ValidatedOrderLine[];
}

export type OrderValidationResult =
	| {
			ok: true;
			data: ValidatedOrderPayload;
			values: OrderFormValues;
	  }
	| {
			ok: false;
			error: string;
			fieldErrors: Record<string, string>;
			values: OrderFormValues;
	  };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function readString(formData: FormData, key: string): string {
	const raw = formData.get(key);
	return typeof raw === 'string' ? raw.trim() : '';
}

function readRawString(formData: FormData, key: string): string {
	const raw = formData.get(key);
	return typeof raw === 'string' ? raw : '';
}

function readCheckbox(formData: FormData, key: string): boolean {
	const raw = formData.get(key);
	return raw === 'on' || raw === 'true' || raw === '1';
}

function nullIfEmpty(value: string): string | null {
	return value.length > 0 ? value : null;
}

function parseOptionalPositiveInt(raw: string): number | null {
	if (!raw || !/^\d+$/.test(raw)) return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function checkMaxLength(
	fieldErrors: Record<string, string>,
	field: string,
	value: string,
	max: number,
	label: string
): void {
	if (value.length > max) {
		fieldErrors[field] = `${label} must be ${max} characters or fewer.`;
	}
}

function parseFiniteNonNegative(
	raw: string,
	fallback: number
): { valid: boolean; value: number } {
	if (!raw.trim()) return { valid: true, value: fallback };
	const parsed = Number(raw.trim());
	if (!Number.isFinite(parsed) || parsed < 0) {
		return { valid: false, value: fallback };
	}
	return { valid: true, value: parsed };
}

function isValidIsoDate(value: string): boolean {
	if (!ISO_DATE_PATTERN.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseAndValidateOrderForm(formData: FormData): OrderValidationResult {
	const fieldErrors: Record<string, string> = {};

	const customer_id = parseOptionalPositiveInt(readString(formData, 'customer_id'));
	const shipping_address_id = parseOptionalPositiveInt(readString(formData, 'shipping_address_id'));

	const create_new_customer = readCheckbox(formData, 'create_new_customer');
	const new_customer_username = readString(formData, 'new_customer_username');
	const new_customer_password = readRawString(formData, 'new_customer_password');
	const new_customer_internal_note = readRawString(formData, 'new_customer_internal_note').trim();
	const new_customer_user_group =
		readString(formData, 'new_customer_user_group') || USER_GROUP_OPTIONS[0];
	const new_customer_is_active = create_new_customer
		? readCheckbox(formData, 'new_customer_is_active')
		: true;

	const sales_channel = readString(formData, 'sales_channel') || SALES_CHANNEL_OPTIONS[0];
	const rawOrderType = readString(formData, 'order_type') || 'Sales Order';
	const order_type: OrderType = ORDER_TYPE_OPTIONS.includes(rawOrderType as OrderType)
		? (rawOrderType as OrderType)
		: 'Sales Order';

	const rawStatus = readString(formData, 'status') || 'New';
	const status: OrderStatus = ORDER_STATUS_OPTIONS.includes(rawStatus as OrderStatus)
		? (rawStatus as OrderStatus)
		: 'New';

	const doc_template = readString(formData, 'doc_template') || DOCUMENT_TEMPLATE_OPTIONS[0];

	const billing_first_name = readString(formData, 'billing_first_name');
	const billing_last_name = readString(formData, 'billing_last_name');
	const billing_company = readString(formData, 'billing_company');
	const billing_street_address = readString(formData, 'billing_street_address');
	const billing_street_address_2 = readString(formData, 'billing_street_address_2');
	const billing_country = readString(formData, 'billing_country') || 'Australia';
	const billing_postal_code = readString(formData, 'billing_postal_code');
	const billing_suburb_city = readString(formData, 'billing_suburb_city');
	const billing_state = readString(formData, 'billing_state');
	const billing_phone = readString(formData, 'billing_phone');
	const billing_fax = readString(formData, 'billing_fax');
	const billing_email = readString(formData, 'billing_email');
	const save_to_account = readCheckbox(formData, 'save_to_account');

	const purchase_order_number = readString(formData, 'purchase_order_number');
	const date_required = readString(formData, 'date_required');
	const shipping_first_name = readString(formData, 'shipping_first_name');
	const shipping_last_name = readString(formData, 'shipping_last_name');
	const shipping_company = readString(formData, 'shipping_company');
	const shipping_street_address = readString(formData, 'shipping_street_address');
	const shipping_street_address_2 = readString(formData, 'shipping_street_address_2');
	const shipping_country = readString(formData, 'shipping_country') || 'Australia';
	const shipping_postal_code = readString(formData, 'shipping_postal_code');
	const shipping_suburb_city = readString(formData, 'shipping_suburb_city');
	const shipping_state = readString(formData, 'shipping_state');
	const shipping_phone = readString(formData, 'shipping_phone');
	const shipping_fax = readString(formData, 'shipping_fax');
	const save_to_address_book = readCheckbox(formData, 'save_to_address_book');
	const tax_reference = readString(formData, 'tax_reference');

	const customer_instructions = readRawString(formData, 'customer_instructions').trim();
	const internal_notes = readRawString(formData, 'internal_notes').trim();

	const tax_inclusive = readCheckbox(formData, 'tax_inclusive');
	const taxRateRaw = readString(formData, 'tax_rate') || DEFAULT_TAX_RATE.toFixed(3);
	const shippingWeightRaw = readString(formData, 'shipping_weight') || '0.0000';
	const shipping_option = readString(formData, 'shipping_option') || SHIPPING_OPTION_OPTIONS[0];
	const shippingDiscountAmountRaw = readString(formData, 'shipping_discount_amount') || '0.00';
	const shippingDiscountPercentRaw = readString(formData, 'shipping_discount_percent') || '0';
	const shippingCostRaw = readString(formData, 'shipping_cost') || '0';
	const tax_free_shipping = readCheckbox(formData, 'tax_free_shipping');
	const signature_required = readCheckbox(formData, 'signature_required');
	const surchargePercentRaw = readString(formData, 'surcharge_percent') || '0.00';
	const amountPaidRaw = readString(formData, 'amount_paid') || '0.00';

	const orderLinesRaw = readRawString(formData, 'orderLinesJson');
	let parsedDraftLines: OrderLineDraft[] = [];

	if (orderLinesRaw.trim().length > 0) {
		try {
			const parsed = JSON.parse(orderLinesRaw);
			if (!Array.isArray(parsed)) {
				fieldErrors.lines = 'Order lines payload must be a list.';
			} else {
				parsedDraftLines = parsed.map((item, index) => {
					const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
					const rawId = obj.id;
					const parsedId =
						typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0 ? rawId : null;
					const rawStatus = typeof obj.status === 'string' ? obj.status.trim() : 'New';
					const lineStatus: OrderLineStatus = ORDER_LINE_STATUS_OPTIONS.includes(
						rawStatus as OrderLineStatus
					)
						? (rawStatus as OrderLineStatus)
						: 'New';

					const rawBuyPrice = obj.buy_price;
					const parsedBuyPrice =
						typeof rawBuyPrice === 'number' && Number.isFinite(rawBuyPrice) && rawBuyPrice >= 0
							? rawBuyPrice
							: null;

					return {
						clientKey:
							typeof obj.clientKey === 'string' && obj.clientKey.trim().length > 0
								? obj.clientKey.trim()
								: `line-${index + 1}`,
						id: parsedId,
						status: lineStatus,
						qty: obj.qty === undefined || obj.qty === null ? '' : String(obj.qty).trim(),
						bko: obj.bko === undefined || obj.bko === null ? '' : String(obj.bko).trim(),
						sku: typeof obj.sku === 'string' ? obj.sku.trim() : '',
						name: typeof obj.name === 'string' ? obj.name.trim() : '',
						warehouse:
							typeof obj.warehouse === 'string' && obj.warehouse.trim().length > 0
								? obj.warehouse.trim()
								: WAREHOUSE_OPTIONS[0],
						buy_price: parsedBuyPrice,
						unit_price:
							obj.unit_price === undefined || obj.unit_price === null
								? '0'
								: String(obj.unit_price).trim() || '0',
						discount_type: obj.discount_type === 'amount' ? 'amount' : 'percent',
						discount_percent:
							obj.discount_percent === undefined || obj.discount_percent === null
								? '0'
								: String(obj.discount_percent).trim() || '0',
						discount_amount:
							obj.discount_amount === undefined || obj.discount_amount === null
								? '0.00'
								: String(obj.discount_amount).trim() || '0.00',
						coupon_discount:
							obj.coupon_discount === undefined || obj.coupon_discount === null
								? '0.00'
								: String(obj.coupon_discount).trim() || '0.00',
						tax_free: Boolean(obj.tax_free),
						line_note: typeof obj.line_note === 'string' ? obj.line_note.trim() : '',
						image_url:
							typeof obj.image_url === 'string' && obj.image_url.trim().length > 0
								? obj.image_url.trim().slice(0, 500)
								: null,
						from_catalog: Boolean(obj.from_catalog)
					};
				});
			}
		} catch {
			fieldErrors.lines = 'Invalid order lines data submitted.';
		}
	}

	const values: OrderFormValues = {
		customer_id,
		shipping_address_id,
		create_new_customer,
		new_customer_username,
		new_customer_password: '',
		new_customer_internal_note,
		new_customer_user_group,
		new_customer_is_active,
		sales_channel,
		order_type,
		status,
		doc_template,
		billing_first_name,
		billing_last_name,
		billing_company,
		billing_street_address,
		billing_street_address_2,
		billing_country,
		billing_postal_code,
		billing_suburb_city,
		billing_state,
		billing_phone,
		billing_fax,
		billing_email,
		save_to_account,
		purchase_order_number,
		date_required,
		shipping_first_name,
		shipping_last_name,
		shipping_company,
		shipping_street_address,
		shipping_street_address_2,
		shipping_country,
		shipping_postal_code,
		shipping_suburb_city,
		shipping_state,
		shipping_phone,
		shipping_fax,
		save_to_address_book,
		tax_reference,
		customer_instructions,
		internal_notes,
		tax_inclusive,
		tax_rate: taxRateRaw,
		shipping_weight: shippingWeightRaw,
		shipping_option,
		shipping_discount_amount: shippingDiscountAmountRaw,
		shipping_discount_percent: shippingDiscountPercentRaw,
		shipping_cost: shippingCostRaw,
		tax_free_shipping,
		signature_required,
		surcharge_percent: surchargePercentRaw,
		amount_paid: amountPaidRaw,
		lines: parsedDraftLines.length > 0 ? parsedDraftLines : [createEmptyOrderLine('line-1')]
	};

	if (create_new_customer) {
		if (!new_customer_username) {
			fieldErrors.new_customer_username = 'Username is required.';
		} else if (/\s/.test(new_customer_username)) {
			fieldErrors.new_customer_username = 'Username cannot contain spaces.';
		} else {
			checkMaxLength(
				fieldErrors,
				'new_customer_username',
				new_customer_username,
				CUSTOMER_FIELD_LIMITS.username,
				'Username'
			);
		}

		if (!new_customer_password) {
			fieldErrors.new_customer_password = 'Password is required.';
		} else if (new_customer_password.length > CUSTOMER_FIELD_LIMITS.password) {
			fieldErrors.new_customer_password = `Password must be ${CUSTOMER_FIELD_LIMITS.password} characters or fewer.`;
		}

		checkMaxLength(
			fieldErrors,
			'new_customer_internal_note',
			new_customer_internal_note,
			ORDER_FIELD_LIMITS.internal_notes,
			'Customer Internal Notes'
		);
	}

	if (!billing_first_name) {
		fieldErrors.billing_first_name = 'Billing First Name is required.';
	} else {
		checkMaxLength(
			fieldErrors,
			'billing_first_name',
			billing_first_name,
			ORDER_FIELD_LIMITS.first_name,
			'Billing First Name'
		);
	}

	if (!billing_last_name) {
		fieldErrors.billing_last_name = 'Billing Last Name is required.';
	} else {
		checkMaxLength(
			fieldErrors,
			'billing_last_name',
			billing_last_name,
			ORDER_FIELD_LIMITS.last_name,
			'Billing Last Name'
		);
	}

	if (!billing_phone) {
		fieldErrors.billing_phone = 'Billing Phone is required.';
	} else {
		checkMaxLength(
			fieldErrors,
			'billing_phone',
			billing_phone,
			ORDER_FIELD_LIMITS.phone,
			'Billing Phone'
		);
	}

	if (!billing_email) {
		fieldErrors.billing_email = 'Billing Email Address is required.';
	} else if (!EMAIL_PATTERN.test(billing_email)) {
		fieldErrors.billing_email = 'Enter a valid Billing Email Address.';
	} else {
		checkMaxLength(
			fieldErrors,
			'billing_email',
			billing_email,
			ORDER_FIELD_LIMITS.email,
			'Billing Email'
		);
	}

	if (!shipping_first_name) {
		fieldErrors.shipping_first_name = 'Shipping First Name is required.';
	} else {
		checkMaxLength(
			fieldErrors,
			'shipping_first_name',
			shipping_first_name,
			ORDER_FIELD_LIMITS.first_name,
			'Shipping First Name'
		);
	}

	if (!shipping_last_name) {
		fieldErrors.shipping_last_name = 'Shipping Last Name is required.';
	} else {
		checkMaxLength(
			fieldErrors,
			'shipping_last_name',
			shipping_last_name,
			ORDER_FIELD_LIMITS.last_name,
			'Shipping Last Name'
		);
	}

	if (!shipping_phone) {
		fieldErrors.shipping_phone = 'Shipping Phone is required.';
	} else {
		checkMaxLength(
			fieldErrors,
			'shipping_phone',
			shipping_phone,
			ORDER_FIELD_LIMITS.phone,
			'Shipping Phone'
		);
	}

	if (date_required && !isValidIsoDate(date_required)) {
		fieldErrors.date_required = 'Date Required must be a valid YYYY-MM-DD date.';
	}

	checkMaxLength(
		fieldErrors,
		'billing_company',
		billing_company,
		ORDER_FIELD_LIMITS.company,
		'Billing Company'
	);
	checkMaxLength(
		fieldErrors,
		'billing_street_address',
		billing_street_address,
		ORDER_FIELD_LIMITS.street_address,
		'Billing Street Address'
	);
	checkMaxLength(
		fieldErrors,
		'billing_street_address_2',
		billing_street_address_2,
		ORDER_FIELD_LIMITS.street_address_2,
		'Billing Street Address 2'
	);
	checkMaxLength(
		fieldErrors,
		'billing_postal_code',
		billing_postal_code,
		ORDER_FIELD_LIMITS.postal_code,
		'Billing Post Code'
	);
	checkMaxLength(
		fieldErrors,
		'billing_suburb_city',
		billing_suburb_city,
		ORDER_FIELD_LIMITS.suburb_city,
		'Billing City'
	);
	checkMaxLength(
		fieldErrors,
		'billing_state',
		billing_state,
		ORDER_FIELD_LIMITS.state,
		'Billing State'
	);
	checkMaxLength(fieldErrors, 'billing_fax', billing_fax, ORDER_FIELD_LIMITS.fax, 'Billing Fax');

	checkMaxLength(
		fieldErrors,
		'purchase_order_number',
		purchase_order_number,
		ORDER_FIELD_LIMITS.purchase_order_number,
		'Purchase Order #'
	);
	checkMaxLength(
		fieldErrors,
		'shipping_company',
		shipping_company,
		ORDER_FIELD_LIMITS.company,
		'Shipping Company'
	);
	checkMaxLength(
		fieldErrors,
		'shipping_street_address',
		shipping_street_address,
		ORDER_FIELD_LIMITS.street_address,
		'Shipping Street Address'
	);
	checkMaxLength(
		fieldErrors,
		'shipping_street_address_2',
		shipping_street_address_2,
		ORDER_FIELD_LIMITS.street_address_2,
		'Shipping Street Address 2'
	);
	checkMaxLength(
		fieldErrors,
		'shipping_postal_code',
		shipping_postal_code,
		ORDER_FIELD_LIMITS.postal_code,
		'Shipping Post Code'
	);
	checkMaxLength(
		fieldErrors,
		'shipping_suburb_city',
		shipping_suburb_city,
		ORDER_FIELD_LIMITS.suburb_city,
		'Shipping City'
	);
	checkMaxLength(
		fieldErrors,
		'shipping_state',
		shipping_state,
		ORDER_FIELD_LIMITS.state,
		'Shipping State'
	);
	checkMaxLength(
		fieldErrors,
		'shipping_fax',
		shipping_fax,
		ORDER_FIELD_LIMITS.fax,
		'Shipping Fax'
	);
	checkMaxLength(
		fieldErrors,
		'tax_reference',
		tax_reference,
		ORDER_FIELD_LIMITS.tax_reference,
		'Tax Reference'
	);
	checkMaxLength(
		fieldErrors,
		'customer_instructions',
		customer_instructions,
		ORDER_FIELD_LIMITS.customer_instructions,
		'Customer Instructions'
	);
	checkMaxLength(
		fieldErrors,
		'internal_notes',
		internal_notes,
		ORDER_FIELD_LIMITS.internal_notes,
		'System Internal Notes'
	);

	const taxRateParsed = parseFiniteNonNegative(taxRateRaw, DEFAULT_TAX_RATE);
	if (!taxRateParsed.valid || taxRateParsed.value > 100) {
		fieldErrors.tax_rate = 'Tax Rate must be between 0 and 100.';
	}

	const shippingWeightParsed = parseFiniteNonNegative(shippingWeightRaw, 0);
	if (!shippingWeightParsed.valid) {
		fieldErrors.shipping_weight = 'Shipping Weight must be 0 or greater.';
	}

	const shippingCostParsed = parseFiniteNonNegative(shippingCostRaw, 0);
	if (!shippingCostParsed.valid) {
		fieldErrors.shipping_cost = 'Shipping Cost must be 0 or greater.';
	}

	const shippingDiscountAmountParsed = parseFiniteNonNegative(shippingDiscountAmountRaw, 0);
	if (!shippingDiscountAmountParsed.valid) {
		fieldErrors.shipping_discount_amount = 'Shipping Discount must be 0 or greater.';
	}

	const shippingDiscountPercentParsed = parseFiniteNonNegative(shippingDiscountPercentRaw, 0);
	if (!shippingDiscountPercentParsed.valid || shippingDiscountPercentParsed.value > 100) {
		fieldErrors.shipping_discount_percent = 'Shipping Discount % must be between 0 and 100.';
	}

	const surchargePercentParsed = parseFiniteNonNegative(surchargePercentRaw, 0);
	if (!surchargePercentParsed.valid || surchargePercentParsed.value > 100) {
		fieldErrors.surcharge_percent = 'Surcharge % must be between 0 and 100.';
	}

	const validatedLines: ValidatedOrderLine[] = [];

	for (let i = 0; i < parsedDraftLines.length; i++) {
		const draft = parsedDraftLines[i];
		const qtyNum = draft.qty === '' ? 0 : Number(draft.qty);
		const bkoNum = draft.bko === '' ? 0 : Number(draft.bko);
		const priceNum = draft.unit_price === '' ? 0 : Number(draft.unit_price);
		const discPctNum = draft.discount_percent === '' ? 0 : Number(draft.discount_percent);
		const discAmtNum = draft.discount_amount === '' ? 0 : Number(draft.discount_amount);
		const couponNum = draft.coupon_discount === '' ? 0 : Number(draft.coupon_discount);

		const isCompletelyBlank =
			!draft.sku &&
			!draft.name &&
			(draft.bko === '' || bkoNum === 0) &&
			(draft.unit_price === '' || priceNum === 0);

		if (isCompletelyBlank) {
			continue;
		}

		if (!Number.isInteger(qtyNum) || qtyNum < 0) {
			fieldErrors.lines = `Order line #${i + 1}: Qty must be a whole number (0 or greater).`;
			break;
		}
		if (!Number.isInteger(bkoNum) || bkoNum < 0) {
			fieldErrors.lines = `Order line #${i + 1}: BKO must be a whole number (0 or greater).`;
			break;
		}

		// Per Order Lines instruction: entering "0" in Qty removes the line on save
		if (qtyNum === 0 && bkoNum === 0) {
			continue;
		}

		if (!draft.sku) {
			fieldErrors.lines = `Order line #${i + 1}: SKU is required.`;
			break;
		}
		if (draft.sku.length > ORDER_FIELD_LIMITS.sku) {
			fieldErrors.lines = `Order line #${i + 1}: SKU must be ${ORDER_FIELD_LIMITS.sku} characters or fewer.`;
			break;
		}
		if (!draft.name) {
			fieldErrors.lines = `Order line #${i + 1}: Name is required.`;
			break;
		}
		if (draft.name.length > ORDER_FIELD_LIMITS.line_name) {
			fieldErrors.lines = `Order line #${i + 1}: Name must be ${ORDER_FIELD_LIMITS.line_name} characters or fewer.`;
			break;
		}
		if (!Number.isFinite(priceNum) || priceNum < 0) {
			fieldErrors.lines = `Order line #${i + 1}: Price must be 0 or greater.`;
			break;
		}
		if (draft.discount_type === 'amount') {
			if (!Number.isFinite(discAmtNum) || discAmtNum < 0) {
				fieldErrors.lines = `Order line #${i + 1}: Discount amount must be 0 or greater.`;
				break;
			}
		} else if (!Number.isFinite(discPctNum) || discPctNum < 0 || discPctNum > 100) {
			fieldErrors.lines = `Order line #${i + 1}: Disc% must be between 0 and 100.`;
			break;
		}
		if (!Number.isFinite(couponNum) || couponNum < 0) {
			fieldErrors.lines = `Order line #${i + 1}: Coupon must be 0 or greater.`;
			break;
		}
		if (draft.line_note.length > ORDER_FIELD_LIMITS.line_note) {
			fieldErrors.lines = `Order line #${i + 1}: Note must be ${ORDER_FIELD_LIMITS.line_note} characters or fewer.`;
			break;
		}

		const effectiveDiscPct = draft.discount_type === 'percent' ? roundTo(discPctNum, 2) : 0;
		const effectiveDiscAmt = draft.discount_type === 'amount' ? roundTo(discAmtNum, 2) : 0;

		const lineMetrics = calculateLineMetrics({
			qty: qtyNum,
			unit_price: priceNum,
			discount_type: draft.discount_type,
			discount_percent: effectiveDiscPct,
			discount_amount: effectiveDiscAmt,
			coupon_discount: couponNum,
			tax_free: draft.tax_free
		});

		validatedLines.push({
			id: draft.id,
			clientKey: draft.clientKey,
			sort_order: validatedLines.length,
			status: draft.status,
			qty: qtyNum,
			bko: bkoNum,
			sku: draft.sku,
			name: draft.name,
			warehouse: draft.warehouse || WAREHOUSE_OPTIONS[0],
			buy_price: roundTo(draft.buy_price ?? 0, 4),
			unit_price: roundTo(priceNum, 4),
			discount_type: draft.discount_type,
			discount_percent: effectiveDiscPct,
			discount_amount: effectiveDiscAmt,
			coupon_discount: roundTo(couponNum, 2),
			line_total: lineMetrics.lineTotal,
			tax_free: draft.tax_free,
			line_note: nullIfEmpty(draft.line_note),
			image_url: draft.image_url
		});
	}

	if (Object.keys(fieldErrors).length > 0) {
		const firstError = Object.values(fieldErrors)[0] ?? 'Please check the highlighted fields.';
		return {
			ok: false,
			error: firstError,
			fieldErrors,
			values
		};
	}

	return {
		ok: true,
		values,
		data: {
			customer_id: create_new_customer ? null : customer_id,
			shipping_address_id: create_new_customer ? null : shipping_address_id,
			create_new_customer,
			new_customer_username,
			new_customer_password,
			new_customer_internal_note: nullIfEmpty(new_customer_internal_note),
			new_customer_user_group,
			new_customer_is_active,
			sales_channel,
			order_type,
			status,
			doc_template,
			billing_first_name,
			billing_last_name,
			billing_company: nullIfEmpty(billing_company),
			billing_street_address: nullIfEmpty(billing_street_address),
			billing_street_address_2: nullIfEmpty(billing_street_address_2),
			billing_country,
			billing_postal_code: nullIfEmpty(billing_postal_code),
			billing_suburb_city: nullIfEmpty(billing_suburb_city),
			billing_state: nullIfEmpty(billing_state),
			billing_phone,
			billing_fax: nullIfEmpty(billing_fax),
			billing_email,
			save_to_account,
			purchase_order_number: nullIfEmpty(purchase_order_number),
			date_required: nullIfEmpty(date_required),
			shipping_first_name,
			shipping_last_name,
			shipping_company: nullIfEmpty(shipping_company),
			shipping_street_address: nullIfEmpty(shipping_street_address),
			shipping_street_address_2: nullIfEmpty(shipping_street_address_2),
			shipping_country,
			shipping_postal_code: nullIfEmpty(shipping_postal_code),
			shipping_suburb_city: nullIfEmpty(shipping_suburb_city),
			shipping_state: nullIfEmpty(shipping_state),
			shipping_phone,
			shipping_fax: nullIfEmpty(shipping_fax),
			save_to_address_book,
			tax_reference: nullIfEmpty(tax_reference),
			customer_instructions: nullIfEmpty(customer_instructions),
			internal_notes: nullIfEmpty(internal_notes),
			tax_inclusive,
			tax_rate: roundTo(taxRateParsed.value, 3),
			shipping_weight: roundTo(shippingWeightParsed.value, 4),
			shipping_option,
			shipping_discount_amount: roundTo(shippingDiscountAmountParsed.value, 2),
			shipping_discount_percent: roundTo(shippingDiscountPercentParsed.value, 2),
			shipping_cost: roundTo(shippingCostParsed.value, 2),
			tax_free_shipping,
			signature_required,
			surcharge_percent: roundTo(surchargePercentParsed.value, 2),
			lines: validatedLines
		}
	};
}
