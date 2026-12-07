import { normalizeMaropostBrands } from '#lib/orders/requested-product-meta.ts';
import {
	getMaropostConfig,
	getMaropostContent,
	type MaropostContentRecord
} from './maropost.ts';

export const MAROPOST_BRAND_CONTENT_TYPE = 10;
export const MAROPOST_BRAND_OUTPUT_SELECTOR = ['ContentID', 'ContentName'] as const;
export const BRAND_FETCH_PAGE_SIZE = 500;
export const BRAND_FETCH_MAX_PAGES = 20;

export { normalizeMaropostBrands };

export async function fetchAllMaropostBrands(params: {
	fetch: typeof fetch;
}): Promise<{ configured: boolean; brands: string[] }> {
	if (!getMaropostConfig().isConfigured) {
		return {
			configured: false,
			brands: []
		};
	}

	const allRecords: MaropostContentRecord[] = [];

	for (let page = 0; page < BRAND_FETCH_MAX_PAGES; page++) {
		const response = await getMaropostContent(
			{
				Active: true,
				ContentType: MAROPOST_BRAND_CONTENT_TYPE,
				Page: page,
				Limit: BRAND_FETCH_PAGE_SIZE,
				OutputSelector: [...MAROPOST_BRAND_OUTPUT_SELECTOR]
			},
			{ fetch: params.fetch }
		);

		const batch = response.Content ?? [];
		allRecords.push(...batch);

		if (batch.length < BRAND_FETCH_PAGE_SIZE) {
			break;
		}
	}

	return {
		configured: true,
		brands: normalizeMaropostBrands(allRecords)
	};
}
