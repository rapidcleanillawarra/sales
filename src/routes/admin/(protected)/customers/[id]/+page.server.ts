import { error, fail, redirect } from '@sveltejs/kit';
import {
	formatCustomerDisplayName,
	type CustomerFormValues,
	type ShippingAddressDraft
} from '#lib/customers/constants.ts';
import { parseAndValidateCustomerForm } from '#lib/customers/validation.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { loadAccountManagers, updateCustomerWithAddresses } from '#lib/server/customers.ts';
import type { Actions, PageServerLoad } from './$types';

function parseCustomerId(raw: string): number | null {
	if (!/^\d+$/.test(raw)) return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export const load: PageServerLoad = async ({ locals, params, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const customerId = parseCustomerId(params.id);
	if (!customerId) {
		error(404, 'Customer not found.');
	}

	const [customerRes, addressesRes, accountManagers] = await Promise.all([
		supabase.from('customers').select('*').eq('id', customerId).maybeSingle(),
		supabase
			.from('customer_shipping_addresses')
			.select('*')
			.eq('customer_id', customerId)
			.order('id', { ascending: true }),
		loadAccountManagers(supabase)
	]);

	if (customerRes.error) {
		error(500, customerRes.error.message);
	}
	if (!customerRes.data) {
		error(404, 'Customer not found.');
	}
	if (addressesRes.error) {
		error(500, addressesRes.error.message);
	}

	const customer = customerRes.data;
	const shippingAddresses: ShippingAddressDraft[] = (addressesRes.data ?? []).map((addr) => ({
		clientKey: `db-${addr.id}`,
		id: addr.id,
		title: addr.title,
		contact_name: addr.contact_name,
		street_address: addr.street_address ?? '',
		street_address_2: addr.street_address_2 ?? '',
		suburb_city: addr.suburb_city ?? '',
		state: addr.state ?? '',
		postal_code: addr.postal_code ?? '',
		country: addr.country || 'Australia',
		phone: addr.phone ?? '',
		fax: addr.fax ?? '',
		status: addr.status === 'inactive' ? 'inactive' : 'active'
	}));

	const defaultKey =
		customer.default_shipping_address_id !== null
			? `db-${customer.default_shipping_address_id}`
			: '';
	const hasMatchingDefault = shippingAddresses.some((addr) => addr.clientKey === defaultKey);

	const initialValues: CustomerFormValues = {
		username: customer.username,
		password: '',
		company: customer.company ?? '',
		first_name: customer.first_name ?? '',
		middle_name: customer.middle_name ?? '',
		last_name: customer.last_name ?? '',
		email: customer.email,
		secondary_emails: customer.secondary_emails ?? '',
		phone: customer.phone ?? '',
		fax: customer.fax ?? '',
		abn_acn: customer.abn_acn ?? '',
		user_group: customer.user_group,
		account_manager_id: customer.account_manager_id ?? '',
		internal_note: customer.internal_note ?? '',
		billing_street_address: customer.billing_street_address ?? '',
		billing_street_address_2: customer.billing_street_address_2 ?? '',
		billing_country: customer.billing_country || 'Australia',
		billing_postal_code: customer.billing_postal_code ?? '',
		billing_suburb_city: customer.billing_suburb_city ?? '',
		billing_state: customer.billing_state ?? '',
		default_document_template: customer.default_document_template,
		default_invoice_terms: customer.default_invoice_terms,
		default_discount_percentage: Number(customer.default_discount_percentage ?? 0).toFixed(2),
		defaultShippingAddressKey: hasMatchingDefault ? defaultKey : '',
		shippingAddresses
	};

	return {
		customerId: customer.id,
		displayName: formatCustomerDisplayName(customer),
		username: customer.username,
		hasPassword: customer.has_password,
		createdAt: customer.created_at,
		updatedAt: customer.updated_at,
		initialValues,
		accountManagers,
		created: url.searchParams.get('created') === '1'
	};
};

export const actions: Actions = {
	update: async ({ request, locals, params, url }) => {
		await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const customerId = parseCustomerId(params.id);
		if (!customerId) {
			return fail(404, { error: 'Customer not found.' });
		}

		const formData = await request.formData();
		const validated = parseAndValidateCustomerForm(formData);

		if (!validated.ok) {
			return fail(400, {
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: validated.values
			});
		}

		const result = await updateCustomerWithAddresses(supabase, customerId, validated.data);

		if (!result.ok) {
			return fail(result.status, {
				error: result.error,
				fieldErrors: result.fieldErrors ?? {},
				values: validated.values
			});
		}

		return {
			success: true
		};
	},

	delete: async ({ locals, params, url }) => {
		await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const customerId = parseCustomerId(params.id);
		if (!customerId) {
			return fail(404, { error: 'Customer not found.' });
		}

		const { error: deleteError } = await supabase
			.from('customers')
			.delete()
			.eq('id', customerId);

		if (deleteError) {
			return fail(500, { error: deleteError.message });
		}

		redirect(303, '/admin/customers?deleted=1');
	}
};
