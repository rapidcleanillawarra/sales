import { redirect } from '@sveltejs/kit';
import { getPostLoginRedirect, isCustomer } from '#lib/auth/rbac.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const { session, user, role, deactivated } = await locals.safeGetSession();

	if (!session || !user) {
		redirect(303, deactivated ? '/admin/login?error=account_deactivated' : '/admin/login');
	}

	if (!isCustomer(role)) {
		redirect(303, getPostLoginRedirect(role));
	}

	return {};
};
