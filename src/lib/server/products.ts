import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import type { ProductSearchOption } from '#lib/orders/constants.ts';
import { sanitizeSearchQuery } from './customers.ts';
import { getMaropostItems, type MaropostItem, type MaropostItemImage } from './maropost.ts';

export const MAROPOST_PRODUCT_OUTPUT_SELECTOR = [
	'SKU',
	'Model',
	'IsActive',
	'DefaultPrice',
	'TaxFreeItem',
	'Images'
] as const;

export const PRODUCT_SYNC_PAGE_SIZE = 500;

export type ProductRow = Database['public']['Tables']['products']['Row'];
export type ProductInsert = Database['public']['Tables']['products']['Insert'];
export type ProductSyncRunRow = Database['public']['Tables']['product_sync_runs']['Row'];
export type ProductSyncStatus = 'running' | 'completed' | 'cancelled' | 'failed';
export type ProductStatusFilter = 'all' | 'active' | 'inactive';

export interface ProductCatalogStats {
	totalCount: number;
	activeCount: number;
	inactiveCount: number;
}

export interface ProductSyncPageResult {
	page: number;
	fetchedCount: number;
	upsertedCount: number;
	hasMore: boolean;
}

export function parseMaropostBoolean(value: unknown): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return value === 1;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		return normalized === 'true' || normalized === '1' || normalized === 'yes';
	}
	return false;
}

export function parseMaropostPrice(value: unknown): number {
	if (typeof value === 'number') {
		return Number.isFinite(value) && value >= 0 ? Math.round(value * 10000) / 10000 : 0;
	}
	if (typeof value === 'string') {
		const parsed = Number(value.trim());
		return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 10000) / 10000 : 0;
	}
	return 0;
}

export function extractPrimaryImageUrl(images: unknown): string | null {
	const list: MaropostItemImage[] = Array.isArray(images)
		? images.filter((entry): entry is MaropostItemImage => Boolean(entry && typeof entry === 'object'))
		: images && typeof images === 'object'
			? [images as MaropostItemImage]
			: [];

	if (list.length === 0) return null;

	const mainImage =
		list.find((entry) => typeof entry.Name === 'string' && entry.Name.trim().toLowerCase() === 'main') ??
		list[0];

	const candidate = [mainImage.ThumbURL, mainImage.MediumThumbURL, mainImage.URL].find(
		(url): url is string => typeof url === 'string' && url.trim().length > 0
	);

	if (!candidate) return null;

	const trimmed = candidate.trim();
	if (!/^https?:\/\//i.test(trimmed) || trimmed.length > 500) {
		return null;
	}

	return trimmed;
}

export function mapMaropostItemsToRows(
	items: MaropostItem[],
	syncId: string,
	syncedAt: string
): ProductInsert[] {
	const deduped = new Map<string, ProductInsert>();

	for (const item of items) {
		const rawSku = typeof item.SKU === 'string' ? item.SKU.trim() : '';
		if (!rawSku) continue;
		const sku = rawSku.slice(0, 100);

		const inventoryId =
			item.InventoryID !== undefined && item.InventoryID !== null
				? String(item.InventoryID).trim() || null
				: null;

		const model = typeof item.Model === 'string' ? item.Model.trim() : '';

		deduped.set(sku, {
			maropost_inventory_id: inventoryId,
			sku,
			model,
			is_active: item.IsActive === undefined ? true : parseMaropostBoolean(item.IsActive),
			default_price: parseMaropostPrice(item.DefaultPrice),
			tax_free: parseMaropostBoolean(item.TaxFreeItem),
			image_url: extractPrimaryImageUrl(item.Images),
			last_sync_id: syncId,
			synced_at: syncedAt
		});
	}

	return [...deduped.values()];
}

export async function startProductSyncRun(
	supabase: SupabaseClient<Database>,
	userId: string
): Promise<{ id: string }> {
	await supabase
		.from('product_sync_runs')
		.update({
			status: 'cancelled',
			error_message: 'Superseded by a new sync run.',
			finished_at: new Date().toISOString()
		})
		.eq('status', 'running');

	const { data, error } = await supabase
		.from('product_sync_runs')
		.insert({
			started_by: userId,
			status: 'running'
		})
		.select('id')
		.single();

	if (error || !data) {
		throw new Error(error?.message ?? 'Failed to create product sync run.');
	}

	return { id: data.id };
}

export async function syncMaropostProductPage(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	syncId: string;
	page: number;
	limit?: number;
}): Promise<ProductSyncPageResult> {
	const { supabase, fetch: fetchFn, syncId, page, limit = PRODUCT_SYNC_PAGE_SIZE } = params;

	const maropostResponse = await getMaropostItems(
		{
			IsActive: true,
			Page: page,
			Limit: limit,
			OutputSelector: [...MAROPOST_PRODUCT_OUTPUT_SELECTOR]
		},
		{ fetch: fetchFn }
	);

	const rawItems = maropostResponse.Item ?? [];
	const syncedAt = new Date().toISOString();
	const rows = mapMaropostItemsToRows(rawItems, syncId, syncedAt);

	if (rows.length > 0) {
		const { error: upsertError } = await supabase
			.from('products')
			.upsert(rows, { onConflict: 'sku' });

		if (upsertError) {
			throw new Error(`Failed to save products batch: ${upsertError.message}`);
		}
	}

	const { data: currentRun, error: runLookupError } = await supabase
		.from('product_sync_runs')
		.select('pages_fetched, products_fetched, products_upserted')
		.eq('id', syncId)
		.maybeSingle();

	if (runLookupError) {
		throw new Error(`Failed to load sync run state: ${runLookupError.message}`);
	}

	if (currentRun) {
		const { error: updateRunError } = await supabase
			.from('product_sync_runs')
			.update({
				pages_fetched: currentRun.pages_fetched + 1,
				products_fetched: currentRun.products_fetched + rawItems.length,
				products_upserted: currentRun.products_upserted + rows.length
			})
			.eq('id', syncId);

		if (updateRunError) {
			throw new Error(`Failed to update sync progress: ${updateRunError.message}`);
		}
	}

	return {
		page,
		fetchedCount: rawItems.length,
		upsertedCount: rows.length,
		hasMore: rawItems.length >= limit
	};
}

export async function finalizeProductSyncRun(params: {
	supabase: SupabaseClient<Database>;
	syncId: string;
	status: Exclude<ProductSyncStatus, 'running'>;
	errorMessage?: string | null;
}): Promise<{ deactivatedCount: number; syncRun: ProductSyncRunRow | null }> {
	const { supabase, syncId, status, errorMessage = null } = params;
	let deactivatedCount = 0;

	if (status === 'completed') {
		const { count, error: deactivateError } = await supabase
			.from('products')
			.update({ is_active: false }, { count: 'exact' })
			.eq('is_active', true)
			.or(`last_sync_id.is.null,last_sync_id.neq.${syncId}`);

		if (deactivateError) {
			throw new Error(`Failed to soft-deactivate stale products: ${deactivateError.message}`);
		}

		deactivatedCount = count ?? 0;
	}

	const { data: syncRun, error: updateError } = await supabase
		.from('product_sync_runs')
		.update({
			status,
			products_deactivated: deactivatedCount,
			error_message: errorMessage,
			finished_at: new Date().toISOString()
		})
		.eq('id', syncId)
		.select('*')
		.maybeSingle();

	if (updateError) {
		throw new Error(`Failed to finalize sync run: ${updateError.message}`);
	}

	return {
		deactivatedCount,
		syncRun: syncRun ?? null
	};
}

export async function getProductCatalogStats(
	supabase: SupabaseClient<Database>
): Promise<ProductCatalogStats> {
	const [totalRes, activeRes, inactiveRes] = await Promise.all([
		supabase.from('products').select('id', { count: 'exact', head: true }),
		supabase.from('products').select('id', { count: 'exact', head: true }).eq('is_active', true),
		supabase.from('products').select('id', { count: 'exact', head: true }).eq('is_active', false)
	]);

	return {
		totalCount: totalRes.count ?? 0,
		activeCount: activeRes.count ?? 0,
		inactiveCount: inactiveRes.count ?? 0
	};
}

export async function listRecentProductSyncRuns(
	supabase: SupabaseClient<Database>,
	limit = 10
): Promise<ProductSyncRunRow[]> {
	const { data, error } = await supabase
		.from('product_sync_runs')
		.select('*')
		.order('started_at', { ascending: false })
		.limit(limit);

	if (error || !data) {
		return [];
	}

	return data;
}

export async function listSyncedProducts(
	supabase: SupabaseClient<Database>,
	options: {
		q?: string;
		status?: ProductStatusFilter;
		page?: number;
		pageSize?: number;
	}
): Promise<{
	products: ProductRow[];
	totalCount: number;
	page: number;
	pageSize: number;
	loadError: string | null;
}> {
	const pageSize = Math.max(1, Math.min(options.pageSize ?? 50, 100));
	const requestedPage = Math.max(1, options.page ?? 1);
	const status = options.status ?? 'all';
	const sanitized = sanitizeSearchQuery(options.q ?? '');

	const from = (requestedPage - 1) * pageSize;
	const to = from + pageSize - 1;

	let query = supabase
		.from('products')
		.select('*', { count: 'exact' })
		.order('sku', { ascending: true })
		.range(from, to);

	if (status === 'active') {
		query = query.eq('is_active', true);
	} else if (status === 'inactive') {
		query = query.eq('is_active', false);
	}

	if (sanitized) {
		const pattern = `%${sanitized}%`;
		query = query.or(`sku.ilike.${pattern},model.ilike.${pattern}`);
	}

	const { data, count, error } = await query;

	if (error) {
		return {
			products: [],
			totalCount: 0,
			page: requestedPage,
			pageSize,
			loadError: error.message
		};
	}

	return {
		products: data ?? [],
		totalCount: count ?? 0,
		page: requestedPage,
		pageSize,
		loadError: null
	};
}

export async function searchActiveProducts(
	supabase: SupabaseClient<Database>,
	rawQuery: string,
	limit = 12
): Promise<ProductSearchOption[]> {
	const safeLimit = Math.max(1, Math.min(limit, 25));
	const sanitized = sanitizeSearchQuery(rawQuery);

	let query = supabase
		.from('products')
		.select('id, sku, model, default_price, tax_free, image_url')
		.eq('is_active', true)
		.order('sku', { ascending: true });

	if (sanitized) {
		const pattern = `%${sanitized}%`;
		query = query
			.or(`sku.ilike.${pattern},model.ilike.${pattern}`)
			.limit(Math.max(safeLimit * 2, 24));
	} else {
		query = query.limit(safeLimit);
	}

	const { data, error } = await query;
	if (error || !data) {
		return [];
	}

	const mapped: ProductSearchOption[] = data.map((row) => ({
		id: row.id,
		sku: row.sku,
		model: row.model,
		default_price: Number(row.default_price ?? 0),
		tax_free: Boolean(row.tax_free),
		image_url: row.image_url ?? null
	}));

	if (!sanitized) {
		return mapped.slice(0, safeLimit);
	}

	const lowerQuery = sanitized.toLowerCase();
	mapped.sort((a, b) => {
		const rank = (item: ProductSearchOption): number => {
			const skuLower = item.sku.toLowerCase();
			const modelLower = item.model.toLowerCase();
			if (skuLower === lowerQuery) return 0;
			if (skuLower.startsWith(lowerQuery)) return 1;
			if (modelLower.startsWith(lowerQuery)) return 2;
			if (skuLower.includes(lowerQuery)) return 3;
			return 4;
		};

		const rankDiff = rank(a) - rank(b);
		if (rankDiff !== 0) return rankDiff;
		return a.sku.localeCompare(b.sku);
	});

	return mapped.slice(0, safeLimit);
}

export async function lookupActiveProductsBySkus(
	supabase: SupabaseClient<Database>,
	rawSkus: string[]
): Promise<ProductSearchOption[]> {
	const cleanedSkus: string[] = [];
	const seenNormalized = new Set<string>();

	for (const raw of rawSkus) {
		const trimmed = typeof raw === 'string' ? raw.trim() : '';
		if (!trimmed) continue;
		const key = trimmed.toLowerCase();
		if (seenNormalized.has(key)) continue;
		seenNormalized.add(key);
		cleanedSkus.push(trimmed);
		if (cleanedSkus.length >= 500) break;
	}

	if (cleanedSkus.length === 0) {
		return [];
	}

	const candidateSet = new Set<string>();
	for (const sku of cleanedSkus) {
		candidateSet.add(sku);
		candidateSet.add(sku.toUpperCase());
		candidateSet.add(sku.toLowerCase());
	}

	const candidates = [...candidateSet];
	const byId = new Map<number, ProductSearchOption>();
	const chunkSize = 200;

	for (let i = 0; i < candidates.length; i += chunkSize) {
		const chunk = candidates.slice(i, i + chunkSize);
		const { data, error } = await supabase
			.from('products')
			.select('id, sku, model, default_price, tax_free, image_url')
			.eq('is_active', true)
			.in('sku', chunk);

		if (error || !data) {
			continue;
		}

		for (const row of data) {
			if (!byId.has(row.id)) {
				byId.set(row.id, {
					id: row.id,
					sku: row.sku,
					model: row.model,
					default_price: Number(row.default_price ?? 0),
					tax_free: Boolean(row.tax_free),
					image_url: row.image_url ?? null
				});
			}
		}
	}

	return [...byId.values()];
}
