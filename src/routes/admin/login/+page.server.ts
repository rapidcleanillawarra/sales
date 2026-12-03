import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

function sanitizeRedirect(value: string | null): string {
	if (!value) return '/admin';
	if (value.startsWith('/admin') && !value.startsWith('//') && !value.startsWith('/admin/login')) {
		return value;
	}
	return '/admin';
}

export const load: PageServerLoad = async ({ url }) => {
	return {
		redirectTo: sanitizeRedirect(url.searchParams.get('redirectTo')),
		authError: url.searchParams.get('error'),
		resetSuccess: url.searchParams.get('reset') === 'success'
	};
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const formData = await request.formData();
		const email = String(formData.get('email') ?? '').trim();
		const password = String(formData.get('password') ?? '');
		const redirectTo = sanitizeRedirect(String(formData.get('redirectTo') ?? ''));

		if (!email || !password) {
			return fail(400, {
				email,
				error: 'Please enter both your email and password.'
			});
		}

		if (!locals.supabase) {
			return fail(503, {
				email,
				error: 'Supabase is not configured. Set PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY in .env.'
			});
		}

		const { error } = await locals.supabase.auth.signInWithPassword({
			email,
			password
		});

		if (error) {
			const isBannedError =
				error.code === 'user_banned' || /banned/i.test(error.message ?? '');
			return fail(400, {
				email,
				error: isBannedError
					? 'This account has been deactivated. Please contact an administrator.'
					: error.message
			});
		}

		redirect(303, redirectTo);
	}
};
