import { json } from '@sveltejs/kit';
import { ORDER_FIELD_LIMITS } from '#lib/orders/constants.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { MaropostApiError } from '#lib/server/maropost.ts';
import { refreshProductFromMaropost } from '#lib/server/products.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, url, fetch }) => {
	await requireAdmin(locals, url);
	const readClient = locals.supabase!;
	const writeClient = getSupabaseAdminClient() ?? readClient;

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const sku = typeof body.sku === 'string' ? body.sku.trim() : '';
	if (!sku || sku.length > ORDER_FIELD_LIMITS.sku) {
		return json({ error: 'A valid SKU is required.' }, { status: 400 });
	}

	try {
		const result = await refreshProductFromMaropost({
			readClient,
			writeClient,
			fetch,
			sku
		});
		return json(result);
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to refresh product from Maropost.';
		const status = err instanceof MaropostApiError ? 502 : 500;
		return json({ error: message }, { status });
	}
};
