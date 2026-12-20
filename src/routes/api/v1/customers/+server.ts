import { json } from '@sveltejs/kit';
import { requireAgentApiAuth } from '#lib/server/agent-api.ts';
import { loadCustomerWithAddresses, searchCustomersWithAddresses } from '#lib/server/orders.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, url }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const idRaw = url.searchParams.get('id')?.trim() ?? '';
	if (idRaw) {
		if (!/^\d+$/.test(idRaw)) {
			return json({ ok: false, error: 'id must be a positive integer.' }, { status: 400 });
		}
		const customer = await loadCustomerWithAddresses(supabase, Number.parseInt(idRaw, 10));
		if (!customer) {
			return json({ ok: false, error: `Customer ${idRaw} not found.` }, { status: 404 });
		}
		return json({ ok: true, customer });
	}

	const usernameRaw = url.searchParams.get('username')?.trim() ?? '';
	if (usernameRaw) {
		const { data, error } = await supabase
			.from('customers')
			.select('id')
			.ilike('username', usernameRaw)
			.limit(1)
			.maybeSingle();
		if (error) {
			return json({ ok: false, error: error.message }, { status: 500 });
		}
		if (!data) {
			return json(
				{ ok: false, error: `Customer with username "${usernameRaw}" not found.` },
				{ status: 404 }
			);
		}
		const customer = await loadCustomerWithAddresses(supabase, data.id);
		return json({ ok: true, customer });
	}

	const emailRaw = url.searchParams.get('email')?.trim() ?? '';
	if (emailRaw) {
		const { data, error } = await supabase
			.from('customers')
			.select('id')
			.ilike('email', emailRaw)
			.limit(1)
			.maybeSingle();
		if (error) {
			return json({ ok: false, error: error.message }, { status: 500 });
		}
		if (!data) {
			return json(
				{ ok: false, error: `Customer with email "${emailRaw}" not found.` },
				{ status: 404 }
			);
		}
		const customer = await loadCustomerWithAddresses(supabase, data.id);
		return json({ ok: true, customer });
	}

	const q = url.searchParams.get('q')?.trim() ?? '';
	const limitRaw = url.searchParams.get('limit')?.trim() ?? '';
	const parsedLimit = /^\d+$/.test(limitRaw) ? Number.parseInt(limitRaw, 10) : 10;
	const limit = Math.max(1, Math.min(parsedLimit, 50));

	const customers = await searchCustomersWithAddresses(supabase, q, limit);
	return json({ ok: true, customers });
};
