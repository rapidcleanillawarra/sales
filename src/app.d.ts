import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import type { AppRole } from '#lib/auth/rbac.ts';
import type { Database } from '#lib/database.types.ts';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			supabase: SupabaseClient<Database> | null;
			safeGetSession: () => Promise<{
				session: Session | null;
				user: User | null;
				role: AppRole | null;
				deactivated?: boolean;
			}>;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
