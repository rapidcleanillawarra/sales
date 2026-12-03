import type { SupabaseClient } from '@supabase/supabase-js';
import {
	CUSTOMER_FIELD_LIMITS,
	MAROPOST_EMAIL_MAX_LENGTH,
	MAROPOST_USERNAME_MAX_LENGTH,
	countryNameToIso2,
	iso2ToCountryName,
	type MaropostSyncStatus
} from '#lib/customers/constants.ts';
import type { Database } from '#lib/database.types.ts';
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
		DefaultDiscounts: Number(customer.default_discount_percentage ?? 0).toFixed(2),
		DefaultDocumentTemplate: customer.default_document_template,
		DefaultInvoiceTerms: customer.default_invoice_terms,
		InternalNotes: customer.internal_note ?? '',
		ABN: customer.abn_acn ?? '',
		Active: options.mode === 'add' ? true : Boolean(customer.is_active),
		UserGroup: customer.user_group,
		BillingAddress: billingAddress
	};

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
			ShipFirstName: firstName,
			ShipLastName: lastName,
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

export async function syncCustomerToMaropost(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	customerId: number;
	mode: CustomerSyncMode;
	plaintextPassword?: string | null;
}): Promise<CustomerMaropostSyncResult> {
	const { supabase, fetch: fetchFn, customerId, mode, plaintextPassword } = params;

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
	const isLinkedUpdate = customer.maropost_linked === true;

	try {
		const payload = buildMaropostCustomerPayload(customer, shippingAddress, {
			mode: isLinkedUpdate ? 'update' : 'add',
			plaintextPassword
		});

		if (isLinkedUpdate) {
			await updateMaropostCustomer(payload, { fetch: fetchFn });
		} else {
			await addMaropostCustomer(payload, { fetch: fetchFn });
		}

		let maropostCustomerId = customer.maropost_customer_id;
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

export async function importOrRefreshMaropostCustomer(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	userId: string;
	username: string;
}): Promise<MaropostImportResult> {
	const { supabase, fetch: fetchFn, userId, username } = params;
	const targetUsername = username.trim();

	if (!targetUsername) {
		return { ok: false, status: 400, error: 'Username is required.' };
	}

	let response;
	try {
		response = await getMaropostCustomers(
			{
				Username: [targetUsername],
				Limit: 1,
				OutputSelector: [...MAROPOST_CUSTOMER_OUTPUT_SELECTOR]
			},
			{ fetch: fetchFn }
		);
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to fetch customer from Maropost.';
		return { ok: false, status: 502, error: message };
	}

	const record: MaropostCustomerRecord | undefined =
		response.Customer.find(
			(item) =>
				typeof item.Username === 'string' &&
				item.Username.trim().toLowerCase() === targetUsername.toLowerCase()
		) ?? response.Customer[0];

	if (!record) {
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

	const safeUsernamePattern = mpUsername.replace(/[,()*%\\]/g, '');
	const { data: existingByUsername } = await supabase
		.from('customers')
		.select('id, default_shipping_address_id')
		.ilike('username', safeUsernamePattern)
		.maybeSingle();

	let existingCustomer = existingByUsername;
	if (!existingCustomer && maropostId) {
		const { data: existingById } = await supabase
			.from('customers')
			.select('id, default_shipping_address_id')
			.eq('maropost_customer_id', maropostId)
			.maybeSingle();
		existingCustomer = existingById;
	}

	let customerId: number;
	let resultMode: 'imported' | 'refreshed';

	if (existingCustomer) {
		const { error: updateError } = await supabase
			.from('customers')
			.update(mappedCustomerFields)
			.eq('id', existingCustomer.id);

		if (updateError) {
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
