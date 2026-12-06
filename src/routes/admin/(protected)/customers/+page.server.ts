import { fail } from '@sveltejs/kit';
import type { MaropostSyncStatus } from '#lib/customers/constants.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { syncCustomerToMaropost } from '#lib/server/customer-maropost.ts';
import { loadAccountManagers, sanitizeSearchQuery } from '#lib/server/customers.ts';
import { getMaropostConfig } from '#lib/server/maropost.ts';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 25;
const VALID_SYNC_FILTERS = new Set<MaropostSyncStatus>(['synced', 'failed', 'local_only', 'pending']);

export interface CustomerSyncErrorRow {
	id: number;
	username: string;
	company: string | null;
	first_name: string | null;
	last_name: string | null;
	email: string;
	maropost_sync_error: string | null;
	updated_at: string;
}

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
	maropost_linked: boolean;
	maropost_sync_status: MaropostSyncStatus;
	maropost_sync_error: string | null;
	maropost_last_synced_at: string | null;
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
	const rawSync = url.searchParams.get('sync')?.trim() ?? '';
	const sync = VALID_SYNC_FILTERS.has(rawSync as MaropostSyncStatus) ? rawSync : '';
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
			maropost_linked,
			maropost_sync_status,
			maropost_sync_error,
			maropost_last_synced_at,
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

	if (sync) {
		query = query.eq('maropost_sync_status', sync);
	}

	const failedSyncQuery = supabase
		.from('customers')
		.select(
			'id, username, company, first_name, last_name, email, maropost_sync_error, updated_at',
			{ count: 'exact' }
		)
		.eq('maropost_sync_status', 'failed')
		.order('updated_at', { ascending: false })
		.limit(20);

	const [customersRes, accountManagers, failedSyncRes] = await Promise.all([
		query,
		loadAccountManagers(supabase),
		failedSyncQuery
	]);
	const isMaropostConfigured = getMaropostConfig().isConfigured;

	const failedSyncCustomers: CustomerSyncErrorRow[] = (failedSyncRes.data ?? []).map((row) => ({
		id: row.id,
		username: row.username,
		company: row.company,
		first_name: row.first_name,
		last_name: row.last_name,
		email: row.email,
		maropost_sync_error: row.maropost_sync_error ?? null,
		updated_at: row.updated_at
	}));
	const failedSyncCount = failedSyncRes.count ?? failedSyncCustomers.length;

	if (customersRes.error) {
		return {
			customers: [] as CustomerListRow[],
			totalCount: 0,
			page,
			pageSize: PAGE_SIZE,
			filters: { q, group, manager, sync },
			accountManagers,
			failedSyncCustomers,
			failedSyncCount,
			deleted,
			isMaropostConfigured,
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
		maropost_linked: Boolean(row.maropost_linked),
		maropost_sync_status: (row.maropost_sync_status ?? 'local_only') as MaropostSyncStatus,
		maropost_sync_error: row.maropost_sync_error ?? null,
		maropost_last_synced_at: row.maropost_last_synced_at ?? null,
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
		filters: { q, group, manager, sync },
		accountManagers,
		failedSyncCustomers,
		failedSyncCount,
		deleted,
		isMaropostConfigured,
		loadError: null
	};
};

export const actions: Actions = {
	retrySync: async ({ request, locals, url, fetch }) => {
		await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const customerIdRaw = String(formData.get('customerId') ?? '').trim();
		const customerId = Number.parseInt(customerIdRaw, 10);

		if (!Number.isInteger(customerId) || customerId <= 0) {
			return fail(400, { error: 'Invalid customer ID.' });
		}

		const syncResult = await syncCustomerToMaropost({
			supabase,
			fetch,
			customerId,
			mode: 'retry'
		});

		if (!syncResult.ok) {
			return fail(502, { error: syncResult.error });
		}

		return { retrySuccess: true, customerId };
	},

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
