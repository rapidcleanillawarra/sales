import { CUSTOMER_FIELD_LIMITS, iso2ToCountryName } from './constants.ts';

export const CUSTOMER_SYNC_PAGE_SIZE = 200;

export type CustomerSyncStatus = 'running' | 'completed' | 'cancelled' | 'failed';
export type CustomerSyncLogLevel = 'info' | 'warning' | 'error';

export interface MaropostBillingAddressLike {
	BillFirstName?: string;
	BillLastName?: string;
	BillCompany?: string;
	BillStreetLine1?: string;
	BillStreetLine2?: string;
	BillCity?: string;
	BillState?: string;
	BillPostCode?: string;
	BillCountry?: string;
	BillPhone?: string;
	BillFax?: string;
}

export interface MaropostShippingAddressLike {
	ShipTitle?: string;
	ShipFirstName?: string;
	ShipLastName?: string;
	ShipCompany?: string;
	ShipStreetLine1?: string;
	ShipStreetLine2?: string;
	ShipCity?: string;
	ShipState?: string;
	ShipPostCode?: string;
	ShipCountry?: string;
	ShipPhone?: string;
	ShipFax?: string;
}

export interface MaropostCustomerRecordLike {
	ID?: string | number;
	Username?: string;
	EmailAddress?: string;
	SecondaryEmailAddress?: string;
	DefaultDiscounts?: string | number;
	DefaultDocumentTemplate?: string;
	InternalNotes?: string;
	ABN?: string;
	DefaultInvoiceTerms?: string;
	Active?: string | boolean;
	UserGroup?: string;
	BillingAddress?: MaropostBillingAddressLike | MaropostBillingAddressLike[];
	ShippingAddress?: MaropostShippingAddressLike | MaropostShippingAddressLike[];
}

export interface MappedMaropostShippingPayload {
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
	status: 'active';
}

export interface MappedMaropostCustomerPayload {
	username: string;
	company: string | null;
	first_name: string | null;
	last_name: string | null;
	email: string;
	secondary_emails: string | null;
	phone: string | null;
	fax: string | null;
	abn_acn: string | null;
	user_group: string;
	internal_note: string | null;
	billing_street_address: string | null;
	billing_street_address_2: string | null;
	billing_country: string;
	billing_postal_code: string | null;
	billing_suburb_city: string | null;
	billing_state: string | null;
	default_document_template: string;
	default_invoice_terms: string;
	default_discount_percentage: number;
	is_active: boolean;
	maropost_customer_id: string | null;
	shipping: MappedMaropostShippingPayload | null;
}

export interface CustomerBatchSkipEntry {
	username: string | null;
	maropostCustomerId: string | null;
	reason: string;
}

export interface CustomerBatchFailEntry {
	username: string | null;
	maropostCustomerId: string | null;
	reason: string;
}

export interface CustomerSyncLogInsertItem {
	level: CustomerSyncLogLevel;
	page: number | null;
	username: string | null;
	maropost_customer_id: string | null;
	message: string;
}

export type MapMaropostCustomerResult =
	| { ok: true; data: MappedMaropostCustomerPayload }
	| { ok: false; skip: CustomerBatchSkipEntry };

export function parseMaropostCustomerBool(value: unknown, fallback = true): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return value === 1;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
		if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
	}
	return fallback;
}

export function parseMaropostCustomerDiscount(value: unknown): number {
	const num = typeof value === 'number' ? value : Number(String(value ?? '').trim());
	if (!Number.isFinite(num) || num < 0) return 0;
	if (num > 100) return 100;
	return Math.round(num * 100) / 100;
}

export function unwrapMaropostAddress<T>(addr: T | T[] | undefined): T | null {
	if (!addr) return null;
	if (Array.isArray(addr)) {
		return addr[0] ?? null;
	}
	return addr;
}

export function cleanMaropostOptionalText(value: unknown, maxLength?: number): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	return maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

export function hasMaropostShippingContent(shipping: MaropostShippingAddressLike | null): boolean {
	if (!shipping) return false;
	return Boolean(
		cleanMaropostOptionalText(shipping.ShipTitle) ||
			cleanMaropostOptionalText(shipping.ShipFirstName) ||
			cleanMaropostOptionalText(shipping.ShipLastName) ||
			cleanMaropostOptionalText(shipping.ShipCompany) ||
			cleanMaropostOptionalText(shipping.ShipStreetLine1) ||
			cleanMaropostOptionalText(shipping.ShipCity) ||
			cleanMaropostOptionalText(shipping.ShipPostCode)
	);
}

export function mapMaropostCustomerRecord(
	record: MaropostCustomerRecordLike
): MapMaropostCustomerResult {
	const maropostId =
		record.ID !== undefined && record.ID !== null ? String(record.ID).trim() || null : null;

	const username = cleanMaropostOptionalText(record.Username);
	if (!username) {
		return {
			ok: false,
			skip: {
				username: null,
				maropostCustomerId: maropostId,
				reason: 'Maropost returned a customer without a username.'
			}
		};
	}

	if (username.length > CUSTOMER_FIELD_LIMITS.username) {
		return {
			ok: false,
			skip: {
				username: username.slice(0, CUSTOMER_FIELD_LIMITS.username),
				maropostCustomerId: maropostId,
				reason: `Maropost username exceeds ${CUSTOMER_FIELD_LIMITS.username} characters.`
			}
		};
	}

	const email = cleanMaropostOptionalText(record.EmailAddress, CUSTOMER_FIELD_LIMITS.email);
	if (!email) {
		return {
			ok: false,
			skip: {
				username,
				maropostCustomerId: maropostId,
				reason: 'Cannot import customer: Maropost record does not have an email address.'
			}
		};
	}

	const billing = unwrapMaropostAddress(record.BillingAddress);
	const shipping = unwrapMaropostAddress(record.ShippingAddress);
	const company = cleanMaropostOptionalText(billing?.BillCompany, CUSTOMER_FIELD_LIMITS.company);

	let mappedShipping: MappedMaropostShippingPayload | null = null;
	if (hasMaropostShippingContent(shipping) && shipping) {
		const contactName =
			[
				cleanMaropostOptionalText(shipping.ShipFirstName),
				cleanMaropostOptionalText(shipping.ShipLastName)
			]
				.filter(Boolean)
				.join(' ')
				.trim()
				.slice(0, CUSTOMER_FIELD_LIMITS.shipping_contact_name) ||
			cleanMaropostOptionalText(
				shipping.ShipCompany,
				CUSTOMER_FIELD_LIMITS.shipping_contact_name
			) ||
			company ||
			username;

		mappedShipping = {
			title:
				cleanMaropostOptionalText(shipping.ShipTitle, CUSTOMER_FIELD_LIMITS.shipping_title) ??
				'Primary Shipping',
			contact_name: contactName,
			street_address: cleanMaropostOptionalText(
				shipping.ShipStreetLine1,
				CUSTOMER_FIELD_LIMITS.shipping_street_address
			),
			street_address_2: cleanMaropostOptionalText(
				shipping.ShipStreetLine2,
				CUSTOMER_FIELD_LIMITS.shipping_street_address_2
			),
			suburb_city: cleanMaropostOptionalText(
				shipping.ShipCity,
				CUSTOMER_FIELD_LIMITS.shipping_suburb_city
			),
			state: cleanMaropostOptionalText(
				shipping.ShipState,
				CUSTOMER_FIELD_LIMITS.shipping_state
			),
			postal_code: cleanMaropostOptionalText(
				shipping.ShipPostCode,
				CUSTOMER_FIELD_LIMITS.shipping_postal_code
			),
			country: iso2ToCountryName(shipping.ShipCountry),
			phone: cleanMaropostOptionalText(
				shipping.ShipPhone,
				CUSTOMER_FIELD_LIMITS.shipping_phone
			),
			fax: cleanMaropostOptionalText(shipping.ShipFax, CUSTOMER_FIELD_LIMITS.shipping_fax),
			status: 'active'
		};
	}

	return {
		ok: true,
		data: {
			username,
			company,
			first_name: cleanMaropostOptionalText(
				billing?.BillFirstName,
				CUSTOMER_FIELD_LIMITS.first_name
			),
			last_name: cleanMaropostOptionalText(
				billing?.BillLastName,
				CUSTOMER_FIELD_LIMITS.last_name
			),
			email,
			secondary_emails: cleanMaropostOptionalText(
				record.SecondaryEmailAddress,
				CUSTOMER_FIELD_LIMITS.secondary_emails
			),
			phone: cleanMaropostOptionalText(billing?.BillPhone, CUSTOMER_FIELD_LIMITS.phone),
			fax: cleanMaropostOptionalText(billing?.BillFax, CUSTOMER_FIELD_LIMITS.fax),
			abn_acn: cleanMaropostOptionalText(record.ABN, CUSTOMER_FIELD_LIMITS.abn_acn),
			user_group: cleanMaropostOptionalText(record.UserGroup) ?? 'List Price',
			internal_note: cleanMaropostOptionalText(record.InternalNotes),
			billing_street_address: cleanMaropostOptionalText(
				billing?.BillStreetLine1,
				CUSTOMER_FIELD_LIMITS.billing_street_address
			),
			billing_street_address_2: cleanMaropostOptionalText(
				billing?.BillStreetLine2,
				CUSTOMER_FIELD_LIMITS.billing_street_address_2
			),
			billing_country: iso2ToCountryName(billing?.BillCountry),
			billing_postal_code: cleanMaropostOptionalText(
				billing?.BillPostCode,
				CUSTOMER_FIELD_LIMITS.billing_postal_code
			),
			billing_suburb_city: cleanMaropostOptionalText(
				billing?.BillCity,
				CUSTOMER_FIELD_LIMITS.billing_suburb_city
			),
			billing_state: cleanMaropostOptionalText(
				billing?.BillState,
				CUSTOMER_FIELD_LIMITS.billing_state
			),
			default_document_template:
				cleanMaropostOptionalText(record.DefaultDocumentTemplate) ?? 'Default',
			default_invoice_terms:
				cleanMaropostOptionalText(record.DefaultInvoiceTerms) ?? 'Due On Invoice',
			default_discount_percentage: parseMaropostCustomerDiscount(record.DefaultDiscounts),
			is_active: parseMaropostCustomerBool(record.Active, true),
			maropost_customer_id: maropostId,
			shipping: mappedShipping
		}
	};
}

export function prepareMaropostCustomerBatch(records: MaropostCustomerRecordLike[]): {
	validRecords: MappedMaropostCustomerPayload[];
	skipped: CustomerBatchSkipEntry[];
} {
	const validRecords: MappedMaropostCustomerPayload[] = [];
	const skipped: CustomerBatchSkipEntry[] = [];
	const seenUsernames = new Set<string>();
	const seenMaropostIds = new Set<string>();

	for (const record of records) {
		const mapped = mapMaropostCustomerRecord(record);
		if (!mapped.ok) {
			skipped.push(mapped.skip);
			continue;
		}

		const usernameKey = mapped.data.username.toLowerCase();
		if (seenUsernames.has(usernameKey)) {
			skipped.push({
				username: mapped.data.username,
				maropostCustomerId: mapped.data.maropost_customer_id,
				reason: 'Duplicate username in the same Maropost batch.'
			});
			continue;
		}

		if (mapped.data.maropost_customer_id && seenMaropostIds.has(mapped.data.maropost_customer_id)) {
			skipped.push({
				username: mapped.data.username,
				maropostCustomerId: mapped.data.maropost_customer_id,
				reason: 'Duplicate Maropost customer ID in the same batch.'
			});
			continue;
		}

		seenUsernames.add(usernameKey);
		if (mapped.data.maropost_customer_id) {
			seenMaropostIds.add(mapped.data.maropost_customer_id);
		}
		validRecords.push(mapped.data);
	}

	return { validRecords, skipped };
}

export function buildPageSyncLogEntries(params: {
	page: number;
	fetchedCount: number;
	importedCount: number;
	updatedCount: number;
	skipped: CustomerBatchSkipEntry[];
	failed: CustomerBatchFailEntry[];
}): CustomerSyncLogInsertItem[] {
	const { page, fetchedCount, importedCount, updatedCount, skipped, failed } = params;
	const entries: CustomerSyncLogInsertItem[] = [
		{
			level: 'info',
			page,
			username: null,
			maropost_customer_id: null,
			message: `Batch ${page + 1}: fetched ${fetchedCount} — ${importedCount} imported, ${updatedCount} updated, ${skipped.length} skipped, ${failed.length} failed.`
		}
	];

	for (const entry of skipped) {
		entries.push({
			level: 'warning',
			page,
			username: entry.username,
			maropost_customer_id: entry.maropostCustomerId,
			message: entry.reason
		});
	}

	for (const entry of failed) {
		entries.push({
			level: 'error',
			page,
			username: entry.username,
			maropost_customer_id: entry.maropostCustomerId,
			message: entry.reason
		});
	}

	return entries;
}
