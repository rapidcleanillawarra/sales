import {
	PUBLIC_SUPABASE_ANON_KEY,
	PUBLIC_SUPABASE_PUBLISHABLE_KEY,
	PUBLIC_SUPABASE_URL
} from '$app/env/public';

export interface SupabaseConfig {
	url: string;
	key: string;
	isConfigured: boolean;
}

export function getSupabaseConfig(): SupabaseConfig {
	const url = PUBLIC_SUPABASE_URL ?? '';
	const key = PUBLIC_SUPABASE_ANON_KEY || PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';

	return {
		url,
		key,
		isConfigured: Boolean(url && key)
	};
}
