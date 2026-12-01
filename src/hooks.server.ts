import { createServerClient } from '@supabase/ssr';
import type { Session, User } from '@supabase/supabase-js';
import { redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { getSupabaseConfig } from '#lib/supabase/config.ts';

export const handle: Handle = async ({ event, resolve }) => {
	const { url, key, isConfigured } = getSupabaseConfig();

	if (isConfigured) {
		event.locals.supabase = createServerClient(url, key, {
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

	let cachedSessionResult: Promise<{ session: Session | null; user: User | null }> | undefined;

	event.locals.safeGetSession = () => {
		if (cachedSessionResult) {
			return cachedSessionResult;
		}

		cachedSessionResult = (async () => {
			if (!event.locals.supabase) {
				return { session: null, user: null };
			}

			const {
				data: { session }
			} = await event.locals.supabase.auth.getSession();

			if (!session) {
				return { session: null, user: null };
			}

			const {
				data: { user },
				error
			} = await event.locals.supabase.auth.getUser();

			if (error || !user) {
				return { session: null, user: null };
			}

			return { session, user };
		})();

		return cachedSessionResult;
	};

	const pathname = event.url.pathname;
	const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');
	const isLoginPath = pathname === '/admin/login';
	const isLogoutPath = pathname === '/admin/logout';

	if (isAdminPath) {
		if (!isLoginPath && !isLogoutPath) {
			const { session, user } = await event.locals.safeGetSession();
			if (!session || !user) {
				const redirectTo = encodeURIComponent(pathname + event.url.search);
				redirect(303, `/admin/login?redirectTo=${redirectTo}`);
			}
		} else if (isLoginPath) {
			const { session, user } = await event.locals.safeGetSession();
			if (session && user) {
				redirect(303, '/admin');
			}
		}
	}

	return resolve(event, {
		filterSerializedResponseHeaders(name) {
			return name === 'content-range' || name === 'x-supabase-api-version';
		}
	});
};
