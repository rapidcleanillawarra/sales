import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '#lib/server/auth.ts';
import { listBrochures } from '#lib/server/brochures.ts';

export const GET: RequestHandler = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;
	const query = url.searchParams.get('q')?.trim() ?? '';

	try {
		const brochures = await listBrochures(supabase, { activeOnly: true, query });
		return json({ ok: true, brochures });
	} catch (err) {
		return json(
			{ error: err instanceof Error ? err.message : 'Failed to load brochures.' },
			{ status: 500 }
		);
	}
};
