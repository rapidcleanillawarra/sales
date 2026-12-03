import { error, redirect } from '@sveltejs/kit';
import type { Session, User } from '@supabase/supabase-js';
import { canAccessAdmin, getPostLoginRedirect, hasRole, type AppRole } from '#lib/auth/rbac.ts';

export interface AuthenticatedAdmin {
	session: Session;
	user: User;
	role: AppRole;
}

export async function requireAdmin(locals: App.Locals, url: URL): Promise<AuthenticatedAdmin> {
	const { session, user, role } = await locals.safeGetSession();

	if (!session || !user) {
		const redirectTo = encodeURIComponent(url.pathname + url.search);
		redirect(303, `/admin/login?redirectTo=${redirectTo}`);
	}

	if (!canAccessAdmin(role) || !role) {
		redirect(303, getPostLoginRedirect(role));
	}

	return { session, user, role };
}

export async function requireRole(
	locals: App.Locals,
	url: URL,
	allowedRoles: readonly AppRole[]
): Promise<AuthenticatedAdmin> {
	const admin = await requireAdmin(locals, url);

	if (!hasRole(admin.role, allowedRoles)) {
		error(403, 'You do not have permission to access this page.');
	}

	return admin;
}
