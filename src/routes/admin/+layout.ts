import { createBrowserClient, isBrowser } from '@supabase/ssr';
import { getSupabaseConfig } from '#lib/supabase/config.ts';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ data, depends, fetch }) => {
	depends('supabase:auth');

	const { url, key, isConfigured } = getSupabaseConfig();
	const supabase =
		isBrowser() && data.supabaseConfigured && isConfigured
			? createBrowserClient(url, key, {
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
