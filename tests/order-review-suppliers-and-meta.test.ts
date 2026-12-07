import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
	REQUESTED_PRODUCT_BRAND_OPTIONS,
	buildMaropostAddItemPayload,
	buildMaropostCreatedProductLogRecord,
	buildRequestedProductMetaStorageKey,
	createEmptyRequestedProductMetaStore,
	extractMaropostCustomerGroupIds,
	filterAndRankDropdownOptions,
	formatMaropostSkuConflictMessage,
	getMissingMaropostProductFields,
	loadRequestedProductMetaMap,
	normalizeMaropostBrands,
	normalizeMaropostSkuCheckResults,
	normalizeMaropostSuppliers,
	removeRequestedLineMeta,
	resolveRequestedLineMeta,
	saveRequestedProductMetaMap,
	upsertRequestedLineMeta,
	type SearchableDropdownOption
} from '../src/lib/orders/requested-product-meta.ts';

describe('Maropost supplier normalization', () => {
	it('preserves SupplierID "0", falls back to ID/SupplierID when company missing, deduplicates, and sorts', () => {
		const normalized = normalizeMaropostSuppliers([
			{ ID: '3MAustralia', SupplierID: '3MAustralia', SupplierCompany: '3M Australia' },
			{ ID: '0', SupplierID: '0', SupplierCompany: 'Edwards Mowers' },
			{ ID: 'FALLBACK_ONLY', SupplierID: 'FALLBACK_ONLY', SupplierCompany: '' },
			{ ID: '3maustralia', SupplierID: '3maustralia', SupplierCompany: 'Duplicate 3M' },
			{ ID: 'NO_COMPANY', SupplierCompany: '  ' },
			{ ID: '', SupplierID: '', SupplierCompany: '' }
		]);

		assert.deepEqual(normalized, [
			{ supplier_id: '3MAustralia', supplier_name: '3M Australia' },
			{ supplier_id: '0', supplier_name: 'Edwards Mowers' },
			{ supplier_id: 'FALLBACK_ONLY', supplier_name: 'FALLBACK_ONLY' },
			{ supplier_id: 'NO_COMPANY', supplier_name: 'NO_COMPANY' }
		]);
	});

	it('upgrades duplicate supplier_name when a later duplicate includes SupplierCompany', () => {
		const normalized = normalizeMaropostSuppliers([
			{ ID: 'ACME', SupplierID: 'ACME', SupplierCompany: '' },
			{ ID: 'acme', SupplierID: 'acme', SupplierCompany: 'Acme Supplies Pty Ltd' }
		]);

		assert.deepEqual(normalized, [
			{ supplier_id: 'ACME', supplier_name: 'Acme Supplies Pty Ltd' }
		]);
	});
});

describe('filterAndRankDropdownOptions', () => {
	const options: SearchableDropdownOption[] = [
		{ value: 'SUP-Z', label: 'Zebra Cleaning Supplies', sublabel: 'SUP-Z' },
		{ value: '3M', label: '3M', sublabel: '3M' },
		{ value: '3MAustralia', label: '3M Australia', sublabel: '3MAustralia' },
		{ value: 'SUP-A3M', label: 'Alpha Distributors', sublabel: 'A3M-01' },
		{ value: '0', label: 'Edwards Mowers', sublabel: '0' }
	];

	it('matches both label (SupplierCompany) and sublabel (SupplierID) ranked exact -> prefix -> substring', () => {
		const byCompany = filterAndRankDropdownOptions(options, '3m');
		assert.deepEqual(
			byCompany.items.map((o) => o.value),
			['3M', '3MAustralia', 'SUP-A3M']
		);
		assert.equal(byCompany.truncated, false);

		const byId = filterAndRankDropdownOptions(options, 'a3m');
		assert.deepEqual(
			byId.items.map((o) => o.value),
			['SUP-A3M']
		);

		const byZeroId = filterAndRankDropdownOptions(options, '0');
		assert.equal(byZeroId.items[0]?.value, '0');
		assert.equal(byZeroId.items[0]?.label, 'Edwards Mowers');
	});

	it('truncates results to maxResults and reports totalMatches', () => {
		const many: SearchableDropdownOption[] = Array.from({ length: 120 }, (_, i) => ({
			value: `SUP-${i}`,
			label: `Supplier ${String(i).padStart(3, '0')}`,
			sublabel: `SUP-${i}`
		}));

		const res = filterAndRankDropdownOptions(many, '', 100);
		assert.equal(res.items.length, 100);
		assert.equal(res.totalMatches, 120);
		assert.equal(res.truncated, true);
	});
});

describe('requested-product-meta localStorage store and brand placeholder', () => {
	const originalWindow = globalThis.window;

	afterEach(() => {
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			(globalThis as { window: unknown }).window = originalWindow;
		}
	});

	it('exports an empty REQUESTED_PRODUCT_BRAND_OPTIONS placeholder array', () => {
		assert.equal(Array.isArray(REQUESTED_PRODUCT_BRAND_OPTIONS), true);
		assert.equal(REQUESTED_PRODUCT_BRAND_OPTIONS.length, 0);
	});

	it('persists, loads, resolves by id/clientKey/sku fallback, and cleans up on clear/remove', () => {
		const storageMap = new Map<string, string>();
		(globalThis as { window: unknown }).window = {
			localStorage: {
				getItem: (key: string) => storageMap.get(key) ?? null,
				setItem: (key: string, val: string) => storageMap.set(key, val),
				removeItem: (key: string) => storageMap.delete(key)
			}
		};

		const orderId = 42;
		const storageKey = buildRequestedProductMetaStorageKey(orderId);
		let store = createEmptyRequestedProductMetaStore();

		const lineBeforeSave = { id: null, clientKey: 'temp-key-1', sku: 'REQ-500' };
		store = upsertRequestedLineMeta(store, lineBeforeSave, {
			supplier_id: '3MAustralia',
			supplier_name: '3M Australia'
		});
		store = upsertRequestedLineMeta(store, lineBeforeSave, {
			brand: '3M'
		});
		saveRequestedProductMetaMap(orderId, store);

		assert.equal(storageMap.has(storageKey), true);

		const reloaded = loadRequestedProductMetaMap(orderId);
		// After order save + page reload, line gets a DB id and new clientKey `db-line-99`, so SKU fallback resolves it
		const lineAfterSave = { id: 99, clientKey: 'db-line-99', sku: 'req-500' };
		const resolved = resolveRequestedLineMeta(reloaded, lineAfterSave);
		assert.ok(resolved);
		assert.equal(resolved.brand, '3M');
		assert.equal(resolved.supplier_id, '3MAustralia');
		assert.equal(resolved.supplier_name, '3M Australia');

		// Clearing all fields on the line removes it and clears localStorage when empty
		const cleared = upsertRequestedLineMeta(reloaded, lineBeforeSave, {
			brand: '',
			supplier_id: '',
			supplier_name: ''
		});
		saveRequestedProductMetaMap(orderId, cleared);
		assert.equal(storageMap.has(storageKey), false);

		// Remove helper also removes byLineId / byClientKey / bySku
		const seeded = upsertRequestedLineMeta(createEmptyRequestedProductMetaStore(), lineAfterSave, {
			supplier_id: '0',
			supplier_name: 'Edwards Mowers'
		});
		const afterRemove = removeRequestedLineMeta(seeded, lineAfterSave);
		assert.equal(resolveRequestedLineMeta(afterRemove, lineAfterSave), null);
	});
});

describe('Maropost brand normalization', () => {
	it('trims, skips blanks, deduplicates case-insensitively, and sorts alphabetically', () => {
		const normalized = normalizeMaropostBrands([
			{ ContentID: '1', ContentName: 'RapidClean' },
			{ ContentID: '2', ContentName: '  3M  ' },
			{ ContentID: '3', ContentName: 'actichem' },
			{ ContentID: '4', ContentName: 'Actichem' },
			{ ContentID: '5', ContentName: '   ' },
			{ ContentID: '6' }
		]);

		assert.deepEqual(normalized, ['3M', 'actichem', 'RapidClean']);
	});
});

describe('Maropost customer groups and AddItem payload builder', () => {
	it('extracts unique GroupIDs from nested array or object PriceGroups structures', () => {
		const arrayShape = extractMaropostCustomerGroupIds([
			{
				PriceGroups: [
					{
						PriceGroup: [
							{ GroupID: '7', Group: 'ABC' },
							{ GroupID: '1', Group: 'List' },
							{ GroupID: '7', Group: 'Duplicate' },
							{ GroupID: '2', Group: 'New Customers' }
						]
					}
				]
			}
		]);
		assert.deepEqual(arrayShape, ['7', '1', '2']);

		const objectShape = extractMaropostCustomerGroupIds([
			{
				PriceGroups: {
					PriceGroup: { GroupID: '5', Group: 'VIP' }
				}
			}
		]);
		assert.deepEqual(objectShape, ['5']);
	});

	it('identifies missing required fields for creating a Maropost product', () => {
		assert.deepEqual(
			getMissingMaropostProductFields({
				sku: '',
				name: ' ',
				buy_price: '0',
				unit_price: '',
				brand: '',
				supplier_id: ''
			}),
			['SKU', 'Product Name', 'List Price', 'Buy Price', 'Brand', 'Supplier']
		);

		assert.deepEqual(
			getMissingMaropostProductFields({
				sku: 'REQ-101',
				name: 'Heavy Duty Degreaser',
				buy_price: '12.50',
				unit_price: '25.00',
				brand: 'RapidClean',
				supplier_id: '3MAustralia'
			}),
			[]
		);
	});

	it('builds AddItem payload with taxable RRP, markup multipliers, PriceGroups, and optional Images', () => {
		const taxablePayload = buildMaropostAddItemPayload(
			{
				sku: ' REQ-101 ',
				name: ' Heavy Duty Degreaser ',
				brand: ' RapidClean ',
				supplier_id: ' 3MAustralia ',
				buy_price: 12.5,
				unit_price: 25,
				tax_free: false,
				image_url: 'https://example.supabase.co/storage/v1/object/public/test.jpg'
			},
			['1', '2', '7']
		);

		assert.deepEqual(taxablePayload, {
			SKU: 'REQ-101',
			Model: 'Heavy Duty Degreaser',
			Brand: 'RapidClean',
			PrimarySupplier: '3MAustralia',
			DefaultPurchasePrice: 12.5,
			RRP: 27.5,
			Misc02: 2,
			Misc09: 2,
			Active: true,
			Approved: false,
			PriceGroups: {
				PriceGroup: [
					{ Group: '1', Price: 25 },
					{ Group: '2', Price: 25 },
					{ Group: '7', Price: 25 }
				]
			},
			TaxInclusive: false,
			TaxFreeItem: false,
			SortOrder1: 99999,
			SortOrder2: 99999,
			Images: {
				Image: [
					{
						Name: 'Main',
						URL: 'https://example.supabase.co/storage/v1/object/public/test.jpg'
					}
				]
			}
		});

		const taxFreeFallbackPayload = buildMaropostAddItemPayload(
			{
				sku: 'REQ-102',
				name: 'Tax Free Item',
				brand: '3M',
				supplier_id: '0',
				buy_price: 10,
				unit_price: 15,
				tax_free: true,
				image_url: null
			},
			[]
		);

		assert.equal(taxFreeFallbackPayload.RRP, 15);
		assert.equal(taxFreeFallbackPayload.TaxFreeItem, true);
		assert.equal(taxFreeFallbackPayload.PrimarySupplier, '0');
		assert.deepEqual(taxFreeFallbackPayload.PriceGroups.PriceGroup, [
			{ Group: '1', Price: 15 },
			{ Group: '2', Price: 15 }
		]);
		assert.equal('Images' in taxFreeFallbackPayload, false);
	});

	it('builds maropost_created_products log record from AddItem payload and response', () => {
		const addItemPayload = buildMaropostAddItemPayload(
			{
				sku: 'REQ-LOG-1',
				name: 'Logged Mop Head',
				brand: 'RapidClean',
				supplier_id: '3MAustralia',
				buy_price: 10.5,
				unit_price: 21,
				tax_free: false,
				image_url: 'https://example.supabase.co/storage/v1/object/public/mop.png'
			},
			['1', '2']
		);

		const logRecord = buildMaropostCreatedProductLogRecord({
			orderId: 12,
			orderLineId: 345,
			productId: 678,
			inventoryId: '9910',
			supplierName: '3M Australia',
			createdBy: '00000000-0000-0000-0000-000000000001',
			payload: addItemPayload,
			response: { Ack: 'Success', Item: [{ SKU: 'REQ-LOG-1', InventoryID: '9910' }] },
			imageUrl: 'https://example.supabase.co/storage/v1/object/public/mop.png'
		});

		assert.equal(logRecord.order_id, 12);
		assert.equal(logRecord.order_line_id, 345);
		assert.equal(logRecord.product_id, 678);
		assert.equal(logRecord.maropost_inventory_id, '9910');
		assert.equal(logRecord.sku, 'REQ-LOG-1');
		assert.equal(logRecord.model, 'Logged Mop Head');
		assert.equal(logRecord.brand, 'RapidClean');
		assert.equal(logRecord.supplier_id, '3MAustralia');
		assert.equal(logRecord.supplier_name, '3M Australia');
		assert.equal(logRecord.buy_price, 10.5);
		assert.equal(logRecord.list_price, 21);
		assert.equal(logRecord.rrp, 23.1);
		assert.equal(logRecord.markup_multiplier, 2);
		assert.equal(logRecord.tax_free, false);
		assert.equal(logRecord.approved, false);
		assert.equal(
			logRecord.image_url,
			'https://example.supabase.co/storage/v1/object/public/mop.png'
		);
		assert.deepEqual(logRecord.maropost_payload, addItemPayload);
		assert.deepEqual(logRecord.maropost_response, {
			Ack: 'Success',
			Item: [{ SKU: 'REQ-LOG-1', InventoryID: '9910' }]
		});
		assert.equal(logRecord.created_by, '00000000-0000-0000-0000-000000000001');
	});
});

describe('Maropost SKU existence check helpers', () => {
	it('normalizes active and inactive Maropost items by lowercase SKU and falls back from Model to Name', () => {
		const normalized = normalizeMaropostSkuCheckResults([
			{
				SKU: 'ABC-123',
				Model: 'Heavy Duty Degreaser 5L',
				InventoryID: '551',
				IsActive: 'True'
			},
			{
				SKU: 'OLD-999',
				Model: '',
				Name: 'Legacy Floor Cleaner',
				InventoryID: 882,
				IsActive: 'False'
			},
			{
				SKU: 'ZERO-1',
				Model: 'Zero Flag Item',
				InventoryID: '',
				IsActive: '0'
			},
			{
				SKU: 'BOOL-1',
				Model: 'Boolean Inactive Item',
				InventoryID: '900',
				IsActive: false
			},
			{
				SKU: '   ',
				Model: 'Blank SKU Ignored'
			}
		]);

		assert.deepEqual(normalized, {
			'abc-123': {
				sku: 'ABC-123',
				model: 'Heavy Duty Degreaser 5L',
				inventoryId: '551',
				isActive: true
			},
			'old-999': {
				sku: 'OLD-999',
				model: 'Legacy Floor Cleaner',
				inventoryId: '882',
				isActive: false
			},
			'zero-1': {
				sku: 'ZERO-1',
				model: 'Zero Flag Item',
				inventoryId: null,
				isActive: false
			},
			'bool-1': {
				sku: 'BOOL-1',
				model: 'Boolean Inactive Item',
				inventoryId: '900',
				isActive: false
			}
		});
	});

	it('formats concise conflict error messages with model and active state', () => {
		assert.equal(
			formatMaropostSkuConflictMessage({
				sku: 'ABC-123',
				model: 'Heavy Duty Degreaser 5L',
				inventoryId: '551',
				isActive: true
			}),
			'SKU "ABC-123" already exists in Maropost (Heavy Duty Degreaser 5L).'
		);

		assert.equal(
			formatMaropostSkuConflictMessage({
				sku: 'OLD-999',
				model: 'Legacy Floor Cleaner',
				inventoryId: '882',
				isActive: false
			}),
			'SKU "OLD-999" already exists in Maropost (Legacy Floor Cleaner — Inactive).'
		);

		assert.equal(
			formatMaropostSkuConflictMessage({
				sku: 'NO-MODEL-ACT',
				model: '',
				inventoryId: null,
				isActive: true
			}),
			'SKU "NO-MODEL-ACT" already exists in Maropost.'
		);

		assert.equal(
			formatMaropostSkuConflictMessage({
				sku: 'NO-MODEL-INACT',
				model: '',
				inventoryId: null,
				isActive: false
			}),
			'SKU "NO-MODEL-INACT" already exists in Maropost (Inactive).'
		);
	});
});
