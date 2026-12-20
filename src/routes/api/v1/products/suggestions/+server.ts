import { json } from '@sveltejs/kit';
import { requireAgentApiAuth } from '#lib/server/agent-api.ts';
import { getOrderProductSuggestions } from '#lib/server/order-history-sync.ts';
import type { RequestHandler } from './$types';

interface MatchedCustomerSummary {
	id: number;
	username: string;
	email: string;
	company: string | null;
}

export const GET: RequestHandler = async ({ request, url }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const modeParam = url.searchParams.get('mode')?.trim().toLowerCase() ?? 'top';
	const mode: 'top' | 'recent' = modeParam === 'recent' ? 'recent' : 'top';

	const limitRaw = url.searchParams.get('limit')?.trim() ?? '';
	const parsedLimit = /^\d+$/.test(limitRaw) ? Number.parseInt(limitRaw, 10) : 15;
	const limit = Math.max(1, Math.min(parsedLimit, 50));

	const customerIdRaw =
		(url.searchParams.get('customer_id') ?? url.searchParams.get('customerId') ?? '').trim();
	const customerUsernameRaw =
		(
			url.searchParams.get('customer_username') ??
			url.searchParams.get('customerUsername') ??
			''
		).trim();
	const customerEmailRaw =
		(url.searchParams.get('customer_email') ?? url.searchParams.get('customerEmail') ?? '').trim();

	const strictCustomerRaw =
		(
			url.searchParams.get('strict_customer') ??
			url.searchParams.get('strictCustomer') ??
			''
		)
			.trim()
			.toLowerCase();
	const strictCustomer = strictCustomerRaw === 'true' || strictCustomerRaw === '1';

	const fallbackParam = url.searchParams.get('fallback')?.trim().toLowerCase() ?? 'none';
	const fallbackToCatalog = fallbackParam === 'catalog';

	let customerId: number | null = null;
	let customerUsername: string | null = customerUsernameRaw || null;
	let matchedCustomer: MatchedCustomerSummary | null = null;

	if (customerIdRaw) {
		if (!/^\d+$/.test(customerIdRaw)) {
			return json(
				{ ok: false, error: 'customer_id must be a positive integer.' },
				{ status: 400 }
			);
		}
		customerId = Number.parseInt(customerIdRaw, 10);
		if (!Number.isSafeInteger(customerId) || customerId <= 0) {
			return json(
				{ ok: false, error: 'customer_id must be a positive integer.' },
				{ status: 400 }
			);
		}

		const { data, error } = await supabase
			.from('customers')
			.select('id, username, email, company')
			.eq('id', customerId)
			.maybeSingle();

		if (error) {
			return json({ ok: false, error: error.message }, { status: 500 });
		}
		if (!data) {
			return json({ ok: false, error: `Customer ${customerId} not found.` }, { status: 404 });
		}

		matchedCustomer = data;
		customerUsername = data.username?.trim() || customerUsername;
	} else if (customerEmailRaw) {
		const { data, error } = await supabase
			.from('customers')
			.select('id, username, email, company')
			.ilike('email', customerEmailRaw)
			.limit(1)
			.maybeSingle();

		if (error) {
			return json({ ok: false, error: error.message }, { status: 500 });
		}
		if (!data) {
			return json(
				{ ok: false, error: `Customer with email "${customerEmailRaw}" not found.` },
				{ status: 404 }
			);
		}

		matchedCustomer = data;
		customerId = data.id;
		customerUsername = data.username?.trim() || customerUsername;
	} else if (customerUsernameRaw) {
		const { data, error } = await supabase
			.from('customers')
			.select('id, username, email, company')
			.ilike('username', customerUsernameRaw)
			.limit(1)
			.maybeSingle();

		if (error) {
			return json({ ok: false, error: error.message }, { status: 500 });
		}
		if (data) {
			matchedCustomer = data;
			customerId = data.id;
			customerUsername = data.username?.trim() || customerUsernameRaw;
		}
	}

	const result = await getOrderProductSuggestions(supabase, {
		mode,
		customerId,
		customerUsername,
		limit,
		fallbackToCatalog,
		strictCustomer
	});

	return json({
		ok: true,
		mode: result.mode,
		scope: result.scope,
		customer_has_history: result.customerHasHistory,
		has_any_history: result.hasAnyHistory,
		customer: matchedCustomer,
		products: result.products
	});
};
