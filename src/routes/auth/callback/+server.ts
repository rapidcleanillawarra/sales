import type { EmailOtpType } from '@supabase/supabase-js';
import { redirect } from '@sveltejs/kit';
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
			const { error } = await locals.supabase.auth.exchangeCodeForSession(code);
			if (!error) {
				redirect(303, safeNext);
			}
		} else if (tokenHash && type && ALLOWED_OTP_TYPES.has(type)) {
			const { error } = await locals.supabase.auth.verifyOtp({
				token_hash: tokenHash,
				type: type as EmailOtpType
			});
			if (!error) {
				redirect(303, safeNext);
			}
		}
	}

	redirect(303, '/admin/login?error=auth_callback_failed');
};
