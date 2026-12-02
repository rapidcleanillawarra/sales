import { fail, redirect } from '@sveltejs/kit';
import { parseAndValidateCustomerForm } from '#lib/customers/validation.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { createCustomerWithAddresses, loadAccountManagers } from '#lib/server/customers.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const accountManagers = await loadAccountManagers(supabase);

	return {
		accountManagers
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

		redirect(303, `/admin/customers/${result.customerId}?created=1`);
	}
};
