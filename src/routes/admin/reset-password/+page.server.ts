import { fail, redirect } from '@sveltejs/kit';
import { CUSTOMER_HOME_PATH, canAccessAdmin, isCustomer } from '#lib/auth/rbac.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const { session, user, role } = await locals.safeGetSession();

	if (!session || !user) {
		redirect(303, '/admin/login');
	}

	return {
		email: user.email ?? '',
		hasAdminAccess: canAccessAdmin(role)
	};
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const { session, user, role } = await locals.safeGetSession();

		if (!session || !user || !locals.supabase) {
			redirect(303, '/admin/login');
		}

		const formData = await request.formData();
		const password = String(formData.get('password') ?? '');
		const confirmPassword = String(formData.get('confirmPassword') ?? '');

		if (password.length < 8) {
			return fail(400, {
				error: 'Password must be at least 8 characters long.'
			});
		}

		if (password.length > 128) {
			return fail(400, {
				error: 'Password cannot exceed 128 characters.'
			});
		}

		if (password !== confirmPassword) {
			return fail(400, {
				error: 'Passwords do not match.'
			});
		}

		const { error } = await locals.supabase.auth.updateUser({ password });
		if (error) {
			return fail(400, {
				error: error.message
			});
		}

		if (canAccessAdmin(role)) {
			redirect(303, '/admin');
		}

		if (isCustomer(role)) {
			redirect(303, CUSTOMER_HOME_PATH);
		}

		await locals.supabase.auth.signOut();
		redirect(303, '/admin/login?reset=success');
	}
};
