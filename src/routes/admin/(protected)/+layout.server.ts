import { createDefaultCompanyProfile } from '#lib/company-profile.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { getCompanyProfile } from '#lib/server/company-profile.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	const { user, role } = await requireAdmin(locals, url);
	const companyProfile = await getCompanyProfile(locals.supabase).catch(() =>
		createDefaultCompanyProfile()
	);

	return {
		user,
		role,
		companyProfile
	};
};
