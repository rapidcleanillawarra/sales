import { requireAdmin } from '#lib/server/auth.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	const { user, role } = await requireAdmin(locals, url);

	return {
		user,
		role
	};
};
