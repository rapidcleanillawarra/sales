import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountManagerOption, MaropostSyncStatus } from '#lib/customers/constants.ts';
import type { ValidatedCustomerPayload } from '#lib/customers/validation.ts';
import type { Database } from '#lib/database.types.ts';
import { hashCustomerPassword } from './password.ts';

export async function loadAccountManagers(
	supabase: SupabaseClient<Database>
): Promise<AccountManagerOption[]> {
	const { data, error } = await supabase.rpc('list_account_managers');

	if (error || !data) {
		return [];
	}

	return data.map((row) => ({
		id: row.id,
		email: row.email,
		full_name: row.full_name,
		role: row.role
	}));
}

export function formatAccountManagerLabel(manager: {
	full_name: string | null;
	email: string;
}): string {
	return manager.full_name?.trim() ? `${manager.full_name.trim()} (${manager.email})` : manager.email;
}

export function sanitizeSearchQuery(raw: string): string {
	return raw.replace(/[,()*%\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildCustomerWriteFields(payload: ValidatedCustomerPayload) {
	return {
		username: payload.username,
		company: payload.company,
		first_name: payload.first_name,
		middle_name: payload.middle_name,
		last_name: payload.last_name,
		email: payload.email,
		secondary_emails: payload.secondary_emails,
		phone: payload.phone,
		fax: payload.fax,
		abn_acn: payload.abn_acn,
		user_group: payload.user_group,
		account_manager_id: payload.account_manager_id,
		internal_note: payload.internal_note,
		billing_street_address: payload.billing_street_address,
		billing_street_address_2: payload.billing_street_address_2,
		billing_country: payload.billing_country,
		billing_postal_code: payload.billing_postal_code,
		billing_suburb_city: payload.billing_suburb_city,
		billing_state: payload.billing_state,
		default_document_template: payload.default_document_template,
		default_invoice_terms: payload.default_invoice_terms,
		default_discount_percentage: payload.default_discount_percentage
	};
}

export type CustomerMutationResult =
	| { ok: true; customerId: number }
	| { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

export async function createCustomerWithAddresses(
	supabase: SupabaseClient<Database>,
	userId: string,
	payload: ValidatedCustomerPayload,
	options?: { initialSyncStatus?: MaropostSyncStatus }
): Promise<CustomerMutationResult> {
	const { data: createdCustomer, error: insertError } = await supabase
		.from('customers')
		.insert({
			...buildCustomerWriteFields(payload),
			default_shipping_address_id: null,
			created_by: userId,
			maropost_sync_status: options?.initialSyncStatus ?? 'local_only'
		})
		.select('id')
		.single();

	if (insertError) {
		if (insertError.code === '23505') {
			return {
				ok: false,
				status: 400,
				error: 'A customer with this username already exists.',
				fieldErrors: { username: 'This username is already in use.' }
			};
		}
		return {
			ok: false,
			status: 500,
			error: insertError.message
		};
	}

	const customerId = createdCustomer.id;
	const keyToDbId = new Map<string, number>();

	if (payload.shippingAddresses.length > 0) {
		const { data: insertedAddresses, error: addrError } = await supabase
			.from('customer_shipping_addresses')
			.insert(
				payload.shippingAddresses.map((addr) => ({
					customer_id: customerId,
					title: addr.title,
					contact_name: addr.contact_name,
					street_address: addr.street_address,
					street_address_2: addr.street_address_2,
					suburb_city: addr.suburb_city,
					state: addr.state,
					postal_code: addr.postal_code,
					country: addr.country,
					phone: addr.phone,
					fax: addr.fax,
					status: addr.status
				}))
			)
			.select('id');

		if (addrError) {
			return {
				ok: false,
				status: 500,
				error: `Customer created, but failed to save shipping addresses: ${addrError.message}`
			};
		}

		(insertedAddresses ?? []).forEach((row, index) => {
			const draft = payload.shippingAddresses[index];
			if (draft) {
				keyToDbId.set(draft.clientKey, row.id);
			}
		});
	}

	const defaultDbId = payload.defaultShippingAddressKey
		? keyToDbId.get(payload.defaultShippingAddressKey) ?? null
		: null;

	if (defaultDbId !== null) {
		const { error: defaultAddrError } = await supabase
			.from('customers')
			.update({ default_shipping_address_id: defaultDbId })
			.eq('id', customerId);

		if (defaultAddrError) {
			return {
				ok: false,
				status: 500,
				error: `Customer created, but failed to set default shipping address: ${defaultAddrError.message}`
			};
		}
	}

	if (payload.password) {
		const passwordHash = await hashCustomerPassword(payload.password);
		const { error: pwdError } = await supabase.rpc('set_customer_password_hash', {
			p_customer_id: customerId,
			p_password_hash: passwordHash
		});

		if (pwdError) {
			return {
				ok: false,
				status: 500,
				error: `Customer created, but failed to store password: ${pwdError.message}`
			};
		}
	}

	return { ok: true, customerId };
}

export async function updateCustomerWithAddresses(
	supabase: SupabaseClient<Database>,
	customerId: number,
	payload: ValidatedCustomerPayload
): Promise<CustomerMutationResult> {
	const { data: existingAddresses, error: existingError } = await supabase
		.from('customer_shipping_addresses')
		.select('id')
		.eq('customer_id', customerId);

	if (existingError) {
		return {
			ok: false,
			status: 500,
			error: existingError.message
		};
	}

	const existingIds = new Set((existingAddresses ?? []).map((row) => row.id));
	const keptIds = new Set(
		payload.shippingAddresses
			.map((addr) => addr.id)
			.filter((id): id is number => id !== null && existingIds.has(id))
	);
	const idsToDelete = [...existingIds].filter((id) => !keptIds.has(id));

	const { error: updateError } = await supabase
		.from('customers')
		.update({
			...buildCustomerWriteFields(payload),
			...(idsToDelete.length > 0 ? { default_shipping_address_id: null } : {})
		})
		.eq('id', customerId);

	if (updateError) {
		if (updateError.code === '23505') {
			return {
				ok: false,
				status: 400,
				error: 'A customer with this username already exists.',
				fieldErrors: { username: 'This username is already in use.' }
			};
		}
		return {
			ok: false,
			status: 500,
			error: updateError.message
		};
	}

	if (idsToDelete.length > 0) {
		const { error: deleteAddrError } = await supabase
			.from('customer_shipping_addresses')
			.delete()
			.eq('customer_id', customerId)
			.in('id', idsToDelete);

		if (deleteAddrError) {
			return {
				ok: false,
				status: 500,
				error: `Failed to remove deleted shipping addresses: ${deleteAddrError.message}`
			};
		}
	}

	const keyToDbId = new Map<string, number>();
	const toUpdate = payload.shippingAddresses.filter(
		(addr): addr is typeof addr & { id: number } => addr.id !== null && existingIds.has(addr.id)
	);
	const toInsert = payload.shippingAddresses.filter(
		(addr) => addr.id === null || !existingIds.has(addr.id)
	);

	for (const addr of toUpdate) {
		const { error: addrUpdateError } = await supabase
			.from('customer_shipping_addresses')
			.update({
				title: addr.title,
				contact_name: addr.contact_name,
				street_address: addr.street_address,
				street_address_2: addr.street_address_2,
				suburb_city: addr.suburb_city,
				state: addr.state,
				postal_code: addr.postal_code,
				country: addr.country,
				phone: addr.phone,
				fax: addr.fax,
				status: addr.status
			})
			.eq('id', addr.id)
			.eq('customer_id', customerId);

		if (addrUpdateError) {
			return {
				ok: false,
				status: 500,
				error: `Failed to update shipping address "${addr.title}": ${addrUpdateError.message}`
			};
		}

		keyToDbId.set(addr.clientKey, addr.id);
	}

	if (toInsert.length > 0) {
		const { data: insertedRows, error: addrInsertError } = await supabase
			.from('customer_shipping_addresses')
			.insert(
				toInsert.map((addr) => ({
					customer_id: customerId,
					title: addr.title,
					contact_name: addr.contact_name,
					street_address: addr.street_address,
					street_address_2: addr.street_address_2,
					suburb_city: addr.suburb_city,
					state: addr.state,
					postal_code: addr.postal_code,
					country: addr.country,
					phone: addr.phone,
					fax: addr.fax,
					status: addr.status
				}))
			)
			.select('id');

		if (addrInsertError) {
			return {
				ok: false,
				status: 500,
				error: `Failed to add new shipping addresses: ${addrInsertError.message}`
			};
		}

		(insertedRows ?? []).forEach((row, index) => {
			const draft = toInsert[index];
			if (draft) {
				keyToDbId.set(draft.clientKey, row.id);
			}
		});
	}

	const defaultDbId = payload.defaultShippingAddressKey
		? keyToDbId.get(payload.defaultShippingAddressKey) ?? null
		: null;

	const { error: defaultUpdateError } = await supabase
		.from('customers')
		.update({ default_shipping_address_id: defaultDbId })
		.eq('id', customerId);

	if (defaultUpdateError) {
		return {
			ok: false,
			status: 500,
			error: `Failed to update default shipping address: ${defaultUpdateError.message}`
		};
	}

	if (payload.password) {
		const passwordHash = await hashCustomerPassword(payload.password);
		const { error: pwdError } = await supabase.rpc('set_customer_password_hash', {
			p_customer_id: customerId,
			p_password_hash: passwordHash
		});

		if (pwdError) {
			return {
				ok: false,
				status: 500,
				error: `Customer updated, but failed to store password: ${pwdError.message}`
			};
		}
	}

	return { ok: true, customerId };
}
