import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import type { ProductSuggestionScope, SuggestedProductOption } from '#lib/orders/constants.ts';
import {
	MAROPOST_ORDER_HISTORY_OUTPUT_SELECTOR,
	ORDER_HISTORY_SYNC_PAGE_SIZE,
	ORDER_HISTORY_SYNC_STATUSES,
	buildOrderHistoryPageLogEntries,
	formatMaropostUtcDateTime,
	prepareMaropostOrderHistoryBatch,
	type OrderHistoryBatchFailEntry,
	type OrderHistorySyncLogInsertItem,
	type OrderHistorySyncLogLevel,
	type OrderHistorySyncStatus
} from '#lib/orders/history-batch-sync.ts';
import { getMaropostOrders } from './maropost.ts';
import { searchActiveProducts } from './products.ts';

export {
	ORDER_HISTORY_SYNC_PAGE_SIZE,
	ORDER_HISTORY_SYNC_STATUSES,
	type OrderHistorySyncLogLevel,
	type OrderHistorySyncStatus
};

export type OrderHistorySyncRunRow =
	Database['public']['Tables']['order_history_sync_runs']['Row'];
export type OrderHistorySyncLogRow =
	Database['public']['Tables']['order_history_sync_logs']['Row'];

export interface OrderHistorySyncStats {
	orderCount: number;
	lineCount: number;
	distinctCustomerCount: number;
	distinctSkuCount: number;
	earliestOrderDate: string | null;
	latestOrderDate: string | null;
}

export interface OrderHistorySyncPageResult {
	page: number;
	fetchedCount: number;
	importedCount: number;
	updatedCount: number;
	linesUpserted: number;
	skippedCount: number;
	failedCount: number;
	hasMore: boolean;
	logs: OrderHistorySyncLogRow[];
}

export interface OrderProductSuggestionsResult {
	mode: 'top' | 'recent';
	scope: ProductSuggestionScope;
	customerHasHistory: boolean;
	hasAnyHistory: boolean;
	products: SuggestedProductOption[];
}

interface BatchRpcResult {
	imported_count?: unknown;
	updated_count?: unknown;
	lines_upserted?: unknown;
	failed_items?: unknown;
}

function parseBatchRpcResult(raw: unknown): {
	importedCount: number;
	updatedCount: number;
	linesUpserted: number;
	failed: OrderHistoryBatchFailEntry[];
} {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return { importedCount: 0, updatedCount: 0, linesUpserted: 0, failed: [] };
	}

	const obj = raw as BatchRpcResult;
	const importedCount =
		typeof obj.imported_count === 'number' && Number.isFinite(obj.imported_count)
			? obj.imported_count
			: Number(obj.imported_count ?? 0) || 0;
	const updatedCount =
		typeof obj.updated_count === 'number' && Number.isFinite(obj.updated_count)
			? obj.updated_count
			: Number(obj.updated_count ?? 0) || 0;
	const linesUpserted =
		typeof obj.lines_upserted === 'number' && Number.isFinite(obj.lines_upserted)
			? obj.lines_upserted
			: Number(obj.lines_upserted ?? 0) || 0;

	const failed: OrderHistoryBatchFailEntry[] = [];
	if (Array.isArray(obj.failed_items)) {
		for (const item of obj.failed_items) {
			if (!item || typeof item !== 'object') continue;
			const record = item as Record<string, unknown>;
			failed.push({
				maropostOrderId:
					typeof record.maropost_order_id === 'string' ? record.maropost_order_id : null,
				customerUsername:
					typeof record.customer_username === 'string' ? record.customer_username : null,
				reason:
					typeof record.reason === 'string' && record.reason.trim()
						? record.reason.trim()
						: 'Unknown database error while saving order history.'
			});
		}
	}

	return { importedCount, updatedCount, linesUpserted, failed };
}

async function appendOrderHistorySyncLogs(
	supabase: SupabaseClient<Database>,
	syncId: string,
	entries: OrderHistorySyncLogInsertItem[]
): Promise<OrderHistorySyncLogRow[]> {
	if (entries.length === 0) return [];

	const { data, error } = await supabase
		.from('order_history_sync_logs')
		.insert(
			entries.map((entry) => ({
				sync_run_id: syncId,
				level: entry.level,
				page: entry.page,
				maropost_order_id: entry.maropost_order_id,
				customer_username: entry.customer_username,
				message: entry.message
			}))
		)
		.select('*');

	if (error || !data) {
		return [];
	}

	return data;
}

export async function startOrderHistorySyncRun(
	supabase: SupabaseClient<Database>,
	userId: string,
	params: {
		dateFromIso: string;
		dateToIso: string;
	}
): Promise<{ id: string; log: OrderHistorySyncLogRow | null }> {
	await supabase
		.from('order_history_sync_runs')
		.update({
			status: 'cancelled',
			error_message: 'Superseded by a new sync run.',
			finished_at: new Date().toISOString()
		})
		.eq('status', 'running');

	const { data, error } = await supabase
		.from('order_history_sync_runs')
		.insert({
			started_by: userId,
			status: 'running',
			date_from: params.dateFromIso,
			date_to: params.dateToIso,
			order_statuses: [...ORDER_HISTORY_SYNC_STATUSES]
		})
		.select('id')
		.single();

	if (error || !data) {
		throw new Error(error?.message ?? 'Failed to create order history sync run.');
	}

	const fromLabel = formatMaropostUtcDateTime(params.dateFromIso);
	const toLabel = formatMaropostUtcDateTime(params.dateToIso);

	const [initialLog] = await appendOrderHistorySyncLogs(supabase, data.id, [
		{
			level: 'info',
			page: null,
			maropost_order_id: null,
			customer_username: null,
			message: `Started Maropost Dispatched order sync (${fromLabel} to ${toLabel} UTC, batch size ${ORDER_HISTORY_SYNC_PAGE_SIZE}).`
		}
	]);

	return { id: data.id, log: initialLog ?? null };
}

export async function syncMaropostOrderHistoryPage(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	syncId: string;
	page: number;
	limit?: number;
}): Promise<OrderHistorySyncPageResult> {
	const {
		supabase,
		fetch: fetchFn,
		syncId,
		page,
		limit = ORDER_HISTORY_SYNC_PAGE_SIZE
	} = params;

	const { data: runRow, error: runError } = await supabase
		.from('order_history_sync_runs')
		.select(
			'id, date_from, date_to, order_statuses, pages_fetched, orders_fetched, orders_imported, orders_updated, orders_skipped, orders_failed, lines_upserted'
		)
		.eq('id', syncId)
		.maybeSingle();

	if (runError) {
		throw new Error(`Failed to load sync run state: ${runError.message}`);
	}
	if (!runRow) {
		throw new Error('Order history sync run not found.');
	}

	const datePlacedFrom = formatMaropostUtcDateTime(runRow.date_from);
	const datePlacedTo = formatMaropostUtcDateTime(runRow.date_to);
	const statuses =
		Array.isArray(runRow.order_statuses) && runRow.order_statuses.length > 0
			? runRow.order_statuses
			: [...ORDER_HISTORY_SYNC_STATUSES];

	const maropostResponse = await getMaropostOrders(
		{
			OrderStatus: statuses,
			DatePlacedFrom: datePlacedFrom,
			DatePlacedTo: datePlacedTo,
			Page: page,
			Limit: limit,
			OutputSelector: [...MAROPOST_ORDER_HISTORY_OUTPUT_SELECTOR]
		},
		{ fetch: fetchFn }
	);

	const rawOrders = maropostResponse.Order ?? [];
	const { validRecords, skipped } = prepareMaropostOrderHistoryBatch(rawOrders);

	let importedCount = 0;
	let updatedCount = 0;
	let linesUpserted = 0;
	let failed: OrderHistoryBatchFailEntry[] = [];

	if (validRecords.length > 0) {
		const { data: rpcData, error: rpcError } = await supabase.rpc(
			'sync_maropost_order_history_batch',
			{
				p_sync_id: syncId,
				p_records: validRecords as unknown as Json
			}
		);

		if (rpcError) {
			throw new Error(`Failed to save order history batch: ${rpcError.message}`);
		}

		const parsed = parseBatchRpcResult(rpcData);
		importedCount = parsed.importedCount;
		updatedCount = parsed.updatedCount;
		linesUpserted = parsed.linesUpserted;
		failed = parsed.failed;
	}

	const logEntries = buildOrderHistoryPageLogEntries({
		page,
		fetchedCount: rawOrders.length,
		importedCount,
		updatedCount,
		linesUpserted,
		skipped,
		failed
	});

	const [insertedLogs, updateRes] = await Promise.all([
		appendOrderHistorySyncLogs(supabase, syncId, logEntries),
		supabase
			.from('order_history_sync_runs')
			.update({
				pages_fetched: runRow.pages_fetched + 1,
				orders_fetched: runRow.orders_fetched + rawOrders.length,
				orders_imported: runRow.orders_imported + importedCount,
				orders_updated: runRow.orders_updated + updatedCount,
				orders_skipped: runRow.orders_skipped + skipped.length,
				orders_failed: runRow.orders_failed + failed.length,
				lines_upserted: runRow.lines_upserted + linesUpserted
			})
			.eq('id', syncId)
	]);

	if (updateRes.error) {
		throw new Error(`Failed to update sync progress: ${updateRes.error.message}`);
	}

	return {
		page,
		fetchedCount: rawOrders.length,
		importedCount,
		updatedCount,
		linesUpserted,
		skippedCount: skipped.length,
		failedCount: failed.length,
		hasMore: rawOrders.length >= limit,
		logs: insertedLogs
	};
}

export async function finalizeOrderHistorySyncRun(params: {
	supabase: SupabaseClient<Database>;
	syncId: string;
	status: Exclude<OrderHistorySyncStatus, 'running'>;
	errorMessage?: string | null;
}): Promise<{
	syncRun: OrderHistorySyncRunRow | null;
	log: OrderHistorySyncLogRow | null;
}> {
	const { supabase, syncId, status, errorMessage = null } = params;

	const { data: syncRun, error: updateError } = await supabase
		.from('order_history_sync_runs')
		.update({
			status,
			error_message: errorMessage,
			finished_at: new Date().toISOString()
		})
		.eq('id', syncId)
		.select('*')
		.maybeSingle();

	if (updateError) {
		throw new Error(`Failed to finalize order history sync run: ${updateError.message}`);
	}

	let finalLogEntry: OrderHistorySyncLogInsertItem;
	if (status === 'completed') {
		finalLogEntry = {
			level: 'info',
			page: null,
			maropost_order_id: null,
			customer_username: null,
			message: `Sync completed: ${syncRun?.orders_imported ?? 0} imported, ${syncRun?.orders_updated ?? 0} updated, ${syncRun?.lines_upserted ?? 0} line(s) saved, ${syncRun?.orders_skipped ?? 0} skipped, ${syncRun?.orders_failed ?? 0} failed.`
		};
	} else if (status === 'cancelled') {
		finalLogEntry = {
			level: 'warning',
			page: null,
			maropost_order_id: null,
			customer_username: null,
			message: errorMessage
				? `Sync cancelled: ${errorMessage}`
				: `Sync cancelled after ${syncRun?.pages_fetched ?? 0} batch(es).`
		};
	} else {
		finalLogEntry = {
			level: 'error',
			page: null,
			maropost_order_id: null,
			customer_username: null,
			message: errorMessage ? `Sync failed: ${errorMessage}` : 'Sync failed unexpectedly.'
		};
	}

	const [finalLog] = await appendOrderHistorySyncLogs(supabase, syncId, [finalLogEntry]);

	return {
		syncRun: syncRun ?? null,
		log: finalLog ?? null
	};
}

export async function getOrderHistorySyncStats(
	supabase: SupabaseClient<Database>
): Promise<OrderHistorySyncStats> {
	const { data, error } = await supabase.rpc('get_order_history_sync_stats');

	if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
		return {
			orderCount: 0,
			lineCount: 0,
			distinctCustomerCount: 0,
			distinctSkuCount: 0,
			earliestOrderDate: null,
			latestOrderDate: null
		};
	}

	const obj = data as Record<string, unknown>;
	return {
		orderCount: Number(obj.order_count ?? 0) || 0,
		lineCount: Number(obj.line_count ?? 0) || 0,
		distinctCustomerCount: Number(obj.distinct_customer_count ?? 0) || 0,
		distinctSkuCount: Number(obj.distinct_sku_count ?? 0) || 0,
		earliestOrderDate: typeof obj.earliest_order_date === 'string' ? obj.earliest_order_date : null,
		latestOrderDate: typeof obj.latest_order_date === 'string' ? obj.latest_order_date : null
	};
}

export async function listRecentOrderHistorySyncRuns(
	supabase: SupabaseClient<Database>,
	limit = 10
): Promise<OrderHistorySyncRunRow[]> {
	const { data, error } = await supabase
		.from('order_history_sync_runs')
		.select('*')
		.order('started_at', { ascending: false })
		.limit(limit);

	if (error || !data) {
		return [];
	}

	return data;
}

export async function listOrderHistorySyncLogs(
	supabase: SupabaseClient<Database>,
	syncId: string,
	options?: {
		level?: OrderHistorySyncLogLevel | 'all';
		limit?: number;
	}
): Promise<{ logs: OrderHistorySyncLogRow[]; totalCount: number }> {
	const limit = Math.max(1, Math.min(options?.limit ?? 500, 1000));
	const level = options?.level ?? 'all';

	let query = supabase
		.from('order_history_sync_logs')
		.select('*', { count: 'exact' })
		.eq('sync_run_id', syncId)
		.order('id', { ascending: true })
		.limit(limit);

	if (level !== 'all') {
		query = query.eq('level', level);
	}

	const { data, count, error } = await query;

	if (error || !data) {
		return { logs: [], totalCount: 0 };
	}

	return {
		logs: data,
		totalCount: count ?? data.length
	};
}

function mapRpcSuggestionRows(
	rows:
		| Database['public']['Functions']['get_order_product_suggestions']['Returns']
		| null
		| undefined
): SuggestedProductOption[] {
	if (!Array.isArray(rows)) return [];
	return rows.map((row) => ({
		id: row.id,
		sku: row.sku,
		model: row.model,
		default_price: Number(row.default_price ?? 0),
		default_purchase_price: Number(row.default_purchase_price ?? 0),
		tax_free: Boolean(row.tax_free),
		image_url: row.image_url ?? null,
		order_count: Number(row.order_count ?? 0),
		total_qty: Number(row.total_qty ?? 0),
		last_ordered_at: row.last_ordered_at ?? null,
		last_unit_price:
			row.last_unit_price !== null && row.last_unit_price !== undefined
				? Number(row.last_unit_price)
				: null,
		last_qty:
			row.last_qty !== null && row.last_qty !== undefined ? Number(row.last_qty) : null
	}));
}

export async function getOrderProductSuggestions(
	supabase: SupabaseClient<Database>,
	options: {
		mode?: 'top' | 'recent';
		customerId?: number | null;
		customerUsername?: string | null;
		limit?: number;
		fallbackToCatalog?: boolean;
		strictCustomer?: boolean;
	}
): Promise<OrderProductSuggestionsResult> {
	const mode: 'top' | 'recent' = options.mode === 'recent' ? 'recent' : 'top';
	const limit = Math.max(1, Math.min(options.limit ?? 15, 50));
	const customerId =
		typeof options.customerId === 'number' &&
		Number.isSafeInteger(options.customerId) &&
		options.customerId > 0
			? options.customerId
			: null;
	const customerUsername =
		typeof options.customerUsername === 'string' && options.customerUsername.trim().length > 0
			? options.customerUsername.trim()
			: null;
	const fallbackToCatalog = options.fallbackToCatalog === true;
	const strictCustomer = options.strictCustomer === true;

	if (customerId !== null || customerUsername !== null) {
		const { data: customerRows, error: customerError } = await supabase.rpc(
			'get_order_product_suggestions',
			{
				p_mode: mode,
				p_customer_id: customerId ?? undefined,
				p_customer_username: customerUsername ?? undefined,
				p_limit: limit
			}
		);

		if (!customerError && Array.isArray(customerRows) && customerRows.length > 0) {
			return {
				mode,
				scope: 'customer',
				customerHasHistory: true,
				hasAnyHistory: true,
				products: mapRpcSuggestionRows(customerRows)
			};
		}

		if (strictCustomer) {
			return {
				mode,
				scope: 'customer',
				customerHasHistory: false,
				hasAnyHistory: false,
				products: []
			};
		}
	}

	const { data: storeRows, error: storeError } = await supabase.rpc(
		'get_order_product_suggestions',
		{
			p_mode: mode,
			p_limit: limit
		}
	);

	if (!storeError && Array.isArray(storeRows) && storeRows.length > 0) {
		return {
			mode,
			scope: 'store',
			customerHasHistory: false,
			hasAnyHistory: true,
			products: mapRpcSuggestionRows(storeRows)
		};
	}

	if (fallbackToCatalog) {
		const catalogProducts = await searchActiveProducts(supabase, '', limit);
		return {
			mode,
			scope: 'catalog',
			customerHasHistory: false,
			hasAnyHistory: false,
			products: catalogProducts.map((product) => ({
				...product,
				order_count: 0,
				total_qty: 0,
				last_ordered_at: null,
				last_unit_price: null,
				last_qty: null
			}))
		};
	}

	return {
		mode,
		scope: 'store',
		customerHasHistory: false,
		hasAnyHistory: false,
		products: []
	};
}
