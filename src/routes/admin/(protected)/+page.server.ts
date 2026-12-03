import { requireAdmin } from '#lib/server/auth.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const [customerRes, activeOrdersRes] = await Promise.all([
		supabase.from('customers').select('id', { count: 'exact', head: true }),
		supabase
			.from('orders')
			.select('id', { count: 'exact', head: true })
			.not('status', 'in', '("Completed","Cancelled")')
	]);

	return {
		customerCount: customerRes.count ?? 0,
		activeOrderCount: activeOrdersRes.count ?? 0
	};
};
