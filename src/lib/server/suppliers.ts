import {
	normalizeMaropostSuppliers,
	type SupplierOption
} from '#lib/orders/requested-product-meta.ts';
import {
	getMaropostConfig,
	getMaropostSuppliers,
	type MaropostSupplierRecord
} from './maropost.ts';

export const MAROPOST_SUPPLIER_OUTPUT_SELECTOR = [
	'ID',
	'SupplierID',
	'SupplierCompany'
] as const;

export const SUPPLIER_FETCH_PAGE_SIZE = 500;
export const SUPPLIER_FETCH_MAX_PAGES = 20;

export { normalizeMaropostSuppliers, type SupplierOption };

export async function fetchAllMaropostSuppliers(params: {
	fetch: typeof fetch;
}): Promise<{ configured: boolean; suppliers: SupplierOption[] }> {
	if (!getMaropostConfig().isConfigured) {
		return {
			configured: false,
			suppliers: []
		};
	}

	const allRecords: MaropostSupplierRecord[] = [];

	for (let page = 0; page < SUPPLIER_FETCH_MAX_PAGES; page++) {
		const response = await getMaropostSuppliers(
			{
				Page: page,
				Limit: SUPPLIER_FETCH_PAGE_SIZE,
				OutputSelector: [...MAROPOST_SUPPLIER_OUTPUT_SELECTOR]
			},
			{ fetch: params.fetch }
		);

		const batch = response.Supplier ?? [];
		allRecords.push(...batch);

		if (batch.length < SUPPLIER_FETCH_PAGE_SIZE) {
			break;
		}
	}

	return {
		configured: true,
		suppliers: normalizeMaropostSuppliers(allRecords)
	};
}
