import { fail, redirect } from '@sveltejs/kit';
import { parseAndValidateCustomerForm } from '#lib/customers/validation.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { createCustomerWithAddresses, loadAccountManagers } from '#lib/server/customers.ts';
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
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const [accountManagers] = await Promise.all([loadAccountManagers(supabase)]);
	const returnTo = getSafeReturnTo(url.searchParams.get('returnTo'));

	return {
		accountManagers,
		returnTo
	};
};

export const actions: Actions = {
	default: async ({ request, locals, url }) => {
		const { user } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const validated = parseAndValidateCustomerForm(formData);

		if (!validated.ok) {
			return fail(400, {
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: validated.values
			});
		}

		const result = await createCustomerWithAddresses(supabase, user.id, validated.data);

		if (!result.ok) {
			return fail(result.status, {
				error: result.error,
				fieldErrors: result.fieldErrors ?? {},
				values: validated.values
			});
		}

		const returnTo = getSafeReturnTo(url.searchParams.get('returnTo'));
		if (returnTo) {
			const separator = returnTo.includes('?') ? '&' : '?';
			redirect(303, `${returnTo}${separator}customerId=${result.customerId}`);
		}

		redirect(303, `/admin/customers/${result.customerId}?created=1`);
	}
};
