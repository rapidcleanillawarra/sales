import { requireAdmin } from '#lib/server/auth.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const { count } = await supabase
		.from('customers')
		.select('id', { count: 'exact', head: true });

	return {
		customerCount: count ?? 0
	};
};
