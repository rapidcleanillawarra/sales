import type { SupabaseClient } from '@supabase/supabase-js';
import {
	formatUsernameConflictError,
	type CustomerAvailabilityMatch,
	type CustomerAvailabilityResult,
	type CustomerFieldAvailability
} from '#lib/customers/availability.ts';
import {
	CUSTOMER_FIELD_LIMITS,
	MAROPOST_EMAIL_MAX_LENGTH,
	MAROPOST_USERNAME_MAX_LENGTH,
	countryNameToIso2,
	formatCustomerDisplayName,
	iso2ToCountryName,
	type MaropostSyncStatus
} from '#lib/customers/constants.ts';
import type { Database } from '#lib/database.types.ts';
import { isMaropostCustomerNotFoundMessage } from '#lib/orders/maropost-order.ts';
import {
	MaropostApiError,
	addMaropostCustomer,
	getMaropostConfig,
	getMaropostCustomers,
	updateMaropostCustomer,
	type MaropostBillingAddress,
	type MaropostCustomerMutationInput,
	type MaropostCustomerRecord,
	type MaropostGetCustomerFilter,
	type MaropostShippingAddress
} from './maropost.ts';

export const MAROPOST_CUSTOMER_OUTPUT_SELECTOR = [
	'ID',
	'Username',
	'Type',
	'EmailAddress',
	'SecondaryEmailAddress',
	'DefaultDiscounts',
	'DefaultDocumentTemplate',
	'InternalNotes',
	'ABN',
	'DefaultInvoiceTerms',
	'Active',
	'UserGroup',
	'BillingAddress',
	'ShippingAddress',
	'DateAdded',
	'DateUpdated'
] as const;

type CustomerRow = Database['public']['Tables']['customers']['Row'];
type ShippingAddressRow = Database['public']['Tables']['customer_shipping_addresses']['Row'];

export type CustomerSyncMode = 'create' | 'update' | 'retry' | 'opt_in';
export type MaropostLookupMode = 'username' | 'email' | 'company';

export type CustomerMaropostSyncResult =
	| { ok: true; skipped?: boolean; maropostCustomerId?: string | null }
	| { ok: false; error: string };

export interface MaropostLookupCustomerItem {
	maropostId: string | null;
	username: string;
	company: string | null;
	firstName: string | null;
	lastName: string | null;
	email: string | null;
	phone: string | null;
	userGroup: string | null;
	active: boolean;
	billingCity: string | null;
	billingState: string | null;
	billingCountry: string | null;
	dateAdded: string | null;
	localCustomerId: number | null;
	localSyncStatus: MaropostSyncStatus | null;
}

export type MaropostImportResult =
	| { ok: true; customerId: number; mode: 'imported' | 'refreshed'; username: string }
	| { ok: false; status: number; error: string };

export function parseMaropostBool(value: unknown, fallback = true): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return value === 1;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
		if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
	}
	return fallback;
}

function unwrapAddress<T>(addr: T | T[] | undefined): T | null {
	if (!addr) return null;
	if (Array.isArray(addr)) {
		return addr[0] ?? null;
	}
	return addr;
}

function cleanOptionalText(value: unknown, maxLength?: number): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	return maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function splitContactName(contactName: string): { firstName: string; lastName: string } {
	const trimmed = contactName.trim();
	if (!trimmed) return { firstName: '', lastName: '' };
	const match = trimmed.match(/^(\S+)\s+(.+)$/);
	if (!match) {
		return { firstName: trimmed, lastName: '' };
	}
	return {
		firstName: match[1].trim(),
		lastName: match[2].trim()
	};
}

function firstSecondaryEmailForMaropost(secondary: string | null): string | undefined {
	if (!secondary) return undefined;
	const first = secondary
		.split(/[,;]+/)
		.map((part) => part.trim())
		.find(Boolean);
	if (!first || first.length > MAROPOST_EMAIL_MAX_LENGTH) {
		return undefined;
	}
	return first;
}

export function buildMaropostCustomerPayload(
	customer: CustomerRow,
	shippingAddress: ShippingAddressRow | null,
	options: {
		mode: 'add' | 'update';
		plaintextPassword?: string | null;
	}
): MaropostCustomerMutationInput {
	const username = customer.username.trim();
	if (!username) {
		throw new MaropostApiError('Customer username is required for Maropost sync.', {
			action: options.mode === 'add' ? 'AddCustomer' : 'UpdateCustomer'
		});
	}
	if (username.length > MAROPOST_USERNAME_MAX_LENGTH) {
		throw new MaropostApiError(
			`Username "${username}" exceeds Maropost's ${MAROPOST_USERNAME_MAX_LENGTH}-character limit.`,
			{
				action: options.mode === 'add' ? 'AddCustomer' : 'UpdateCustomer'
			}
		);
	}

	const email = customer.email.trim();
	if (!email) {
		throw new MaropostApiError('Customer email address is required for Maropost sync.', {
			action: options.mode === 'add' ? 'AddCustomer' : 'UpdateCustomer'
		});
	}
	if (email.length > MAROPOST_EMAIL_MAX_LENGTH) {
		throw new MaropostApiError(
			`Email address "${email}" exceeds Maropost's ${MAROPOST_EMAIL_MAX_LENGTH}-character limit.`,
			{
				action: options.mode === 'add' ? 'AddCustomer' : 'UpdateCustomer'
			}
		);
	}

	const billCountryIso = countryNameToIso2(customer.billing_country);
	const billingAddress: MaropostBillingAddress = {
		BillFirstName: customer.first_name ?? '',
		BillLastName: customer.last_name ?? '',
		BillCompany: customer.company ?? '',
		BillStreetLine1: customer.billing_street_address ?? '',
		BillStreetLine2: customer.billing_street_address_2 ?? '',
		BillCity: customer.billing_suburb_city ?? '',
		BillState: customer.billing_state ?? '',
		BillPostCode: customer.billing_postal_code ?? '',
		...(billCountryIso ? { BillCountry: billCountryIso } : {}),
		BillPhone: customer.phone ?? '',
		BillFax: customer.fax ?? ''
	};

	const payload: MaropostCustomerMutationInput = {
		Username: username,
		...(options.mode === 'add' ? { Type: 'Customer' as const } : {}),
		EmailAddress: email,
		DefaultDocumentTemplate: customer.default_document_template,
		DefaultInvoiceTerms: customer.default_invoice_terms,
		InternalNotes: customer.internal_note ?? '',
		ABN: customer.abn_acn ?? '',
		Active: options.mode === 'add' ? true : Boolean(customer.is_active),
		UserGroup: customer.user_group,
		BillingAddress: billingAddress
	};

	const discount = Number(customer.default_discount_percentage ?? 0);
	if (Number.isFinite(discount) && discount > 0) {
		payload.DefaultDiscounts = Math.round(discount * 100) / 100;
	}

	const secondaryEmail = firstSecondaryEmailForMaropost(customer.secondary_emails);
	if (secondaryEmail) {
		payload.SecondaryEmailAddress = secondaryEmail;
	}

	const trimmedPassword = options.plaintextPassword?.trim();
	if (trimmedPassword) {
		payload.Password = trimmedPassword.slice(0, CUSTOMER_FIELD_LIMITS.password);
	}

	if (shippingAddress) {
		const { firstName, lastName } = splitContactName(shippingAddress.contact_name);
		const shipCountryIso = countryNameToIso2(shippingAddress.country);
		const mappedShipping: MaropostShippingAddress = {
			ShipTitle: shippingAddress.title,
			ShipFirstName: firstName.slice(0, 50),
			ShipLastName: lastName.slice(0, 50),
			ShipCompany: customer.company ?? '',
			ShipStreetLine1: shippingAddress.street_address ?? '',
			ShipStreetLine2: shippingAddress.street_address_2 ?? '',
			ShipCity: shippingAddress.suburb_city ?? '',
			ShipState: shippingAddress.state ?? '',
			ShipPostCode: shippingAddress.postal_code ?? '',
			...(shipCountryIso ? { ShipCountry: shipCountryIso } : {}),
			ShipPhone: shippingAddress.phone ?? '',
			ShipFax: shippingAddress.fax ?? ''
		};
		payload.ShippingAddress = mappedShipping;
	}

	return payload;
}

function selectPrimaryShippingAddress(
	customer: CustomerRow,
	addresses: ShippingAddressRow[]
): ShippingAddressRow | null {
	if (addresses.length === 0) return null;
	if (customer.default_shipping_address_id !== null) {
		const matched = addresses.find((addr) => addr.id === customer.default_shipping_address_id);
		if (matched) return matched;
	}
	return addresses.find((addr) => addr.status === 'active') ?? null;
}

export function isMaropostCustomerNotFoundError(err: unknown): boolean {
	if (!(err instanceof MaropostApiError)) return false;
	const texts = [
		err.message,
		...(err.details ?? []).flatMap((entry) => [entry.Message ?? '', entry.Description ?? ''])
	];
	return texts.some((text) => isMaropostCustomerNotFoundMessage(text));
}

export async function syncCustomerToMaropost(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	customerId: number;
	mode: CustomerSyncMode;
	plaintextPassword?: string | null;
	forceAdd?: boolean;
}): Promise<CustomerMaropostSyncResult> {
	const { supabase, fetch: fetchFn, customerId, mode, plaintextPassword, forceAdd } = params;

	const [customerRes, addressesRes] = await Promise.all([
		supabase.from('customers').select('*').eq('id', customerId).maybeSingle(),
		supabase
			.from('customer_shipping_addresses')
			.select('*')
			.eq('customer_id', customerId)
			.order('id', { ascending: true })
	]);

	if (customerRes.error || !customerRes.data) {
		return {
			ok: false,
			error: customerRes.error?.message ?? 'Customer not found for Maropost sync.'
		};
	}

	const customer = customerRes.data;
	const addresses = addressesRes.data ?? [];

	if (mode === 'update' && !customer.maropost_linked && customer.maropost_sync_status === 'local_only') {
		return { ok: true, skipped: true };
	}

	const config = getMaropostConfig();
	if (!config.isConfigured) {
		const errorMessage =
			'Maropost API credentials are not configured. Configure them in Settings -> Neto Maropost connection.';
		await supabase
			.from('customers')
			.update({
				maropost_sync_status: 'failed',
				maropost_sync_error: errorMessage
			})
			.eq('id', customerId);
		return { ok: false, error: errorMessage };
	}

	const shippingAddress = selectPrimaryShippingAddress(customer, addresses);
	const isLinkedUpdate = !forceAdd && customer.maropost_linked === true;

	try {
		let maropostCustomerId = customer.maropost_customer_id;
		const payload = buildMaropostCustomerPayload(customer, shippingAddress, {
			mode: isLinkedUpdate ? 'update' : 'add',
			plaintextPassword
		});

		if (isLinkedUpdate) {
			try {
				await updateMaropostCustomer(payload, { fetch: fetchFn });
			} catch (updateErr) {
				if (!isMaropostCustomerNotFoundError(updateErr)) {
					throw updateErr;
				}
				const addPayload = buildMaropostCustomerPayload(customer, shippingAddress, {
					mode: 'add',
					plaintextPassword
				});
				await addMaropostCustomer(addPayload, { fetch: fetchFn });
				maropostCustomerId = null;
			}
		} else {
			await addMaropostCustomer(payload, { fetch: fetchFn });
		}
		if (!maropostCustomerId) {
			try {
				const lookup = await getMaropostCustomers(
					{
						Username: [customer.username.trim()],
						Limit: 1,
						OutputSelector: ['ID', 'Username']
					},
					{ fetch: fetchFn }
				);
				const first = lookup.Customer[0];
				if (first?.ID !== undefined && first.ID !== null) {
					const rawId = String(first.ID).trim();
					if (rawId) maropostCustomerId = rawId;
				}
			} catch {
				// Best-effort ID fetch; customer was already synced successfully
			}
		}

		const { error: statusUpdateError } = await supabase
			.from('customers')
			.update({
				maropost_linked: true,
				maropost_sync_status: 'synced',
				maropost_last_synced_at: new Date().toISOString(),
				maropost_sync_error: null,
				maropost_customer_id: maropostCustomerId
			})
			.eq('id', customerId);

		if (statusUpdateError) {
			return {
				ok: false,
				error: `Synced to Maropost, but failed to update local sync status: ${statusUpdateError.message}`
			};
		}

		return { ok: true, maropostCustomerId };
	} catch (err) {
		const rawMessage =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to sync customer to Maropost.';
		const errorMessage = rawMessage.slice(0, 1000);

		await supabase
			.from('customers')
			.update({
				maropost_sync_status: 'failed',
				maropost_sync_error: errorMessage
			})
			.eq('id', customerId);

		return { ok: false, error: errorMessage };
	}
}

export async function ensureCustomerExistsInMaropost(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	customerId: number;
	plaintextPassword?: string | null;
	forceCheck?: boolean;
}): Promise<CustomerMaropostSyncResult> {
	const { supabase, fetch: fetchFn, customerId, plaintextPassword, forceCheck } = params;

	const { data: customer, error: lookupError } = await supabase
		.from('customers')
		.select('id, username, maropost_linked, maropost_sync_status, maropost_customer_id')
		.eq('id', customerId)
		.maybeSingle();

	if (lookupError || !customer) {
		return {
			ok: false,
			error: lookupError?.message ?? 'Customer not found for Maropost sync.'
		};
	}

	if (!forceCheck && customer.maropost_linked && customer.maropost_sync_status === 'synced') {
		return {
			ok: true,
			skipped: true,
			maropostCustomerId: customer.maropost_customer_id
		};
	}

	const trimmedUsername = customer.username.trim();
	if (!trimmedUsername) {
		return {
			ok: false,
			error: 'Customer username is required for Maropost sync.'
		};
	}

	if (!getMaropostConfig().isConfigured) {
		return {
			ok: false,
			error:
				'Maropost API credentials are not configured. Configure them in Settings -> Neto Maropost connection.'
		};
	}

	try {
		const lookup = await getMaropostCustomers(
			{
				Username: [trimmedUsername],
				Limit: 1,
				OutputSelector: ['ID', 'Username']
			},
			{ fetch: fetchFn }
		);
		const matched = lookup.Customer.find(
			(item) =>
				typeof item.Username === 'string' &&
				item.Username.trim().toLowerCase() === trimmedUsername.toLowerCase()
		);

		if (matched) {
			const matchedId =
				matched.ID !== undefined && matched.ID !== null
					? String(matched.ID).trim() || customer.maropost_customer_id
					: customer.maropost_customer_id;

			await supabase
				.from('customers')
				.update({
					maropost_linked: true,
					maropost_sync_status: 'synced',
					maropost_last_synced_at: new Date().toISOString(),
					maropost_sync_error: null,
					maropost_customer_id: matchedId
				})
				.eq('id', customerId);

			return {
				ok: true,
				maropostCustomerId: matchedId
			};
		}
	} catch (err) {
		const errorMessage = (
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to check customer in Maropost.'
		).slice(0, 1000);

		await supabase
			.from('customers')
			.update({
				maropost_sync_status: 'failed',
				maropost_sync_error: errorMessage
			})
			.eq('id', customerId);

		return { ok: false, error: errorMessage };
	}

	return syncCustomerToMaropost({
		supabase,
		fetch: fetchFn,
		customerId,
		mode: 'opt_in',
		plaintextPassword,
		forceAdd: true
	});
}

export async function lookupMaropostCustomers(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	mode: MaropostLookupMode;
	query: string;
}): Promise<MaropostLookupCustomerItem[]> {
	const { supabase, fetch: fetchFn, mode, query } = params;
	const trimmed = query.trim();
	if (!trimmed) return [];

	const filter: MaropostGetCustomerFilter = {
		Limit: 15,
		OutputSelector: [...MAROPOST_CUSTOMER_OUTPUT_SELECTOR]
	};

	if (mode === 'username') {
		filter.Username = [trimmed];
	} else if (mode === 'email') {
		filter.Email = [trimmed];
	} else {
		filter.Company = [trimmed];
	}

	const response = await getMaropostCustomers(filter, { fetch: fetchFn });
	const records = response.Customer ?? [];

	const usernames = records
		.map((rec) => (typeof rec.Username === 'string' ? rec.Username.trim() : ''))
		.filter(Boolean);

	const localByUsername = new Map<
		string,
		{ id: number; maropost_sync_status: MaropostSyncStatus }
	>();

	if (usernames.length > 0) {
		const orFilter = usernames
			.map((u) => `username.ilike.${u.replace(/[,()*%\\]/g, '')}`)
			.filter(Boolean)
			.join(',');

		if (orFilter) {
			const { data: localRows } = await supabase
				.from('customers')
				.select('id, username, maropost_sync_status')
				.or(orFilter);

			for (const row of localRows ?? []) {
				localByUsername.set(row.username.toLowerCase(), {
					id: row.id,
					maropost_sync_status: row.maropost_sync_status as MaropostSyncStatus
				});
			}
		}
	}

	return records
		.map((rec): MaropostLookupCustomerItem | null => {
			const username = typeof rec.Username === 'string' ? rec.Username.trim() : '';
			if (!username) return null;

			const billing = unwrapAddress(rec.BillingAddress);
			const localMatch = localByUsername.get(username.toLowerCase()) ?? null;

			return {
				maropostId:
					rec.ID !== undefined && rec.ID !== null ? String(rec.ID).trim() || null : null,
				username,
				company: cleanOptionalText(billing?.BillCompany),
				firstName: cleanOptionalText(billing?.BillFirstName),
				lastName: cleanOptionalText(billing?.BillLastName),
				email: cleanOptionalText(rec.EmailAddress),
				phone: cleanOptionalText(billing?.BillPhone),
				userGroup: cleanOptionalText(rec.UserGroup),
				active: parseMaropostBool(rec.Active, true),
				billingCity: cleanOptionalText(billing?.BillCity),
				billingState: cleanOptionalText(billing?.BillState),
				billingCountry: billing?.BillCountry
					? iso2ToCountryName(billing.BillCountry)
					: null,
				dateAdded: cleanOptionalText(rec.DateAdded),
				localCustomerId: localMatch ? localMatch.id : null,
				localSyncStatus: localMatch ? localMatch.maropost_sync_status : null
			};
		})
		.filter((item): item is MaropostLookupCustomerItem => item !== null);
}

function hasShippingContent(shipping: MaropostShippingAddress | null): boolean {
	if (!shipping) return false;
	return Boolean(
		cleanOptionalText(shipping.ShipTitle) ||
			cleanOptionalText(shipping.ShipFirstName) ||
			cleanOptionalText(shipping.ShipLastName) ||
			cleanOptionalText(shipping.ShipCompany) ||
			cleanOptionalText(shipping.ShipStreetLine1) ||
			cleanOptionalText(shipping.ShipCity) ||
			cleanOptionalText(shipping.ShipPostCode)
	);
}

function parseMaropostDiscount(value: unknown): number {
	const num = typeof value === 'number' ? value : Number(String(value ?? '').trim());
	if (!Number.isFinite(num) || num < 0) return 0;
	if (num > 100) return 100;
	return Math.round(num * 100) / 100;
}

function pickBestEmailFallbackRecord(
	records: MaropostCustomerRecord[],
	targetEmail: string,
	targetUsername: string
): MaropostCustomerRecord | undefined {
	if (records.length === 0) return undefined;

	const emailLower = targetEmail.toLowerCase();
	const exactEmailMatches = records.filter(
		(item) =>
			typeof item.EmailAddress === 'string' &&
			item.EmailAddress.trim().toLowerCase() === emailLower
	);
	const candidates = exactEmailMatches.length > 0 ? exactEmailMatches : records;

	const targetUserLower = targetUsername.toLowerCase();
	if (targetUserLower) {
		const prefixMatch = candidates.find((item) => {
			if (typeof item.Username !== 'string') return false;
			const candidateLower = item.Username.trim().toLowerCase();
			return (
				candidateLower.length > 0 &&
				(targetUserLower.startsWith(candidateLower) || candidateLower.startsWith(targetUserLower))
			);
		});
		if (prefixMatch) return prefixMatch;
	}

	return candidates[0];
}

export async function importOrRefreshMaropostCustomer(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	userId: string;
	username: string;
	fallbackEmail?: string | null;
	localCustomerId?: number | null;
}): Promise<MaropostImportResult> {
	const { supabase, fetch: fetchFn, userId, username, fallbackEmail, localCustomerId } = params;
	const targetUsername = username.trim();
	const targetEmail = typeof fallbackEmail === 'string' ? fallbackEmail.trim() : '';

	if (!targetUsername && !targetEmail) {
		return { ok: false, status: 400, error: 'Username or email is required.' };
	}

	let record: MaropostCustomerRecord | undefined;
	let usernameLookupError: string | null = null;

	if (targetUsername) {
		try {
			const response = await getMaropostCustomers(
				{
					Username: [targetUsername],
					Limit: 1,
					OutputSelector: [...MAROPOST_CUSTOMER_OUTPUT_SELECTOR]
				},
				{ fetch: fetchFn }
			);
			record =
				response.Customer.find(
					(item) =>
						typeof item.Username === 'string' &&
						item.Username.trim().toLowerCase() === targetUsername.toLowerCase()
				) ?? response.Customer[0];
		} catch (err) {
			usernameLookupError =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: 'Failed to fetch customer from Maropost.';
		}
	}

	if (!record && targetEmail) {
		try {
			const emailResponse = await getMaropostCustomers(
				{
					Email: [targetEmail],
					Limit: 5,
					OutputSelector: [...MAROPOST_CUSTOMER_OUTPUT_SELECTOR]
				},
				{ fetch: fetchFn }
			);
			record = pickBestEmailFallbackRecord(
				emailResponse.Customer,
				targetEmail,
				targetUsername
			);
		} catch (err) {
			const message =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: 'Failed to fetch customer from Maropost.';
			return { ok: false, status: 502, error: message };
		}
	}

	if (!record) {
		if (usernameLookupError) {
			return { ok: false, status: 502, error: usernameLookupError };
		}
		return { ok: false, status: 404, error: 'Customer not found in Maropost.' };
	}

	const mpUsername = cleanOptionalText(record.Username);
	if (!mpUsername) {
		return {
			ok: false,
			status: 422,
			error: 'Maropost returned a customer without a username.'
		};
	}
	if (mpUsername.length > CUSTOMER_FIELD_LIMITS.username) {
		return {
			ok: false,
			status: 422,
			error: `Maropost username exceeds ${CUSTOMER_FIELD_LIMITS.username} characters.`
		};
	}

	const mpEmail = cleanOptionalText(record.EmailAddress, CUSTOMER_FIELD_LIMITS.email);
	if (!mpEmail) {
		return {
			ok: false,
			status: 422,
			error: 'Cannot import customer: Maropost record does not have an email address.'
		};
	}

	const billing = unwrapAddress(record.BillingAddress);
	const shipping = unwrapAddress(record.ShippingAddress);
	const maropostId =
		record.ID !== undefined && record.ID !== null ? String(record.ID).trim() || null : null;
	const nowIso = new Date().toISOString();

	const mappedCustomerFields = {
		username: mpUsername,
		company: cleanOptionalText(billing?.BillCompany, CUSTOMER_FIELD_LIMITS.company),
		first_name: cleanOptionalText(billing?.BillFirstName, CUSTOMER_FIELD_LIMITS.first_name),
		last_name: cleanOptionalText(billing?.BillLastName, CUSTOMER_FIELD_LIMITS.last_name),
		email: mpEmail,
		secondary_emails: cleanOptionalText(
			record.SecondaryEmailAddress,
			CUSTOMER_FIELD_LIMITS.secondary_emails
		),
		phone: cleanOptionalText(billing?.BillPhone, CUSTOMER_FIELD_LIMITS.phone),
		fax: cleanOptionalText(billing?.BillFax, CUSTOMER_FIELD_LIMITS.fax),
		abn_acn: cleanOptionalText(record.ABN, CUSTOMER_FIELD_LIMITS.abn_acn),
		user_group: cleanOptionalText(record.UserGroup) ?? 'List Price',
		internal_note: cleanOptionalText(record.InternalNotes),
		billing_street_address: cleanOptionalText(
			billing?.BillStreetLine1,
			CUSTOMER_FIELD_LIMITS.billing_street_address
		),
		billing_street_address_2: cleanOptionalText(
			billing?.BillStreetLine2,
			CUSTOMER_FIELD_LIMITS.billing_street_address_2
		),
		billing_country: iso2ToCountryName(billing?.BillCountry),
		billing_postal_code: cleanOptionalText(
			billing?.BillPostCode,
			CUSTOMER_FIELD_LIMITS.billing_postal_code
		),
		billing_suburb_city: cleanOptionalText(
			billing?.BillCity,
			CUSTOMER_FIELD_LIMITS.billing_suburb_city
		),
		billing_state: cleanOptionalText(billing?.BillState, CUSTOMER_FIELD_LIMITS.billing_state),
		default_document_template: cleanOptionalText(record.DefaultDocumentTemplate) ?? 'Default',
		default_invoice_terms: cleanOptionalText(record.DefaultInvoiceTerms) ?? 'Due On Invoice',
		default_discount_percentage: parseMaropostDiscount(record.DefaultDiscounts),
		is_active: parseMaropostBool(record.Active, true),
		maropost_customer_id: maropostId,
		maropost_linked: true,
		maropost_sync_status: 'synced' as const,
		maropost_last_synced_at: nowIso,
		maropost_sync_error: null
	};

	const safeUsernamePattern = escapeLikeLiteral(mpUsername);
	let existingCustomer: { id: number; default_shipping_address_id: number | null } | null = null;

	if (typeof localCustomerId === 'number' && Number.isInteger(localCustomerId) && localCustomerId > 0) {
		const { data: targetRow } = await supabase
			.from('customers')
			.select('id, default_shipping_address_id')
			.eq('id', localCustomerId)
			.maybeSingle();

		if (targetRow) {
			const { data: conflictingRow } = await supabase
				.from('customers')
				.select('id')
				.neq('id', localCustomerId)
				.ilike('username', safeUsernamePattern)
				.maybeSingle();

			if (conflictingRow) {
				return {
					ok: false,
					status: 409,
					error: `Cannot update username to "@${mpUsername}" because another local customer already uses it.`
				};
			}

			existingCustomer = targetRow;
		}
	}

	if (!existingCustomer) {
		const { data: existingByUsername } = await supabase
			.from('customers')
			.select('id, default_shipping_address_id')
			.ilike('username', safeUsernamePattern)
			.maybeSingle();

		existingCustomer = existingByUsername;
		if (!existingCustomer && maropostId) {
			const { data: existingById } = await supabase
				.from('customers')
				.select('id, default_shipping_address_id')
				.eq('maropost_customer_id', maropostId)
				.maybeSingle();
			existingCustomer = existingById;
		}
	}

	let customerId: number;
	let resultMode: 'imported' | 'refreshed';

	if (existingCustomer) {
		const { error: updateError } = await supabase
			.from('customers')
			.update(mappedCustomerFields)
			.eq('id', existingCustomer.id);

		if (updateError) {
			if (updateError.code === '23505') {
				return {
					ok: false,
					status: 409,
					error: `Cannot update username to "@${mpUsername}" because another local customer already uses it.`
				};
			}
			return { ok: false, status: 500, error: updateError.message };
		}

		customerId = existingCustomer.id;
		resultMode = 'refreshed';
	} else {
		const { data: inserted, error: insertError } = await supabase
			.from('customers')
			.insert({
				...mappedCustomerFields,
				default_shipping_address_id: null,
				created_by: userId
			})
			.select('id')
			.single();

		if (insertError || !inserted) {
			return {
				ok: false,
				status: 500,
				error: insertError?.message ?? 'Failed to insert imported customer.'
			};
		}

		customerId = inserted.id;
		resultMode = 'imported';
	}

	if (hasShippingContent(shipping) && shipping) {
		const contactName =
			[cleanOptionalText(shipping.ShipFirstName), cleanOptionalText(shipping.ShipLastName)]
				.filter(Boolean)
				.join(' ')
				.trim()
				.slice(0, CUSTOMER_FIELD_LIMITS.shipping_contact_name) ||
			cleanOptionalText(shipping.ShipCompany, CUSTOMER_FIELD_LIMITS.shipping_contact_name) ||
			mappedCustomerFields.company ||
			mpUsername;

		const shippingRowPayload = {
			title:
				cleanOptionalText(shipping.ShipTitle, CUSTOMER_FIELD_LIMITS.shipping_title) ??
				'Primary Shipping',
			contact_name: contactName,
			street_address: cleanOptionalText(
				shipping.ShipStreetLine1,
				CUSTOMER_FIELD_LIMITS.shipping_street_address
			),
			street_address_2: cleanOptionalText(
				shipping.ShipStreetLine2,
				CUSTOMER_FIELD_LIMITS.shipping_street_address_2
			),
			suburb_city: cleanOptionalText(
				shipping.ShipCity,
				CUSTOMER_FIELD_LIMITS.shipping_suburb_city
			),
			state: cleanOptionalText(shipping.ShipState, CUSTOMER_FIELD_LIMITS.shipping_state),
			postal_code: cleanOptionalText(
				shipping.ShipPostCode,
				CUSTOMER_FIELD_LIMITS.shipping_postal_code
			),
			country: iso2ToCountryName(shipping.ShipCountry),
			phone: cleanOptionalText(shipping.ShipPhone, CUSTOMER_FIELD_LIMITS.shipping_phone),
			fax: cleanOptionalText(shipping.ShipFax, CUSTOMER_FIELD_LIMITS.shipping_fax),
			status: 'active' as const
		};

		if (existingCustomer?.default_shipping_address_id) {
			await supabase
				.from('customer_shipping_addresses')
				.update(shippingRowPayload)
				.eq('id', existingCustomer.default_shipping_address_id)
				.eq('customer_id', customerId);
		} else {
			const { data: insertedAddr } = await supabase
				.from('customer_shipping_addresses')
				.insert({
					customer_id: customerId,
					...shippingRowPayload
				})
				.select('id')
				.single();

			if (insertedAddr) {
				await supabase
					.from('customers')
					.update({ default_shipping_address_id: insertedAddr.id })
					.eq('id', customerId);
			}
		}
	}

	return {
		ok: true,
		customerId,
		mode: resultMode,
		username: mpUsername
	};
}

export type {
	CustomerAvailabilityMatch,
	CustomerAvailabilityResult,
	CustomerFieldAvailability
};

const CHECK_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeLikeLiteral(value: string): string {
	return value.replace(/[\\%_]/g, '\\$&');
}

function formatMaropostRecordDisplayName(record: MaropostCustomerRecord, username: string): string {
	const billing = unwrapAddress(record.BillingAddress);
	return formatCustomerDisplayName({
		company: cleanOptionalText(billing?.BillCompany),
		first_name: cleanOptionalText(billing?.BillFirstName),
		last_name: cleanOptionalText(billing?.BillLastName),
		username
	});
}

async function checkSingleFieldAvailability(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	kind: 'username' | 'email';
	value: string;
	isMaropostConfigured: boolean;
}): Promise<CustomerFieldAvailability> {
	const { supabase, fetch: fetchFn, kind, value, isMaropostConfigured } = params;
	const escaped = escapeLikeLiteral(value);

	const localPromise = supabase
		.from('customers')
		.select('id, username, company, first_name, last_name, email, is_active')
		.ilike(kind, escaped)
		.limit(5);

	const maropostPromise = isMaropostConfigured
		? getMaropostCustomers(
				{
					...(kind === 'username' ? { Username: [value] } : { Email: [value] }),
					Limit: 5,
					OutputSelector: ['ID', 'Username', 'EmailAddress', 'Active', 'BillingAddress']
				},
				{ fetch: fetchFn }
			)
				.then((res) => ({ ok: true as const, records: res.Customer ?? [] }))
				.catch((err: unknown) => ({
					ok: false as const,
					error:
						err instanceof MaropostApiError || err instanceof Error
							? err.message
							: 'Failed to query Maropost.'
				}))
		: Promise.resolve({ ok: true as const, records: [] as MaropostCustomerRecord[] });

	const [localRes, maropostRes] = await Promise.all([localPromise, maropostPromise]);

	const localMatches: CustomerAvailabilityMatch[] = (localRes.data ?? []).map((row) => ({
		source: 'local',
		localCustomerId: row.id,
		maropostId: null,
		username: row.username,
		email: row.email,
		displayName: formatCustomerDisplayName({
			company: row.company,
			first_name: row.first_name,
			last_name: row.last_name,
			username: row.username
		}),
		active: Boolean(row.is_active)
	}));

	const localIdByUsername = new Map<string, number>();
	for (const localMatch of localMatches) {
		localIdByUsername.set(localMatch.username.toLowerCase(), localMatch.localCustomerId!);
	}

	let maropostError: string | null = null;
	let maropostMatches: CustomerAvailabilityMatch[] = [];

	if (!maropostRes.ok) {
		maropostError = maropostRes.error;
	} else {
		const targetLower = value.toLowerCase();
		maropostMatches = maropostRes.records
			.map((rec): CustomerAvailabilityMatch | null => {
				const recUsername = cleanOptionalText(rec.Username);
				const recEmail = cleanOptionalText(rec.EmailAddress);
				if (!recUsername) return null;
				if (kind === 'username' && recUsername.toLowerCase() !== targetLower) {
					return null;
				}
				if (kind === 'email' && (!recEmail || recEmail.toLowerCase() !== targetLower)) {
					return null;
				}
				return {
					source: 'maropost',
					localCustomerId: localIdByUsername.get(recUsername.toLowerCase()) ?? null,
					maropostId:
						rec.ID !== undefined && rec.ID !== null ? String(rec.ID).trim() || null : null,
					username: recUsername,
					email: recEmail,
					displayName: formatMaropostRecordDisplayName(rec, recUsername),
					active: parseMaropostBool(rec.Active, true)
				};
			})
			.filter((item): item is CustomerAvailabilityMatch => item !== null);
	}

	return {
		value,
		existsInMaropost: maropostMatches.length > 0,
		existsLocally: localMatches.length > 0,
		maropostMatches,
		localMatches,
		maropostError
	};
}

export async function checkCustomerAvailability(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	username?: string | null;
	email?: string | null;
}): Promise<CustomerAvailabilityResult> {
	const { supabase, fetch: fetchFn, username, email } = params;
	const isMaropostConfigured = getMaropostConfig().isConfigured;

	const trimmedUsername = typeof username === 'string' ? username.trim() : '';
	const trimmedEmail = typeof email === 'string' ? email.trim() : '';

	const shouldCheckUsername =
		trimmedUsername.length > 0 &&
		!/\s/.test(trimmedUsername) &&
		trimmedUsername.length <= CUSTOMER_FIELD_LIMITS.username;
	const shouldCheckEmail =
		trimmedEmail.length > 0 &&
		trimmedEmail.length <= CUSTOMER_FIELD_LIMITS.email &&
		CHECK_EMAIL_PATTERN.test(trimmedEmail);

	const [usernameResult, emailResult] = await Promise.all([
		shouldCheckUsername
			? checkSingleFieldAvailability({
					supabase,
					fetch: fetchFn,
					kind: 'username',
					value: trimmedUsername,
					isMaropostConfigured
				})
			: Promise.resolve(null),
		shouldCheckEmail
			? checkSingleFieldAvailability({
					supabase,
					fetch: fetchFn,
					kind: 'email',
					value: trimmedEmail,
					isMaropostConfigured
				})
			: Promise.resolve(null)
	]);

	return {
		isMaropostConfigured,
		username: usernameResult,
		email: emailResult
	};
}

export async function checkInlineCustomerUsernameConflict(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	username: string;
}): Promise<{ error: string; fieldError: string } | null> {
	const { supabase, fetch: fetchFn, username } = params;
	const result = await checkCustomerAvailability({
		supabase,
		fetch: fetchFn,
		username,
		email: null
	});

	if (result.username?.maropostError) {
		console.warn(
			'[orders] Maropost username availability check failed on submit:',
			result.username.maropostError
		);
	}

	return formatUsernameConflictError(result.username);
}
