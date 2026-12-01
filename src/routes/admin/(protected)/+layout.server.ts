import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals: { safeGetSession }, url }) => {
	const { session, user } = await safeGetSession();

	if (!session || !user) {
		const redirectTo = encodeURIComponent(url.pathname + url.search);
		redirect(303, `/admin/login?redirectTo=${redirectTo}`);
	}

	return {
		user
	};
};
