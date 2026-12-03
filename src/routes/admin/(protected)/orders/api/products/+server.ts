import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { searchActiveProducts } from '#lib/server/products.ts';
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
