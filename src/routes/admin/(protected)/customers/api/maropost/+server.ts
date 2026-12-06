import { json } from '@sveltejs/kit';
import { requireRole } from '#lib/server/auth.ts';
import {
	importOrRefreshMaropostCustomer,
	lookupMaropostCustomers,
	type MaropostLookupMode
} from '#lib/server/customer-maropost.ts';
import { getMaropostConfig, MaropostApiError } from '#lib/server/maropost.ts';
import type { RequestHandler } from './$types';

const VALID_MODES = new Set<MaropostLookupMode>(['username', 'email', 'company']);

export const POST: RequestHandler = async ({ request, locals, url, fetch }) => {
	const { user } = await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const action = typeof body.action === 'string' ? body.action.trim() : '';

	if (action === 'lookup') {
		const modeRaw = typeof body.mode === 'string' ? body.mode.trim() : 'username';
		if (!VALID_MODES.has(modeRaw as MaropostLookupMode)) {
			return json({ error: 'Invalid search mode.' }, { status: 400 });
		}
		const mode = modeRaw as MaropostLookupMode;

		const query = typeof body.query === 'string' ? body.query.trim() : '';
		if (!query) {
			return json({ error: 'Enter a search value.' }, { status: 400 });
		}
		if (query.length > 100) {
			return json({ error: 'Search query must be 100 characters or fewer.' }, { status: 400 });
		}

		const config = getMaropostConfig();
		if (!config.isConfigured) {
			return json(
				{
					error:
						'Maropost API credentials are not configured. Configure them under Settings -> Neto Maropost connection.'
				},
				{ status: 400 }
			);
		}

		try {
			const customers = await lookupMaropostCustomers({
				supabase,
				fetch,
				mode,
				query
			});
			return json({ customers });
		} catch (err) {
			const message =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: 'Failed to search Maropost customers.';
			const status = err instanceof MaropostApiError ? 502 : 500;
			return json({ error: message }, { status });
		}
	}

	if (action === 'import') {
		const username = typeof body.username === 'string' ? body.username.trim() : '';
		if (!username) {
			return json({ error: 'Username is required.' }, { status: 400 });
		}

		const config = getMaropostConfig();
		if (!config.isConfigured) {
			return json(
				{
					error:
						'Maropost API credentials are not configured. Configure them under Settings -> Neto Maropost connection.'
				},
				{ status: 400 }
			);
		}

		const result = await importOrRefreshMaropostCustomer({
			supabase,
			fetch,
			userId: user.id,
			username
		});

		if (!result.ok) {
			return json({ error: result.error }, { status: result.status });
		}

		return json(result);
	}

	return json({ error: 'Unsupported action.' }, { status: 400 });
};
