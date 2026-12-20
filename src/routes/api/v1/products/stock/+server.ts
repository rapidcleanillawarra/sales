import { json } from '@sveltejs/kit';
import { readAgentJsonBody, requireAgentApiAuth } from '#lib/server/agent-api.ts';
import { MaropostApiError } from '#lib/server/maropost.ts';
import { fetchMaropostProductStock } from '#lib/server/maropost-products.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, fetch }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;

	const bodyRes = await readAgentJsonBody(request);
	if (!bodyRes.ok) return bodyRes.response;

	const rawSkus = Array.isArray(bodyRes.body.skus) ? bodyRes.body.skus : null;
	if (!rawSkus) {
		return json({ ok: false, error: 'skus must be an array of SKU strings.' }, { status: 400 });
	}

	const skus = rawSkus
		.filter((value): value is string => typeof value === 'string')
		.map((value) => value.trim())
		.filter(Boolean)
		.slice(0, 200);

	try {
		const result = await fetchMaropostProductStock({ fetch, skus });
		return json({ ok: true, ...result });
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to fetch product stock from Maropost.';
		return json({ ok: false, error: message }, { status: 502 });
	}
};
