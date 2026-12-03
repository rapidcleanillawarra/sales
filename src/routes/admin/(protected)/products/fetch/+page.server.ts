import { requireRole } from '#lib/server/auth.ts';
import { getMaropostConfig } from '#lib/server/maropost.ts';
import {
	PRODUCT_SYNC_PAGE_SIZE,
	getProductCatalogStats,
	listRecentProductSyncRuns
} from '#lib/server/products.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	const [stats, recentRuns] = await Promise.all([
		getProductCatalogStats(supabase),
		listRecentProductSyncRuns(supabase, 10)
	]);

	return {
		isMaropostConfigured: getMaropostConfig().isConfigured,
		pageSize: PRODUCT_SYNC_PAGE_SIZE,
		stats,
		recentRuns
	};
};
