import { requireRole } from '#lib/server/auth.ts';
import {
	CUSTOMER_SYNC_PAGE_SIZE,
	getCustomerSyncStats,
	listRecentCustomerSyncRuns
} from '#lib/server/customer-sync.ts';
import { getMaropostConfig } from '#lib/server/maropost.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	const [stats, recentRuns] = await Promise.all([
		getCustomerSyncStats(supabase),
		listRecentCustomerSyncRuns(supabase, 10)
	]);

	return {
		isMaropostConfigured: getMaropostConfig().isConfigured,
		pageSize: CUSTOMER_SYNC_PAGE_SIZE,
		stats,
		recentRuns
	};
};
