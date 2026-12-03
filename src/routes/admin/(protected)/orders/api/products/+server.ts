import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { lookupActiveProductsBySkus, searchActiveProducts } from '#lib/server/products.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const q = url.searchParams.get('q')?.trim() ?? '';
	const limitRaw = url.searchParams.get('limit')?.trim() ?? '';
	const parsedLimit = /^\d+$/.test(limitRaw) ? Number.parseInt(limitRaw, 10) : 12;
	const limit = Math.max(1, Math.min(parsedLimit, 25));

	const products = await searchActiveProducts(supabase, q, limit);
	return json({ products });
};

export const POST: RequestHandler = async ({ request, locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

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
		.slice(0, 500);

	const products = await lookupActiveProductsBySkus(supabase, skus);
	return json({ products });
};
