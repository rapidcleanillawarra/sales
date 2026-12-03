import { fail, redirect } from '@sveltejs/kit';
import {
	applyCustomerToOrderFormValues,
	createEmptyOrderFormValues
} from '#lib/orders/constants.ts';
import { parseAndValidateOrderForm } from '#lib/orders/validation.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { createOrderWithLines, loadCustomerWithAddresses } from '#lib/server/orders.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const customerIdRaw = url.searchParams.get('customerId')?.trim() ?? '';
	let initialCustomer = null;
	let initialValues = createEmptyOrderFormValues();

	if (/^\d+$/.test(customerIdRaw)) {
		const customerId = Number.parseInt(customerIdRaw, 10);
		if (Number.isSafeInteger(customerId) && customerId > 0) {
			initialCustomer = await loadCustomerWithAddresses(supabase, customerId);
			if (initialCustomer) {
				initialValues = applyCustomerToOrderFormValues(initialValues, initialCustomer);
			}
		}
	}

	return {
		initialCustomer,
		initialValues
	};
};

export const actions: Actions = {
	default: async ({ request, locals, url }) => {
		const { user } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const validated = parseAndValidateOrderForm(formData);

		if (!validated.ok) {
			return fail(400, {
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: validated.values
			});
		}

		const result = await createOrderWithLines(supabase, user.id, validated.data);

		if (!result.ok) {
			return fail(result.status, {
				error: result.error,
				fieldErrors: result.fieldErrors ?? {},
				values: validated.values
			});
		}

		redirect(303, `/admin/orders/${result.orderId}?created=1`);
	}
};
