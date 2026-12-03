import { getSupabaseConfig } from '#lib/supabase/config.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ depends, locals: { safeGetSession }, cookies }) => {
	depends('supabase:auth');
	const { session, user, role } = await safeGetSession();
	const { isConfigured } = getSupabaseConfig();

	return {
		session,
		user,
		role,
		supabaseConfigured: isConfigured,
		cookies: cookies.getAll()
	};
};
