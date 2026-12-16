import { json } from '@sveltejs/kit';
import {
	getDefaultOrderHistoryDateRange,
	validateAndNormalizeOrderHistoryDateRange
} from '#lib/orders/history-batch-sync.ts';
import { requireRole } from '#lib/server/auth.ts';
import { MaropostApiError, getMaropostConfig } from '#lib/server/maropost.ts';
import {
	ORDER_HISTORY_SYNC_PAGE_SIZE,
	finalizeOrderHistorySyncRun,
	listOrderHistorySyncLogs,
	startOrderHistorySyncRun,
	syncMaropostOrderHistoryPage,
	type OrderHistorySyncLogLevel
} from '#lib/server/order-history-sync.ts';
import type { RequestHandler } from './$types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GET: RequestHandler = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	const syncId = url.searchParams.get('syncId')?.trim() ?? '';
	if (!UUID_PATTERN.test(syncId)) {
		return json({ error: 'Invalid syncId.' }, { status: 400 });
	}

	const levelParam = url.searchParams.get('level')?.trim() ?? 'all';
	const level: OrderHistorySyncLogLevel | 'all' =
		levelParam === 'info' || levelParam === 'warning' || levelParam === 'error'
			? levelParam
			: 'all';

	const result = await listOrderHistorySyncLogs(supabase, syncId, { level, limit: 500 });
	return json(result);
};

export const POST: RequestHandler = async ({ request, locals, url, fetch }) => {
	const { user } = await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const step = typeof body.step === 'string' ? body.step : '';

	if (step === 'start') {
		const config = getMaropostConfig();
		if (!config.isConfigured) {
			return json(
				{
					error:
						'Maropost API credentials are not configured. Configure them under Settings -> Neto Maropost connection first.'
				},
				{ status: 400 }
			);
		}

		const fallbackRange = getDefaultOrderHistoryDateRange();
		const rawFrom =
			typeof body.dateFrom === 'string' && body.dateFrom.trim()
				? body.dateFrom.trim()
				: fallbackRange.fromDate;
		const rawTo =
			typeof body.dateTo === 'string' && body.dateTo.trim()
				? body.dateTo.trim()
				: fallbackRange.toDate;

		const validatedRange = validateAndNormalizeOrderHistoryDateRange(rawFrom, rawTo);
		if (!validatedRange.ok) {
			return json({ error: validatedRange.error }, { status: 400 });
		}

		try {
			const run = await startOrderHistorySyncRun(supabase, user.id, {
				dateFromIso: validatedRange.fromIso,
				dateToIso: validatedRange.toIso
			});
			return json({
				syncId: run.id,
				pageSize: ORDER_HISTORY_SYNC_PAGE_SIZE,
				dateFrom: validatedRange.fromDate,
				dateTo: validatedRange.toDate,
				log: run.log
			});
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to start order history sync.';
			return json({ error: message }, { status: 500 });
		}
	}

	if (step === 'page') {
		const syncId = typeof body.syncId === 'string' ? body.syncId.trim() : '';
		const page = typeof body.page === 'number' ? body.page : Number(body.page);

		if (!UUID_PATTERN.test(syncId)) {
			return json({ error: 'Invalid syncId.' }, { status: 400 });
		}
		if (!Number.isInteger(page) || page < 0) {
			return json({ error: 'Page must be a non-negative integer.' }, { status: 400 });
		}

		try {
			const result = await syncMaropostOrderHistoryPage({
				supabase,
				fetch,
				syncId,
				page,
				limit: ORDER_HISTORY_SYNC_PAGE_SIZE
			});
			return json(result);
		} catch (err) {
			const message =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: 'Failed to sync Maropost order history page.';
			const status = err instanceof MaropostApiError ? 502 : 500;
			return json({ error: message }, { status });
		}
	}

	if (step === 'finalize') {
		const syncId = typeof body.syncId === 'string' ? body.syncId.trim() : '';
		const status = body.status;
		const errorMessage =
			typeof body.errorMessage === 'string' && body.errorMessage.trim().length > 0
				? body.errorMessage.trim().slice(0, 1000)
				: null;

		if (!UUID_PATTERN.test(syncId)) {
			return json({ error: 'Invalid syncId.' }, { status: 400 });
		}
		if (status !== 'completed' && status !== 'cancelled' && status !== 'failed') {
			return json({ error: 'Invalid finalization status.' }, { status: 400 });
		}

		try {
			const result = await finalizeOrderHistorySyncRun({
				supabase,
				syncId,
				status,
				errorMessage
			});
			return json(result);
		} catch (err) {
			const message =
				err instanceof Error ? err.message : 'Failed to finalize order history sync.';
			return json({ error: message }, { status: 500 });
		}
	}

	return json({ error: 'Unsupported sync step.' }, { status: 400 });
};
