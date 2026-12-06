import type { AppRole } from '#lib/auth/rbac.ts';

export const CUSTOMER_FIELD_LIMITS = {
	username: 50,
	password: 100,
	company: 50,
	first_name: 30,
	middle_name: 30,
	last_name: 30,
	email: 250,
	secondary_emails: 250,
	phone: 30,
	fax: 30,
	abn_acn: 250,
	billing_street_address: 50,
	billing_street_address_2: 50,
	billing_postal_code: 15,
	billing_suburb_city: 50,
	billing_state: 50,
	shipping_title: 100,
	shipping_contact_name: 100,
	shipping_street_address: 50,
	shipping_street_address_2: 50,
	shipping_suburb_city: 50,
	shipping_state: 50,
	shipping_postal_code: 15,
	shipping_phone: 30,
	shipping_fax: 30
} as const;

export const USER_GROUP_OPTIONS = ['List Price', 'Trade', 'Wholesale', 'VIP', 'Retail'] as const;

export const DOCUMENT_TEMPLATE_OPTIONS = [
	'Default',
	'Tax Invoice',
	'Commercial Invoice',
	'Packing Slip'
] as const;

export const INVOICE_TERMS_OPTIONS = [
	'Due On Invoice',
	'7 Days',
	'14 Days',
	'30 Days',
	'30 Days EOM',
	'60 Days'
] as const;

export const COUNTRY_OPTIONS = [
	'Australia',
	'New Zealand',
	'United States',
	'United Kingdom',
	'Canada',
	'Singapore'
] as const;

export const MAROPOST_USERNAME_MAX_LENGTH = 15;
export const MAROPOST_EMAIL_MAX_LENGTH = 50;

export type MaropostSyncStatus = 'local_only' | 'pending' | 'synced' | 'failed';

export const MAROPOST_SYNC_STATUS_LABELS: Record<MaropostSyncStatus, string> = {
	local_only: 'Local Only',
	pending: 'Pending',
	synced: 'Synced',
	failed: 'Sync Failed'
};

export const COUNTRY_TO_ISO2: Record<string, string> = {
	Australia: 'AU',
	'New Zealand': 'NZ',
	'United States': 'US',
	'United Kingdom': 'GB',
	Canada: 'CA',
	Singapore: 'SG'
};

const ISO2_TO_COUNTRY: Record<string, string> = {
	AU: 'Australia',
	NZ: 'New Zealand',
	US: 'United States',
	GB: 'United Kingdom',
	UK: 'United Kingdom',
	CA: 'Canada',
	SG: 'Singapore'
};

export function countryNameToIso2(raw: string | null | undefined): string {
	const trimmed = typeof raw === 'string' ? raw.trim() : '';
	if (!trimmed) return 'AU';

	for (const [name, code] of Object.entries(COUNTRY_TO_ISO2)) {
		if (name.toLowerCase() === trimmed.toLowerCase()) {
			return code;
		}
	}

	if (/^[A-Za-z]{2}$/.test(trimmed)) {
		return trimmed.toUpperCase();
	}

	return '';
}

export function iso2ToCountryName(raw: string | null | undefined): string {
	const trimmed = typeof raw === 'string' ? raw.trim() : '';
	if (!trimmed) return 'Australia';

	const upper = trimmed.toUpperCase();
	if (ISO2_TO_COUNTRY[upper]) {
		return ISO2_TO_COUNTRY[upper];
	}

	for (const name of Object.keys(COUNTRY_TO_ISO2)) {
		if (name.toLowerCase() === trimmed.toLowerCase()) {
			return name;
		}
	}

	return trimmed;
}

export const AU_STATE_OPTIONS = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'] as const;

export type ShippingAddressStatus = 'active' | 'inactive';

export interface ShippingAddressDraft {
	clientKey: string;
	id: number | null;
	title: string;
	contact_name: string;
	street_address: string;
	street_address_2: string;
	suburb_city: string;
	state: string;
	postal_code: string;
	country: string;
	phone: string;
	fax: string;
	status: ShippingAddressStatus;
}

export interface CustomerFormValues {
	username: string;
	password: string;
	company: string;
	first_name: string;
	middle_name: string;
	last_name: string;
	email: string;
	secondary_emails: string;
	phone: string;
	fax: string;
	abn_acn: string;
	user_group: string;
	account_manager_id: string;
	internal_note: string;
	billing_street_address: string;
	billing_street_address_2: string;
	billing_country: string;
	billing_postal_code: string;
	billing_suburb_city: string;
	billing_state: string;
	default_document_template: string;
	default_invoice_terms: string;
	default_discount_percentage: string;
	defaultShippingAddressKey: string;
	shippingAddresses: ShippingAddressDraft[];
}

export interface AccountManagerOption {
	id: string;
	email: string;
	full_name: string | null;
	role: AppRole;
}

export function createEmptyCustomerFormValues(): CustomerFormValues {
	return {
		username: '',
		password: '',
		company: '',
		first_name: '',
		middle_name: '',
		last_name: '',
		email: '',
		secondary_emails: '',
		phone: '',
		fax: '',
		abn_acn: '',
		user_group: USER_GROUP_OPTIONS[0],
		account_manager_id: '',
		internal_note: '',
		billing_street_address: '',
		billing_street_address_2: '',
		billing_country: 'Australia',
		billing_postal_code: '',
		billing_suburb_city: '',
		billing_state: '',
		default_document_template: DOCUMENT_TEMPLATE_OPTIONS[0],
		default_invoice_terms: INVOICE_TERMS_OPTIONS[0],
		default_discount_percentage: '0.00',
		defaultShippingAddressKey: '',
		shippingAddresses: []
	};
}

export function formatCustomerDisplayName(customer: {
	company: string | null;
	first_name: string | null;
	last_name: string | null;
	username: string;
}): string {
	const fullName = [customer.first_name, customer.last_name].filter(Boolean).join(' ').trim();
	return customer.company?.trim() || fullName || customer.username;
}

export function formatShippingAddressSummary(address: {
	street_address: string | null;
	street_address_2: string | null;
	suburb_city: string | null;
	state: string | null;
	postal_code: string | null;
	country: string;
}): string[] {
	const lines: string[] = [];
	if (address.street_address?.trim()) lines.push(address.street_address.trim());
	if (address.street_address_2?.trim()) lines.push(address.street_address_2.trim());

	const locality = [address.suburb_city, address.state, address.postal_code]
		.map((part) => part?.trim())
		.filter(Boolean)
		.join(' ');
	if (locality) lines.push(locality);

	if (address.country?.trim()) lines.push(address.country.trim());
	return lines;
}
