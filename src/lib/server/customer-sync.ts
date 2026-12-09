import type { SupabaseClient } from '@supabase/supabase-js';
import {
	CUSTOMER_SYNC_PAGE_SIZE,
	buildPageSyncLogEntries,
	prepareMaropostCustomerBatch,
	type CustomerBatchFailEntry,
	type CustomerSyncLogInsertItem,
	type CustomerSyncLogLevel,
	type CustomerSyncStatus
} from '#lib/customers/batch-sync.ts';
import type { Database, Json } from '#lib/database.types.ts';
import { MAROPOST_CUSTOMER_OUTPUT_SELECTOR } from './customer-maropost.ts';
import { getMaropostCustomers } from './maropost.ts';

export { CUSTOMER_SYNC_PAGE_SIZE, type CustomerSyncLogLevel, type CustomerSyncStatus };

export type CustomerSyncRunRow = Database['public']['Tables']['customer_sync_runs']['Row'];
export type CustomerSyncLogRow = Database['public']['Tables']['customer_sync_logs']['Row'];

export interface CustomerSyncStats {
	totalCount: number;
	activeCount: number;
	inactiveCount: number;
	maropostLinkedCount: number;
	localOnlyCount: number;
}

export interface CustomerSyncPageResult {
	page: number;
	fetchedCount: number;
	importedCount: number;
	updatedCount: number;
	skippedCount: number;
	failedCount: number;
	hasMore: boolean;
	logs: CustomerSyncLogRow[];
}

interface BatchRpcResult {
	imported_count?: unknown;
	updated_count?: unknown;
	failed_items?: unknown;
}

function parseBatchRpcResult(raw: unknown): {
	importedCount: number;
	updatedCount: number;
	failed: CustomerBatchFailEntry[];
} {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return { importedCount: 0, updatedCount: 0, failed: [] };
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

	const failed: CustomerBatchFailEntry[] = [];
	if (Array.isArray(obj.failed_items)) {
		for (const item of obj.failed_items) {
			if (!item || typeof item !== 'object') continue;
			const record = item as Record<string, unknown>;
			failed.push({
				username: typeof record.username === 'string' ? record.username : null,
				maropostCustomerId:
					typeof record.maropost_customer_id === 'string' ? record.maropost_customer_id : null,
				reason:
					typeof record.reason === 'string' && record.reason.trim()
						? record.reason.trim()
						: 'Unknown database error while saving customer.'
			});
		}
	}

	return { importedCount, updatedCount, failed };
}

async function appendCustomerSyncLogs(
	supabase: SupabaseClient<Database>,
	syncId: string,
	entries: CustomerSyncLogInsertItem[]
): Promise<CustomerSyncLogRow[]> {
	if (entries.length === 0) return [];

	const { data, error } = await supabase
		.from('customer_sync_logs')
		.insert(
			entries.map((entry) => ({
				sync_run_id: syncId,
				level: entry.level,
				page: entry.page,
				username: entry.username,
				maropost_customer_id: entry.maropost_customer_id,
				message: entry.message
			}))
		)
		.select('*');

	if (error || !data) {
		return [];
	}

	return data;
}

export async function startCustomerSyncRun(
	supabase: SupabaseClient<Database>,
	userId: string
): Promise<{ id: string; log: CustomerSyncLogRow | null }> {
	await supabase
		.from('customer_sync_runs')
		.update({
			status: 'cancelled',
			error_message: 'Superseded by a new sync run.',
			finished_at: new Date().toISOString()
		})
		.eq('status', 'running');

	const { data, error } = await supabase
		.from('customer_sync_runs')
		.insert({
			started_by: userId,
			status: 'running'
		})
		.select('id')
		.single();

	if (error || !data) {
		throw new Error(error?.message ?? 'Failed to create customer sync run.');
	}

	const [initialLog] = await appendCustomerSyncLogs(supabase, data.id, [
		{
			level: 'info',
			page: null,
			username: null,
			maropost_customer_id: null,
			message: `Started active Maropost customer sync (batch size ${CUSTOMER_SYNC_PAGE_SIZE}).`
		}
	]);

	return { id: data.id, log: initialLog ?? null };
}

export async function syncMaropostCustomerPage(params: {
	supabase: SupabaseClient<Database>;
	fetch: typeof fetch;
	syncId: string;
	userId: string;
	page: number;
	limit?: number;
}): Promise<CustomerSyncPageResult> {
	const { supabase, fetch: fetchFn, syncId, userId, page, limit = CUSTOMER_SYNC_PAGE_SIZE } =
		params;

	const maropostResponse = await getMaropostCustomers(
		{
			Active: true,
			Type: 'Customer',
			Page: page,
			Limit: limit,
			OutputSelector: [...MAROPOST_CUSTOMER_OUTPUT_SELECTOR]
		},
		{ fetch: fetchFn }
	);

	const rawCustomers = maropostResponse.Customer ?? [];
	const { validRecords, skipped } = prepareMaropostCustomerBatch(rawCustomers);

	let importedCount = 0;
	let updatedCount = 0;
	let failed: CustomerBatchFailEntry[] = [];

	if (validRecords.length > 0) {
		const { data: rpcData, error: rpcError } = await supabase.rpc(
			'sync_maropost_customers_batch',
			{
				p_sync_id: syncId,
				p_user_id: userId,
				p_records: validRecords as unknown as Json
			}
		);

		if (rpcError) {
			throw new Error(`Failed to save customers batch: ${rpcError.message}`);
		}

		const parsed = parseBatchRpcResult(rpcData);
		importedCount = parsed.importedCount;
		updatedCount = parsed.updatedCount;
		failed = parsed.failed;
	}

	const logEntries = buildPageSyncLogEntries({
		page,
		fetchedCount: rawCustomers.length,
		importedCount,
		updatedCount,
		skipped,
		failed
	});

	const [insertedLogs, currentRunLookup] = await Promise.all([
		appendCustomerSyncLogs(supabase, syncId, logEntries),
		supabase
			.from('customer_sync_runs')
			.select(
				'pages_fetched, customers_fetched, customers_imported, customers_updated, customers_skipped, customers_failed'
			)
			.eq('id', syncId)
			.maybeSingle()
	]);

	if (currentRunLookup.error) {
		throw new Error(`Failed to load sync run state: ${currentRunLookup.error.message}`);
	}

	if (currentRunLookup.data) {
		const currentRun = currentRunLookup.data;
		const { error: updateRunError } = await supabase
			.from('customer_sync_runs')
			.update({
				pages_fetched: currentRun.pages_fetched + 1,
				customers_fetched: currentRun.customers_fetched + rawCustomers.length,
				customers_imported: currentRun.customers_imported + importedCount,
				customers_updated: currentRun.customers_updated + updatedCount,
				customers_skipped: currentRun.customers_skipped + skipped.length,
				customers_failed: currentRun.customers_failed + failed.length
			})
			.eq('id', syncId);

		if (updateRunError) {
			throw new Error(`Failed to update sync progress: ${updateRunError.message}`);
		}
	}

	return {
		page,
		fetchedCount: rawCustomers.length,
		importedCount,
		updatedCount,
		skippedCount: skipped.length,
		failedCount: failed.length,
		hasMore: rawCustomers.length >= limit,
		logs: insertedLogs
	};
}

export async function finalizeCustomerSyncRun(params: {
	supabase: SupabaseClient<Database>;
	syncId: string;
	status: Exclude<CustomerSyncStatus, 'running'>;
	errorMessage?: string | null;
}): Promise<{
	deactivatedCount: number;
	syncRun: CustomerSyncRunRow | null;
	log: CustomerSyncLogRow | null;
}> {
	const { supabase, syncId, status, errorMessage = null } = params;
	let deactivatedCount = 0;

	if (status === 'completed') {
		const { count, error: deactivateError } = await supabase
			.from('customers')
			.update({ is_active: false }, { count: 'exact' })
			.eq('maropost_linked', true)
			.eq('is_active', true)
			.or(`last_sync_id.is.null,last_sync_id.neq.${syncId}`);

		if (deactivateError) {
			throw new Error(
				`Failed to soft-deactivate stale Maropost customers: ${deactivateError.message}`
			);
		}

		deactivatedCount = count ?? 0;
	}

	const { data: syncRun, error: updateError } = await supabase
		.from('customer_sync_runs')
		.update({
			status,
			customers_deactivated: deactivatedCount,
			error_message: errorMessage,
			finished_at: new Date().toISOString()
		})
		.eq('id', syncId)
		.select('*')
		.maybeSingle();

	if (updateError) {
		throw new Error(`Failed to finalize customer sync run: ${updateError.message}`);
	}

	let finalLogEntry: CustomerSyncLogInsertItem;
	if (status === 'completed') {
		finalLogEntry = {
			level: 'info',
			page: null,
			username: null,
			maropost_customer_id: null,
			message: `Sync completed: ${syncRun?.customers_imported ?? 0} imported, ${syncRun?.customers_updated ?? 0} updated, ${syncRun?.customers_skipped ?? 0} skipped, ${syncRun?.customers_failed ?? 0} failed, ${deactivatedCount} stale Maropost customer(s) deactivated.`
		};
	} else if (status === 'cancelled') {
		finalLogEntry = {
			level: 'warning',
			page: null,
			username: null,
			maropost_customer_id: null,
			message: errorMessage
				? `Sync cancelled: ${errorMessage}`
				: `Sync cancelled after ${syncRun?.pages_fetched ?? 0} batch(es). Existing customers were not deactivated.`
		};
	} else {
		finalLogEntry = {
			level: 'error',
			page: null,
			username: null,
			maropost_customer_id: null,
			message: errorMessage ? `Sync failed: ${errorMessage}` : 'Sync failed unexpectedly.'
		};
	}

	const [finalLog] = await appendCustomerSyncLogs(supabase, syncId, [finalLogEntry]);

	return {
		deactivatedCount,
		syncRun: syncRun ?? null,
		log: finalLog ?? null
	};
}

export async function getCustomerSyncStats(
	supabase: SupabaseClient<Database>
): Promise<CustomerSyncStats> {
	const [totalRes, activeRes, inactiveRes, linkedRes, localOnlyRes] = await Promise.all([
		supabase.from('customers').select('id', { count: 'exact', head: true }),
		supabase.from('customers').select('id', { count: 'exact', head: true }).eq('is_active', true),
		supabase.from('customers').select('id', { count: 'exact', head: true }).eq('is_active', false),
		supabase
			.from('customers')
			.select('id', { count: 'exact', head: true })
			.eq('maropost_linked', true),
		supabase
			.from('customers')
			.select('id', { count: 'exact', head: true })
			.eq('maropost_linked', false)
	]);

	return {
		totalCount: totalRes.count ?? 0,
		activeCount: activeRes.count ?? 0,
		inactiveCount: inactiveRes.count ?? 0,
		maropostLinkedCount: linkedRes.count ?? 0,
		localOnlyCount: localOnlyRes.count ?? 0
	};
}

export async function listRecentCustomerSyncRuns(
	supabase: SupabaseClient<Database>,
	limit = 10
): Promise<CustomerSyncRunRow[]> {
	const { data, error } = await supabase
		.from('customer_sync_runs')
		.select('*')
		.order('started_at', { ascending: false })
		.limit(limit);

	if (error || !data) {
		return [];
	}

	return data;
}

export async function listCustomerSyncLogs(
	supabase: SupabaseClient<Database>,
	syncId: string,
	options?: {
		level?: CustomerSyncLogLevel | 'all';
		limit?: number;
	}
): Promise<{ logs: CustomerSyncLogRow[]; totalCount: number }> {
	const limit = Math.max(1, Math.min(options?.limit ?? 500, 1000));
	const level = options?.level ?? 'all';

	let query = supabase
		.from('customer_sync_logs')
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
