import type { EmailOtpType } from '@supabase/supabase-js';
import { redirect } from '@sveltejs/kit';
import { getPostLoginRedirect } from '#lib/auth/rbac.ts';
import type { RequestHandler } from './$types';

const ALLOWED_OTP_TYPES = new Set<string>([
	'signup',
	'invite',
	'magiclink',
	'recovery',
	'email_change',
	'email'
]);

function sanitizeAdminNext(next: string | null): string {
	if (!next) return '/admin';
	if (next.startsWith('/admin') && !next.startsWith('//') && !next.startsWith('/admin/login')) {
		return next;
	}
	return '/admin';
}

export const GET: RequestHandler = async ({ url, locals }) => {
	const code = url.searchParams.get('code');
	const tokenHash = url.searchParams.get('token_hash');
	const type = url.searchParams.get('type');
	const safeNext = sanitizeAdminNext(url.searchParams.get('next'));

	if (locals.supabase) {
		if (code) {
			const { data, error } = await locals.supabase.auth.exchangeCodeForSession(code);
			if (!error) {
				let destination = safeNext;
				if (safeNext !== '/admin/reset-password' && data.user?.id) {
					const { data: roleRow, error: roleError } = await locals.supabase
						.from('user_roles')
						.select('role')
						.eq('user_id', data.user.id)
						.maybeSingle();

					if (!roleError) {
						destination = getPostLoginRedirect(roleRow?.role ?? null, safeNext);
					}
				}
				redirect(303, destination);
			}
		} else if (tokenHash && type && ALLOWED_OTP_TYPES.has(type)) {
			const { data, error } = await locals.supabase.auth.verifyOtp({
				token_hash: tokenHash,
				type: type as EmailOtpType
			});
			if (!error) {
				let destination = safeNext;
				if (safeNext !== '/admin/reset-password' && data.user?.id) {
					const { data: roleRow, error: roleError } = await locals.supabase
						.from('user_roles')
						.select('role')
						.eq('user_id', data.user.id)
						.maybeSingle();

					if (!roleError) {
						destination = getPostLoginRedirect(roleRow?.role ?? null, safeNext);
					}
				}
				redirect(303, destination);
			}
		}
	}

	redirect(303, '/admin/login?error=auth_callback_failed');
};
