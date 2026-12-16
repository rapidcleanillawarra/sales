import { createDefaultCompanyProfile } from '#lib/company-profile.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { getCompanyProfile } from '#lib/server/company-profile.ts';
import { loadUserNotificationsSummary } from '#lib/server/notifications.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	const { user, role } = await requireAdmin(locals, url);
	const [companyProfile, notificationsSummary] = await Promise.all([
		getCompanyProfile(locals.supabase).catch(() => createDefaultCompanyProfile()),
		locals.supabase
			? loadUserNotificationsSummary(locals.supabase, user.id).catch(() => ({
					unreadCount: 0,
					orderUnreadCounts: {}
				}))
			: Promise.resolve({ unreadCount: 0, orderUnreadCounts: {} })
	]);

	return {
		user,
		role,
		companyProfile,
		notificationsSummary
	};
};
