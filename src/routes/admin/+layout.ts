import { createBrowserClient, isBrowser } from '@supabase/ssr';
import type { Database } from '#lib/database.types.ts';
import { getSupabaseConfig } from '#lib/supabase/config.ts';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ data, depends, fetch }) => {
	depends('supabase:auth');

	const { url, key, isConfigured } = getSupabaseConfig();
	const supabase =
		isBrowser() && data.supabaseConfigured && isConfigured
			? createBrowserClient<Database>(url, key, {
					global: {
						fetch
					}
				})
			: null;

	return {
		...data,
		supabase
	};
};
