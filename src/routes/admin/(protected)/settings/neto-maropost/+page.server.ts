import { fail } from '@sveltejs/kit';
import { requireRole } from '#lib/server/auth.ts';
import { getMaropostConfig, getMaropostItems, MaropostApiError } from '#lib/server/maropost.ts';
import type { Actions, PageServerLoad } from './$types';

function maskApiKey(key: string): string | null {
	if (!key) return null;
	if (key.length <= 4) return '••••';
	return `${'•'.repeat(Math.min(12, key.length - 4))}${key.slice(-4)}`;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	const config = getMaropostConfig();

	return {
		isConfigured: config.isConfigured,
		apiUrl: config.url,
		username: config.username,
		hasApiKey: Boolean(config.apiKey),
		maskedApiKey: maskApiKey(config.apiKey)
	};
};

export const actions: Actions = {
	testConnection: async ({ locals, url, fetch }) => {
		await requireRole(locals, url, ['superadmin']);

		const config = getMaropostConfig();
		if (!config.isConfigured) {
			return fail(400, {
				testSuccess: false as const,
				error:
					'Maropost API credentials are not configured. Set MAROPOST_API_URL and MAROPOST_API_KEY in your environment.'
			});
		}

		const startedAt = Date.now();

		try {
			const result = await getMaropostItems(
				{
					IsActive: true,
					Limit: 1,
					Page: 0,
					OutputSelector: ['SKU', 'Name']
				},
				{ fetch }
			);

			const latencyMs = Date.now() - startedAt;

			return {
				testSuccess: true as const,
				ack: result.Ack,
				currentTime: result.CurrentTime ?? null,
				latencyMs,
				sampleItem: result.Item[0]
					? {
							sku: result.Item[0].SKU ?? null,
							name: result.Item[0].Name ?? null
						}
					: null
			};
		} catch (err) {
			const latencyMs = Date.now() - startedAt;
			const message =
				err instanceof MaropostApiError || err instanceof Error
					? err.message
					: 'Failed to connect to Neto / Maropost API.';

			return fail(502, {
				testSuccess: false as const,
				error: message,
				latencyMs
			});
		}
	}
};
