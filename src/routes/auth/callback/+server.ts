import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

function sanitizeAdminNext(next: string | null): string {
	if (!next) return '/admin';
	if (next.startsWith('/admin') && !next.startsWith('//') && !next.startsWith('/admin/login')) {
		return next;
	}
	return '/admin';
}

export const GET: RequestHandler = async ({ url, locals }) => {
	const code = url.searchParams.get('code');
	const safeNext = sanitizeAdminNext(url.searchParams.get('next'));

	if (code && locals.supabase) {
		const { error } = await locals.supabase.auth.exchangeCodeForSession(code);
		if (!error) {
			redirect(303, safeNext);
		}
	}

	redirect(303, '/admin/login?error=auth_callback_failed');
};
