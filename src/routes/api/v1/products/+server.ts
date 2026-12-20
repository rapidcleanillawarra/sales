import { json } from '@sveltejs/kit';
import { requireAgentApiAuth } from '#lib/server/agent-api.ts';
import { lookupActiveProductsBySkus, searchActiveProducts } from '#lib/server/products.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, url }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const skusRaw = url.searchParams.get('skus')?.trim() ?? '';
	if (skusRaw) {
		const skus = skusRaw
			.split(',')
			.map((value) => value.trim())
			.filter(Boolean)
			.slice(0, 200);
		if (skus.length === 0) {
			return json({ ok: true, products: [] });
		}
		const products = await lookupActiveProductsBySkus(supabase, skus);
		return json({ ok: true, products });
	}

	const q = url.searchParams.get('q')?.trim() ?? '';
	const limitRaw = url.searchParams.get('limit')?.trim() ?? '';
	const parsedLimit = /^\d+$/.test(limitRaw) ? Number.parseInt(limitRaw, 10) : 20;
	const limit = Math.max(1, Math.min(parsedLimit, 50));

	const products = await searchActiveProducts(supabase, q, limit);
	return json({ ok: true, products });
};
