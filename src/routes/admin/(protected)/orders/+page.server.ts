import { fail } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { sanitizeSearchQuery } from '#lib/server/customers.ts';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 25;

export interface OrderListRow {
	id: number;
	order_number: string;
	order_type: string;
	status: string;
	customer_id: number | null;
	billing_company: string | null;
	billing_first_name: string | null;
	billing_last_name: string | null;
	billing_email: string | null;
	shipping_company: string | null;
	shipping_first_name: string | null;
	shipping_last_name: string | null;
	purchase_order_number: string | null;
	grand_total: number;
	amount_owed: number;
	created_at: string;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const q = url.searchParams.get('q')?.trim() ?? '';
	const type = url.searchParams.get('type')?.trim() ?? '';
	const status = url.searchParams.get('status')?.trim() ?? '';
	const deleted = url.searchParams.get('deleted') === '1';

	const rawPage = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
	const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
	const from = (page - 1) * PAGE_SIZE;
	const to = from + PAGE_SIZE - 1;

	let query = supabase
		.from('orders')
		.select(
			`
			id,
			order_number,
			order_type,
			status,
			customer_id,
			billing_company,
			billing_first_name,
			billing_last_name,
			billing_email,
			shipping_company,
			shipping_first_name,
			shipping_last_name,
			purchase_order_number,
			grand_total,
			amount_owed,
			created_at
		`,
			{ count: 'exact' }
		)
		.order('created_at', { ascending: false })
		.range(from, to);

	const sanitizedQuery = sanitizeSearchQuery(q);
	if (sanitizedQuery) {
		const pattern = `%${sanitizedQuery}%`;
		query = query.or(
			`order_number.ilike.${pattern},billing_company.ilike.${pattern},billing_first_name.ilike.${pattern},billing_last_name.ilike.${pattern},billing_email.ilike.${pattern},shipping_company.ilike.${pattern},purchase_order_number.ilike.${pattern}`
		);
	}

	if (type) {
		query = query.eq('order_type', type);
	}

	if (status) {
		query = query.eq('status', status);
	}

	const { data, count, error } = await query;

	if (error) {
		return {
			orders: [] as OrderListRow[],
			totalCount: 0,
			page,
			pageSize: PAGE_SIZE,
			filters: { q, type, status },
			deleted,
			loadError: error.message
		};
	}

	const orders: OrderListRow[] = (data ?? []).map((row) => ({
		id: row.id,
		order_number: row.order_number,
		order_type: row.order_type,
		status: row.status,
		customer_id: row.customer_id,
		billing_company: row.billing_company,
		billing_first_name: row.billing_first_name,
		billing_last_name: row.billing_last_name,
		billing_email: row.billing_email,
		shipping_company: row.shipping_company,
		shipping_first_name: row.shipping_first_name,
		shipping_last_name: row.shipping_last_name,
		purchase_order_number: row.purchase_order_number,
		grand_total: Number(row.grand_total ?? 0),
		amount_owed: Number(row.amount_owed ?? 0),
		created_at: row.created_at
	}));

	return {
		orders,
		totalCount: count ?? orders.length,
		page,
		pageSize: PAGE_SIZE,
		filters: { q, type, status },
		deleted,
		loadError: null
	};
};

export const actions: Actions = {
	delete: async ({ request, locals, url }) => {
		await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const orderIdRaw = String(formData.get('orderId') ?? '').trim();
		const orderId = Number.parseInt(orderIdRaw, 10);

		if (!Number.isInteger(orderId) || orderId <= 0) {
			return fail(400, { error: 'Invalid order ID.' });
		}

		const { error: deleteError } = await supabase.from('orders').delete().eq('id', orderId);

		if (deleteError) {
			return fail(500, { error: deleteError.message });
		}

		return { deleted: true };
	}
};
