import { json } from '@sveltejs/kit';
import { requireRole } from '#lib/server/auth.ts';
import { getMaropostConfig, MaropostApiError } from '#lib/server/maropost.ts';
import {
	PRODUCT_SYNC_PAGE_SIZE,
	finalizeProductSyncRun,
	startProductSyncRun,
	syncMaropostProductPage
} from '#lib/server/products.ts';
import type { RequestHandler } from './$types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
						'Maropost API credentials are not configured. Set MAROPOST_API_URL and MAROPOST_API_KEY first.'
				},
				{ status: 400 }
			);
		}

		try {
			const run = await startProductSyncRun(supabase, user.id);
			return json({
				syncId: run.id,
				pageSize: PRODUCT_SYNC_PAGE_SIZE
			});
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to start product sync.';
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
			const result = await syncMaropostProductPage({
				supabase,
				fetch,
				syncId,
				page,
				limit: PRODUCT_SYNC_PAGE_SIZE
			});
			return json(result);
		} catch (err) {
			const message =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: 'Failed to sync Maropost product page.';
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
			const result = await finalizeProductSyncRun({
				supabase,
				syncId,
				status,
				errorMessage
			});
			return json(result);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Failed to finalize product sync.';
			return json({ error: message }, { status: 500 });
		}
	}

	return json({ error: 'Unsupported sync step.' }, { status: 400 });
};
