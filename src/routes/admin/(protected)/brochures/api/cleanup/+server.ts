import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '#lib/server/auth.ts';
import { cleanupBrochureStoragePaths } from '#lib/server/brochures.ts';

export const POST: RequestHandler = async ({ locals, request, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	let body: { paths?: unknown };
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const paths = Array.isArray(body.paths)
		? body.paths.filter((p): p is string => typeof p === 'string').slice(0, 10)
		: [];

	await cleanupBrochureStoragePaths(supabase, paths);
	return json({ ok: true });
};
