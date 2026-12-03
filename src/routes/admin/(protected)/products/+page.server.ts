import { requireRole } from '#lib/server/auth.ts';
import {
	getProductCatalogStats,
	listSyncedProducts,
	type ProductStatusFilter
} from '#lib/server/products.ts';
import type { PageServerLoad } from './$types';

const PAGE_SIZE = 50;

function parsePositivePage(raw: string | null): number {
	if (!raw || !/^\d+$/.test(raw)) return 1;
	const parsed = Number.parseInt(raw, 10);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

function parseStatusFilter(raw: string | null): ProductStatusFilter {
	if (raw === 'active' || raw === 'inactive') return raw;
	return 'all';
}

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	const q = url.searchParams.get('q')?.trim() ?? '';
	const status = parseStatusFilter(url.searchParams.get('status'));
	const page = parsePositivePage(url.searchParams.get('page'));

	const [catalog, stats] = await Promise.all([
		listSyncedProducts(supabase, {
			q,
			status,
			page,
			pageSize: PAGE_SIZE
		}),
		getProductCatalogStats(supabase)
	]);

	return {
		products: catalog.products,
		totalCount: catalog.totalCount,
		page: catalog.page,
		pageSize: catalog.pageSize,
		loadError: catalog.loadError,
		stats,
		filters: {
			q,
			status
		}
	};
};
