import { json } from '@sveltejs/kit';
import { requireRole } from '#lib/server/auth.ts';
import { MaropostApiError } from '#lib/server/maropost.ts';
import { fetchAllMaropostSuppliers } from '#lib/server/suppliers.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url, fetch }) => {
	await requireRole(locals, url, ['superadmin']);

	try {
		const result = await fetchAllMaropostSuppliers({ fetch });
		return json(result, {
			headers: {
				'Cache-Control': 'private, max-age=300'
			}
		});
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to load suppliers from Maropost.';
		const status = err instanceof MaropostApiError ? 502 : 500;
		return json({ error: message }, { status });
	}
};
