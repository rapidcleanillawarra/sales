import { redirect } from '@sveltejs/kit';
import { requireRole } from '#lib/server/auth.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	redirect(303, '/admin/settings/company-profile');
};
