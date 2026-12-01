import { getSupabaseConfig } from '#lib/supabase/config.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals: { safeGetSession }, cookies }) => {
	const { session, user } = await safeGetSession();
	const { isConfigured } = getSupabaseConfig();

	return {
		session,
		user,
		supabaseConfigured: isConfigured,
		cookies: cookies.getAll()
	};
};
