import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { MaropostApiError } from '#lib/server/maropost.ts';
import {
	executeOrderMaropostPush,
	previewOrderMaropostSplit
} from '#lib/server/maropost-orders.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, url, fetch }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;
	const writeClient = getSupabaseAdminClient() ?? supabase;

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const action = typeof body.action === 'string' ? body.action.trim() : '';
	const rawOrderId = body.orderId;
	const orderId =
		typeof rawOrderId === 'number' && Number.isSafeInteger(rawOrderId) && rawOrderId > 0
			? rawOrderId
			: null;

	if (!orderId) {
		return json({ error: 'A valid orderId is required.' }, { status: 400 });
	}

	try {
		if (action === 'preview') {
			const result = await previewOrderMaropostSplit({
				supabase,
				fetch,
				orderId
			});
			if (!result.ok) {
				return json({ error: result.error }, { status: result.status });
			}
			return json(result);
		}

		if (action === 'submit') {
			const holdWholeOrder = Boolean(body.holdWholeOrder);
			const ignoreBackorderLineIds = Array.isArray(body.ignoreBackorderLineIds)
				? body.ignoreBackorderLineIds.filter(
						(id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
					)
				: undefined;
			const result = await executeOrderMaropostPush({
				supabase,
				writeClient,
				fetch,
				orderId,
				holdWholeOrder,
				ignoreBackorderLineIds
			});
			if (!result.ok) {
				return json({ error: result.error }, { status: result.status });
			}
			return json(result);
		}

		return json({ error: 'Unsupported action. Use "preview" or "submit".' }, { status: 400 });
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to process Maropost order request.';
		const status = err instanceof MaropostApiError ? 502 : 500;
		return json({ error: message }, { status });
	}
};
