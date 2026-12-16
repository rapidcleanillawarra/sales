import { getDefaultOrderHistoryDateRange } from '#lib/orders/history-batch-sync.ts';
import { requireRole } from '#lib/server/auth.ts';
import { getMaropostConfig } from '#lib/server/maropost.ts';
import {
	ORDER_HISTORY_SYNC_PAGE_SIZE,
	getOrderHistorySyncStats,
	listRecentOrderHistorySyncRuns
} from '#lib/server/order-history-sync.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	const [stats, recentRuns] = await Promise.all([
		getOrderHistorySyncStats(supabase),
		listRecentOrderHistorySyncRuns(supabase, 10)
	]);

	return {
		isMaropostConfigured: getMaropostConfig().isConfigured,
		pageSize: ORDER_HISTORY_SYNC_PAGE_SIZE,
		defaultDateRange: getDefaultOrderHistoryDateRange(),
		stats,
		recentRuns
	};
};
