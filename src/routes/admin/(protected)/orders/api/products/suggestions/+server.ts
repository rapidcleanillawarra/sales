import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { getOrderProductSuggestions } from '#lib/server/order-history-sync.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const modeParam = url.searchParams.get('mode')?.trim().toLowerCase() ?? 'top';
	const mode: 'top' | 'recent' = modeParam === 'recent' ? 'recent' : 'top';

	const limitRaw = url.searchParams.get('limit')?.trim() ?? '';
	const parsedLimit = /^\d+$/.test(limitRaw) ? Number.parseInt(limitRaw, 10) : 15;
	const limit = Math.max(1, Math.min(parsedLimit, 25));

	const customerIdRaw = url.searchParams.get('customerId')?.trim() ?? '';
	const customerId = /^\d+$/.test(customerIdRaw) ? Number.parseInt(customerIdRaw, 10) : null;

	const customerUsernameRaw = url.searchParams.get('customerUsername')?.trim() ?? '';
	const customerUsername = customerUsernameRaw || null;

	const fallbackParam = url.searchParams.get('fallback')?.trim().toLowerCase() ?? 'none';
	const fallbackToCatalog = fallbackParam === 'catalog';

	const result = await getOrderProductSuggestions(supabase, {
		mode,
		customerId,
		customerUsername,
		limit,
		fallbackToCatalog
	});

	return json(result);
};
