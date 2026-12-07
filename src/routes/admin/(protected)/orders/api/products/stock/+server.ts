import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { MaropostApiError } from '#lib/server/maropost.ts';
import { fetchMaropostProductStock } from '#lib/server/maropost-products.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, url, fetch }) => {
	await requireAdmin(locals, url);

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const rawSkus = Array.isArray(body.skus) ? body.skus : [];
	const skus = rawSkus
		.filter((value): value is string => typeof value === 'string')
		.map((value) => value.trim())
		.filter(Boolean)
		.slice(0, 200);

	try {
		const result = await fetchMaropostProductStock({ fetch, skus });
		return json(result);
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to fetch product stock from Maropost.';
		return json({ error: message }, { status: 502 });
	}
};
