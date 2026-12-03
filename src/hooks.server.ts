import { createServerClient } from '@supabase/ssr';
import type { Session, User } from '@supabase/supabase-js';
import { error, redirect } from '@sveltejs/kit';
import type { Handle, HandleFetch } from '@sveltejs/kit/hooks';
import {
	CUSTOMER_HOME_PATH,
	canAccessAdmin,
	getPostLoginRedirect,
	isCustomer,
	isSuperAdmin,
	type AppRole
} from '#lib/auth/rbac.ts';
import type { Database } from '#lib/database.types.ts';
import { isUserBanned } from '#lib/server/supabase-admin.ts';
import { getSupabaseConfig } from '#lib/supabase/config.ts';

export const handle: Handle = async ({ event, resolve }) => {
	const { url, key, isConfigured } = getSupabaseConfig();

	if (isConfigured) {
		event.locals.supabase = createServerClient<Database>(url, key, {
			cookies: {
				getAll: () => event.cookies.getAll(),
				setAll: (cookiesToSet) => {
					cookiesToSet.forEach(({ name, value, options }) => {
						try {
							event.cookies.set(name, value, { ...options, path: '/' });
						} catch {
							// Ignore cookie writes after response headers are sent
						}
					});
				}
			}
		});
	} else {
		event.locals.supabase = null;
	}

	let cachedSessionResult:
		| Promise<{
				session: Session | null;
				user: User | null;
				role: AppRole | null;
				deactivated?: boolean;
		  }>
		| undefined;

	event.locals.safeGetSession = () => {
		if (cachedSessionResult) {
			return cachedSessionResult;
		}

		cachedSessionResult = (async () => {
			if (!event.locals.supabase) {
				return { session: null, user: null, role: null };
			}

			const {
				data: { session }
			} = await event.locals.supabase.auth.getSession();

			if (!session) {
				return { session: null, user: null, role: null };
			}

			const {
				data: { user },
				error: userError
			} = await event.locals.supabase.auth.getUser();

			if (userError || !user) {
				return { session: null, user: null, role: null };
			}

			if (isUserBanned(user.banned_until)) {
				try {
					await event.locals.supabase.auth.signOut({ scope: 'local' });
				} catch {
					// Ignore signOut errors when clearing a deactivated session
				}
				return { session: null, user: null, role: null, deactivated: true };
			}

			const { data: roleRow } = await event.locals.supabase
				.from('user_roles')
				.select('role')
				.eq('user_id', user.id)
				.maybeSingle();

			return {
				session,
				user,
				role: roleRow?.role ?? null
			};
		})();

		return cachedSessionResult;
	};

	const pathname = event.url.pathname;
	const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');
	const isCustomerPath =
		pathname === CUSTOMER_HOME_PATH || pathname.startsWith(`${CUSTOMER_HOME_PATH}/`);
	const isLoginPath = pathname === '/admin/login';
	const isLogoutPath = pathname === '/admin/logout';
	const isUnauthorizedPath = pathname === '/admin/unauthorized';
	const isResetPasswordPath = pathname === '/admin/reset-password';
	const isUsersPath = pathname === '/admin/users' || pathname.startsWith('/admin/users/');
	const isProductsPath =
		pathname === '/admin/products' || pathname.startsWith('/admin/products/');
	const isSettingsPath =
		pathname === '/admin/settings' || pathname.startsWith('/admin/settings/');
	const isSuperAdminOnlyPath = isUsersPath || isProductsPath || isSettingsPath;

	if (isAdminPath && !isLogoutPath) {
		const { session, user, role, deactivated } = await event.locals.safeGetSession();

		if (isLoginPath) {
			if (session && user) {
				redirect(303, getPostLoginRedirect(role));
			}
		} else if (isUnauthorizedPath) {
			if (!session || !user) {
				redirect(303, deactivated ? '/admin/login?error=account_deactivated' : '/admin/login');
			}
			if (canAccessAdmin(role) || isCustomer(role)) {
				redirect(303, getPostLoginRedirect(role));
			}
		} else if (isResetPasswordPath) {
			if (!session || !user) {
				redirect(303, deactivated ? '/admin/login?error=account_deactivated' : '/admin/login');
			}
		} else {
			if (!session || !user) {
				if (deactivated) {
					redirect(303, '/admin/login?error=account_deactivated');
				}
				const redirectTo = encodeURIComponent(pathname + event.url.search);
				redirect(303, `/admin/login?redirectTo=${redirectTo}`);
			}

			if (!canAccessAdmin(role)) {
				redirect(303, getPostLoginRedirect(role));
			}

			if (isSuperAdminOnlyPath && !isSuperAdmin(role)) {
				error(403, 'Superadmin access required.');
			}
		}
	} else if (isCustomerPath) {
		const { session, user, role, deactivated } = await event.locals.safeGetSession();

		if (!session || !user) {
			redirect(303, deactivated ? '/admin/login?error=account_deactivated' : '/admin/login');
		}

		if (!isCustomer(role)) {
			redirect(303, getPostLoginRedirect(role));
		}
	}

	return resolve(event, {
		filterSerializedResponseHeaders(name) {
			return name === 'content-range' || name === 'x-supabase-api-version';
		}
	});
};

export const handleFetch: HandleFetch = async ({ request, fetch }) => {
	if (request.url.startsWith('https://login.microsoftonline.com/')) {
		return globalThis.fetch(request);
	}
	return fetch(request);
};
