import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { SUPABASE_SECRET_KEY, SUPABASE_SERVICE_ROLE_KEY } from '$app/env/private';
import { PUBLIC_SUPABASE_URL } from '$app/env/public';
import type { Database } from '#lib/database.types.ts';

export const USER_DEACTIVATE_BAN_DURATION = '876000h';

const LIST_USERS_PER_PAGE = 1000;
const LIST_USERS_MAX_PAGES = 20;

export function isUserBanned(bannedUntil: string | null | undefined): boolean {
	if (!bannedUntil) return false;
	const timestamp = Date.parse(bannedUntil);
	return Number.isFinite(timestamp) && timestamp > Date.now();
}

export function getSupabaseAdminClient(): SupabaseClient<Database> | null {
	const url = (PUBLIC_SUPABASE_URL ?? '').trim();
	const key = (SUPABASE_SECRET_KEY || SUPABASE_SERVICE_ROLE_KEY || '').trim();

	if (!url || !key) {
		return null;
	}

	return createClient<Database>(url, key, {
		auth: {
			autoRefreshToken: false,
			persistSession: false
		}
	});
}

export async function listAllAuthUsers(
	adminClient: SupabaseClient<Database>
): Promise<{ users: User[]; error: string | null }> {
	const users: User[] = [];

	for (let page = 1; page <= LIST_USERS_MAX_PAGES; page++) {
		const { data, error } = await adminClient.auth.admin.listUsers({
			page,
			perPage: LIST_USERS_PER_PAGE
		});

		if (error) {
			return { users: [], error: error.message };
		}

		const batch = data?.users ?? [];
		users.push(...batch);

		if (batch.length < LIST_USERS_PER_PAGE) {
			break;
		}
	}

	return { users, error: null };
}
