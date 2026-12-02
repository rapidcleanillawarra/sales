import { fail } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { loadAccountManagers, sanitizeSearchQuery } from '#lib/server/customers.ts';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 25;

export interface CustomerListRow {
	id: number;
	username: string;
	company: string | null;
	first_name: string | null;
	last_name: string | null;
	email: string;
	phone: string | null;
	user_group: string;
	default_invoice_terms: string;
	default_discount_percentage: number;
	created_at: string;
	account_manager: {
		id: string;
		full_name: string | null;
		email: string;
	} | null;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const q = url.searchParams.get('q')?.trim() ?? '';
	const group = url.searchParams.get('group')?.trim() ?? '';
	const manager = url.searchParams.get('manager')?.trim() ?? '';
	const deleted = url.searchParams.get('deleted') === '1';

	const rawPage = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
	const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
	const from = (page - 1) * PAGE_SIZE;
	const to = from + PAGE_SIZE - 1;

	let query = supabase
		.from('customers')
		.select(
			`
			id,
			username,
			company,
			first_name,
			last_name,
			email,
			phone,
			user_group,
			default_invoice_terms,
			default_discount_percentage,
			created_at,
			account_manager:profiles!customers_account_manager_id_fkey(id, full_name, email)
		`,
			{ count: 'exact' }
		)
		.order('created_at', { ascending: false })
		.range(from, to);

	const sanitizedQuery = sanitizeSearchQuery(q);
	if (sanitizedQuery) {
		const pattern = `%${sanitizedQuery}%`;
		query = query.or(
			`username.ilike.${pattern},company.ilike.${pattern},first_name.ilike.${pattern},last_name.ilike.${pattern},email.ilike.${pattern},phone.ilike.${pattern},abn_acn.ilike.${pattern}`
		);
	}

	if (group) {
		query = query.eq('user_group', group);
	}

	if (manager === 'unassigned') {
		query = query.is('account_manager_id', null);
	} else if (manager) {
		query = query.eq('account_manager_id', manager);
	}

	const [customersRes, accountManagers] = await Promise.all([query, loadAccountManagers(supabase)]);

	if (customersRes.error) {
		return {
			customers: [] as CustomerListRow[],
			totalCount: 0,
			page,
			pageSize: PAGE_SIZE,
			filters: { q, group, manager },
			accountManagers,
			deleted,
			loadError: customersRes.error.message
		};
	}

	const customers: CustomerListRow[] = (customersRes.data ?? []).map((row) => ({
		id: row.id,
		username: row.username,
		company: row.company,
		first_name: row.first_name,
		last_name: row.last_name,
		email: row.email,
		phone: row.phone,
		user_group: row.user_group,
		default_invoice_terms: row.default_invoice_terms,
		default_discount_percentage: Number(row.default_discount_percentage ?? 0),
		created_at: row.created_at,
		account_manager: Array.isArray(row.account_manager)
			? (row.account_manager[0] ?? null)
			: (row.account_manager ?? null)
	}));

	return {
		customers,
		totalCount: customersRes.count ?? customers.length,
		page,
		pageSize: PAGE_SIZE,
		filters: { q, group, manager },
		accountManagers,
		deleted,
		loadError: null
	};
};

export const actions: Actions = {
	delete: async ({ request, locals, url }) => {
		await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const customerIdRaw = String(formData.get('customerId') ?? '').trim();
		const customerId = Number.parseInt(customerIdRaw, 10);

		if (!Number.isInteger(customerId) || customerId <= 0) {
			return fail(400, { error: 'Invalid customer ID.' });
		}

		const { error: deleteError } = await supabase.from('customers').delete().eq('id', customerId);

		if (deleteError) {
			return fail(500, { error: deleteError.message });
		}

		return { deleted: true };
	}
};
