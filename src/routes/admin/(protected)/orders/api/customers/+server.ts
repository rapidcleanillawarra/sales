import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { loadCustomerWithAddresses, searchCustomersWithAddresses } from '#lib/server/orders.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const idRaw = url.searchParams.get('id')?.trim() ?? '';
	if (idRaw) {
		if (!/^\d+$/.test(idRaw)) {
			return json({ customer: null }, { status: 400 });
		}
		const customer = await loadCustomerWithAddresses(supabase, Number.parseInt(idRaw, 10));
		return json({ customer });
	}

	const q = url.searchParams.get('q')?.trim() ?? '';
	const customers = await searchCustomersWithAddresses(supabase, q, 10);
	return json({ customers });
};
