import {
	DOCUMENT_TEMPLATE_OPTIONS,
	INVOICE_TERMS_OPTIONS,
	USER_GROUP_OPTIONS,
	createEmptyCustomerFormValues,
	type CustomerFormValues,
	type ShippingAddressDraft,
	type ShippingAddressStatus
} from './constants.ts';

export const CUSTOMER_DRAFT_STORAGE_PREFIX = 'sales-admin:customer-draft:new';
export const CUSTOMER_DRAFT_STORAGE_VERSION = 1;

export interface SavedCustomerDraft {
	version: typeof CUSTOMER_DRAFT_STORAGE_VERSION;
	updatedAt: string;
	values: CustomerFormValues;
}

export function buildCustomerDraftStorageKey(userId?: string | null): string {
	const trimmed = userId?.trim();
	return trimmed ? `${CUSTOMER_DRAFT_STORAGE_PREFIX}:${trimmed}` : CUSTOMER_DRAFT_STORAGE_PREFIX;
}

export function getDefaultCustomerDraftValues(defaultAccountManagerId = ''): CustomerFormValues {
	return {
		...createEmptyCustomerFormValues(),
		account_manager_id: defaultAccountManagerId
	};
}

export function hasCustomerDraftContent(
	values: CustomerFormValues,
	defaultAccountManagerId = ''
): boolean {
	const defaults = getDefaultCustomerDraftValues(defaultAccountManagerId);

	const scalarKeys = (Object.keys(defaults) as Array<keyof CustomerFormValues>).filter(
		(key) => key !== 'password' && key !== 'shippingAddresses'
	);

	for (const key of scalarKeys) {
		if (values[key] !== defaults[key]) {
			return true;
		}
	}

	return values.shippingAddresses.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback: string): string {
	return typeof value === 'string' ? value : fallback;
}

function createDraftAddressKey(usedKeys: Set<string>): string {
	let key =
		typeof crypto !== 'undefined' && 'randomUUID' in crypto
			? `addr-${crypto.randomUUID()}`
			: `addr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	while (usedKeys.has(key)) {
		key = `addr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	}
	return key;
}

function sanitizeShippingAddress(
	raw: unknown,
	usedKeys: Set<string>
): ShippingAddressDraft | null {
	if (!isRecord(raw)) return null;

	let clientKey = readString(raw.clientKey, '').trim();
	if (!clientKey || usedKeys.has(clientKey)) {
		clientKey = createDraftAddressKey(usedKeys);
	}
	usedKeys.add(clientKey);

	const status: ShippingAddressStatus = raw.status === 'inactive' ? 'inactive' : 'active';

	return {
		clientKey,
		id: null,
		title: readString(raw.title, ''),
		contact_name: readString(raw.contact_name, ''),
		street_address: readString(raw.street_address, ''),
		street_address_2: readString(raw.street_address_2, ''),
		suburb_city: readString(raw.suburb_city, ''),
		state: readString(raw.state, ''),
		postal_code: readString(raw.postal_code, ''),
		country: readString(raw.country, 'Australia') || 'Australia',
		phone: readString(raw.phone, ''),
		fax: readString(raw.fax, ''),
		status
	};
}

function sanitizeCustomerFormValues(
	raw: unknown,
	defaultAccountManagerId = ''
): CustomerFormValues | null {
	if (!isRecord(raw)) return null;

	const defaults = getDefaultCustomerDraftValues(defaultAccountManagerId);

	const usedKeys = new Set<string>();
	const shippingAddresses: ShippingAddressDraft[] = Array.isArray(raw.shippingAddresses)
		? raw.shippingAddresses
				.map((item) => sanitizeShippingAddress(item, usedKeys))
				.filter((item): item is ShippingAddressDraft => item !== null)
		: [];

	const rawDefaultShipKey = readString(raw.defaultShippingAddressKey, '');
	const defaultShippingAddressKey = usedKeys.has(rawDefaultShipKey) ? rawDefaultShipKey : '';

	const userGroupRaw = readString(raw.user_group, defaults.user_group);
	const user_group = userGroupRaw.trim() ? userGroupRaw : USER_GROUP_OPTIONS[0];

	const docTemplateRaw = readString(
		raw.default_document_template,
		defaults.default_document_template
	);
	const default_document_template = docTemplateRaw.trim()
		? docTemplateRaw
		: DOCUMENT_TEMPLATE_OPTIONS[0];

	const invoiceTermsRaw = readString(raw.default_invoice_terms, defaults.default_invoice_terms);
	const default_invoice_terms = invoiceTermsRaw.trim()
		? invoiceTermsRaw
		: INVOICE_TERMS_OPTIONS[0];

	return {
		username: readString(raw.username, defaults.username),
		password: '',
		company: readString(raw.company, defaults.company),
		first_name: readString(raw.first_name, defaults.first_name),
		middle_name: readString(raw.middle_name, defaults.middle_name),
		last_name: readString(raw.last_name, defaults.last_name),
		email: readString(raw.email, defaults.email),
		secondary_emails: readString(raw.secondary_emails, defaults.secondary_emails),
		phone: readString(raw.phone, defaults.phone),
		fax: readString(raw.fax, defaults.fax),
		abn_acn: readString(raw.abn_acn, defaults.abn_acn),
		user_group,
		account_manager_id: readString(raw.account_manager_id, defaults.account_manager_id),
		internal_note: readString(raw.internal_note, defaults.internal_note),
		billing_street_address: readString(
			raw.billing_street_address,
			defaults.billing_street_address
		),
		billing_street_address_2: readString(
			raw.billing_street_address_2,
			defaults.billing_street_address_2
		),
		billing_country: readString(raw.billing_country, defaults.billing_country) || 'Australia',
		billing_postal_code: readString(raw.billing_postal_code, defaults.billing_postal_code),
		billing_suburb_city: readString(raw.billing_suburb_city, defaults.billing_suburb_city),
		billing_state: readString(raw.billing_state, defaults.billing_state),
		default_document_template,
		default_invoice_terms,
		default_discount_percentage: readString(
			raw.default_discount_percentage,
			defaults.default_discount_percentage
		),
		defaultShippingAddressKey,
		shippingAddresses
	};
}

export function clearCustomerDraft(storageKey: string): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.removeItem(storageKey);
	} catch {
		// Ignore storage quota or private-mode errors
	}
}

export function loadCustomerDraft(
	storageKey: string,
	defaultAccountManagerId = ''
): SavedCustomerDraft | null {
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
		if (!isRecord(parsed) || parsed.version !== CUSTOMER_DRAFT_STORAGE_VERSION) {
			clearCustomerDraft(storageKey);
			return null;
		}

		const values = sanitizeCustomerFormValues(parsed.values, defaultAccountManagerId);
		if (!values) {
			clearCustomerDraft(storageKey);
			return null;
		}

		if (!hasCustomerDraftContent(values, defaultAccountManagerId)) {
			clearCustomerDraft(storageKey);
			return null;
		}

		const updatedAt =
			typeof parsed.updatedAt === 'string' && !Number.isNaN(Date.parse(parsed.updatedAt))
				? parsed.updatedAt
				: new Date().toISOString();

		return {
			version: CUSTOMER_DRAFT_STORAGE_VERSION,
			updatedAt,
			values
		};
	} catch {
		clearCustomerDraft(storageKey);
		return null;
	}
}

export function saveCustomerDraft(
	storageKey: string,
	values: CustomerFormValues,
	defaultAccountManagerId = ''
): SavedCustomerDraft | null {
	if (typeof window === 'undefined') return null;

	const valuesToSave: CustomerFormValues = {
		...values,
		password: '',
		shippingAddresses: values.shippingAddresses.map((addr) => ({ ...addr }))
	};

	if (!hasCustomerDraftContent(valuesToSave, defaultAccountManagerId)) {
		clearCustomerDraft(storageKey);
		return null;
	}

	const draft: SavedCustomerDraft = {
		version: CUSTOMER_DRAFT_STORAGE_VERSION,
		updatedAt: new Date().toISOString(),
		values: valuesToSave
	};

	try {
		window.localStorage.setItem(storageKey, JSON.stringify(draft));
		return draft;
	} catch {
		return null;
	}
}
