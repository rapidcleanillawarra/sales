import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { checkCustomerAvailability } from '#lib/server/customer-maropost.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, url, fetch }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const username = typeof body.username === 'string' ? body.username.trim() : '';
	const email = typeof body.email === 'string' ? body.email.trim() : '';

	const result = await checkCustomerAvailability({
		supabase,
		fetch,
		username: username || null,
		email: email || null
	});

	return json(result);
};
