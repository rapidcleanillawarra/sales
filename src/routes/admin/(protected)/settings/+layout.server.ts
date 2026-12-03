import { requireRole } from '#lib/server/auth.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	return {};
};
