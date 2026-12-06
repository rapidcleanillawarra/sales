import { fail, redirect } from '@sveltejs/kit';
import { MAROPOST_USERNAME_MAX_LENGTH } from '#lib/customers/constants.ts';
import { parseAndValidateCustomerForm } from '#lib/customers/validation.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { syncCustomerToMaropost } from '#lib/server/customer-maropost.ts';
import { createCustomerWithAddresses, loadAccountManagers } from '#lib/server/customers.ts';
import { getMaropostConfig } from '#lib/server/maropost.ts';
import type { Actions, PageServerLoad } from './$types';

function getSafeReturnTo(raw: string | null): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed.startsWith('/admin/orders') || trimmed.startsWith('//')) {
		return null;
	}
	return trimmed;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const { user } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const [accountManagers] = await Promise.all([loadAccountManagers(supabase)]);
	const returnTo = getSafeReturnTo(url.searchParams.get('returnTo'));
	const defaultAccountManagerId = accountManagers.some((manager) => manager.id === user.id)
		? user.id
		: '';

	return {
		accountManagers,
		defaultAccountManagerId,
		returnTo,
		isMaropostConfigured: getMaropostConfig().isConfigured
	};
};

export const actions: Actions = {
	default: async ({ request, locals, url, fetch }) => {
		const { user } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const validated = parseAndValidateCustomerForm(formData, {
			maxUsernameLength: MAROPOST_USERNAME_MAX_LENGTH
		});

		if (!validated.ok) {
			return fail(400, {
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: validated.values
			});
		}

		const result = await createCustomerWithAddresses(supabase, user.id, validated.data, {
			initialSyncStatus: 'pending'
		});

		if (!result.ok) {
			return fail(result.status, {
				error: result.error,
				fieldErrors: result.fieldErrors ?? {},
				values: validated.values
			});
		}

		const syncResult = await syncCustomerToMaropost({
			supabase,
			fetch,
			customerId: result.customerId,
			mode: 'create',
			plaintextPassword: validated.data.password
		});

		const returnTo = getSafeReturnTo(url.searchParams.get('returnTo'));
		if (returnTo) {
			const separator = returnTo.includes('?') ? '&' : '?';
			redirect(303, `${returnTo}${separator}customerId=${result.customerId}`);
		}

		redirect(
			303,
			`/admin/customers/${result.customerId}?created=1&maropost=${syncResult.ok ? 'synced' : 'failed'}`
		);
	}
};
