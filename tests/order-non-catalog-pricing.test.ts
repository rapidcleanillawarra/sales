import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { calculateLineGrossProfit } from '../src/lib/orders/calculations.ts';
import {
	ORDER_STATUS_OPTIONS,
	createEmptyOrderFormValues,
	createEmptyOrderLine
} from '../src/lib/orders/constants.ts';
import {
	ORDER_DRAFT_STORAGE_VERSION,
	hasOrderDraftContent,
	isLineBlankForDraft,
	loadOrderDraft
} from '../src/lib/orders/draft-storage.ts';
import { hydrateImportedLines, parseImportLinesText } from '../src/lib/orders/import-lines.ts';
import {
	parseAndValidateOrderForm,
	requiresRequestedLinePricing
} from '../src/lib/orders/validation.ts';

function buildOrderFormData(lines: unknown[], overrides: Record<string, string> = {}): FormData {
	const fd = new FormData();
	fd.set('billing_first_name', 'Jane');
	fd.set('billing_last_name', 'Doe');
	fd.set('billing_company', 'Acme Cleaning Pty Ltd');
	fd.set('billing_phone', '0400 000 000');
	fd.set('billing_email', 'jane.doe@example.com');
	fd.set('shipping_first_name', 'Jane');
	fd.set('shipping_last_name', 'Doe');
	fd.set('shipping_phone', '0400 000 000');
	fd.set('shipping_option', 'North');
	fd.set('orderLinesJson', JSON.stringify(lines));
	for (const [key, value] of Object.entries(overrides)) {
		fd.set(key, value);
	}
	return fd;
}

describe('non-catalog ("Will be requested") product pricing', () => {
	describe('calculateLineGrossProfit with string and numeric buy_price', () => {
		it('calculates margin and line profit from string buy_price and unit_price', () => {
			const profit = calculateLineGrossProfit({
				qty: '2',
				unit_price: '100.00',
				discount_type: 'percent',
				discount_percent: '0.00',
				discount_amount: '0.00',
				buy_price: '60.00'
			});

			assert.equal(profit.effectiveUnitPrice, 100);
			assert.equal(profit.unitProfit, 40);
			assert.equal(profit.lineProfit, 80);
			assert.equal(profit.marginPercent, 40);
		});

		it('handles zero buy_price as 100% margin when list price is positive', () => {
			const profit = calculateLineGrossProfit({
				qty: '3',
				unit_price: '50',
				discount_type: 'percent',
				discount_percent: '0',
				discount_amount: '0',
				buy_price: '0'
			});

			assert.equal(profit.unitProfit, 50);
			assert.equal(profit.lineProfit, 150);
			assert.equal(profit.marginPercent, 100);
		});

		it('calculates negative profit and margin when buy_price exceeds list price', () => {
			const profit = calculateLineGrossProfit({
				qty: '2',
				unit_price: '50.00',
				discount_type: 'percent',
				discount_percent: '0',
				discount_amount: '0',
				buy_price: '75.00'
			});

			assert.equal(profit.unitProfit, -25);
			assert.equal(profit.lineProfit, -50);
			assert.equal(profit.marginPercent, -50);
		});

		it('returns null profit metrics when buy_price is blank, null, or negative', () => {
			for (const invalidBuyPrice of ['', '   ', null, -5, '-10']) {
				const profit = calculateLineGrossProfit({
					qty: '1',
					unit_price: '100',
					discount_type: 'percent',
					discount_percent: '0',
					discount_amount: '0',
					buy_price: invalidBuyPrice
				});

				assert.equal(profit.unitProfit, null);
				assert.equal(profit.lineProfit, null);
				assert.equal(profit.marginPercent, null);
			}
		});
	});

	describe('parseAndValidateOrderForm for requested products', () => {
		it('accepts a requested line with valid buy_price > 0 and unit_price > 0', () => {
			const fd = buildOrderFormData([
				{
					sku: 'REQ-001',
					name: 'Custom Heavy Duty Mop',
					qty: '3',
					buy_price: '24.55555',
					unit_price: '45.00',
					discount_type: 'percent',
					discount_percent: '0',
					discount_amount: '0',
					coupon_discount: '0',
					tax_free: false,
					from_catalog: false
				}
			]);

			const result = parseAndValidateOrderForm(fd);
			assert.equal(result.ok, true);
			if (!result.ok) return;

			assert.equal(result.data.lines.length, 1);
			assert.equal(result.data.lines[0].buy_price, 24.5556);
			assert.equal(result.data.lines[0].unit_price, 45);
			assert.equal(result.data.lines[0].line_total, 135);
			assert.equal(result.values.lines[0].buy_price, '24.55555');
		});

		it('allows blank or zero buy_price and unit_price on requested lines when status is For Review, Cancelled, or overridden to For Review', () => {
			for (const statusCase of [
				{ label: 'omitted (defaults to For Review)', overrides: {} as Record<string, string>, options: undefined },
				{ label: 'explicit For Review', overrides: { status: 'For Review' }, options: undefined },
				{ label: 'Cancelled', overrides: { status: 'Cancelled' }, options: undefined },
				{
					label: 'statusOverride For Review',
					overrides: { status: 'Approved' },
					options: { statusOverride: 'For Review' as const }
				}
			]) {
				for (const [badPrice, badBuy] of [
					['', ''],
					['0', '0'],
					['0.00', '0.00'],
					['', '10.00'],
					['25.00', '']
				]) {
					const fd = buildOrderFormData(
						[
							{
								sku: 'REQ-OPT',
								name: 'Requested Optional Price Item',
								qty: '2',
								buy_price: badBuy,
								unit_price: badPrice,
								discount_type: 'percent',
								discount_percent: '0',
								discount_amount: '0',
								coupon_discount: '0',
								tax_free: false,
								from_catalog: false
							}
						],
						statusCase.overrides
					);

					const result = parseAndValidateOrderForm(fd, statusCase.options);
					assert.equal(
						result.ok,
						true,
						`Expected ${statusCase.label} with unit_price="${badPrice}", buy_price="${badBuy}" to pass`
					);
					if (!result.ok) return;

					assert.equal(result.data.lines[0].unit_price, badPrice ? Number(badPrice) : 0);
					assert.equal(result.data.lines[0].buy_price, badBuy ? Number(badBuy) : 0);
				}
			}
		});

		it('rejects missing or zero buy_price on requested lines when status moves out of For Review and preserves submitted values', () => {
			for (const status of ORDER_STATUS_OPTIONS.filter((s) => requiresRequestedLinePricing(s))) {
				for (const badBuyPrice of ['', '0', '0.00']) {
					const fd = buildOrderFormData(
						[
							{
								sku: 'REQ-002',
								name: 'Special Order Bucket',
								qty: '1',
								buy_price: badBuyPrice,
								unit_price: '50.00',
								discount_type: 'percent',
								discount_percent: '0',
								discount_amount: '0',
								coupon_discount: '0',
								tax_free: false,
								from_catalog: false
							}
						],
						{ status }
					);

					const result = parseAndValidateOrderForm(fd);
					assert.equal(result.ok, false);
					if (result.ok) return;

					assert.match(
						result.fieldErrors.lines ?? '',
						/Buy price must be greater than 0 for requested products/
					);
					assert.equal(result.values.lines[0].buy_price, badBuyPrice);
					assert.equal(result.values.lines[0].unit_price, '50.00');
				}
			}
		});

		it('rejects missing or zero unit_price on requested lines when status moves out of For Review and preserves submitted values', () => {
			for (const status of ORDER_STATUS_OPTIONS.filter((s) => requiresRequestedLinePricing(s))) {
				for (const badUnitPrice of ['', '0', '0.00']) {
					const fd = buildOrderFormData(
						[
							{
								sku: 'REQ-003',
								name: 'Special Order Pad',
								qty: '2',
								buy_price: '12.50',
								unit_price: badUnitPrice,
								discount_type: 'percent',
								discount_percent: '0',
								discount_amount: '0',
								coupon_discount: '0',
								tax_free: false,
								from_catalog: false
							}
						],
						{ status }
					);

					const result = parseAndValidateOrderForm(fd);
					assert.equal(result.ok, false);
					if (result.ok) return;

					assert.match(
						result.fieldErrors.lines ?? '',
						/List price must be greater than 0 for requested products/
					);
					assert.equal(result.values.lines[0].buy_price, '12.50');
					assert.equal(result.values.lines[0].unit_price, badUnitPrice);
				}
			}
		});

		it('rejects negative buy_price and unit_price even when status is For Review', () => {
			const fdNegBuy = buildOrderFormData(
				[
					{
						sku: 'REQ-004',
						name: 'Special Order Hose',
						qty: '1',
						buy_price: '-5.00',
						unit_price: '25.00',
						discount_type: 'percent',
						discount_percent: '0',
						discount_amount: '0',
						coupon_discount: '0',
						tax_free: false,
						from_catalog: false
					}
				],
				{ status: 'For Review' }
			);

			const resNegBuy = parseAndValidateOrderForm(fdNegBuy);
			assert.equal(resNegBuy.ok, false);
			if (!resNegBuy.ok) {
				assert.match(resNegBuy.fieldErrors.lines ?? '', /Buy price must be 0 or greater/);
			}

			const fdNegList = buildOrderFormData(
				[
					{
						sku: 'REQ-005',
						name: 'Special Order Nozzle',
						qty: '1',
						buy_price: '5.00',
						unit_price: '-1.00',
						discount_type: 'percent',
						discount_percent: '0',
						discount_amount: '0',
						coupon_discount: '0',
						tax_free: false,
						from_catalog: false
					}
				],
				{ status: 'For Review' }
			);

			const resNegList = parseAndValidateOrderForm(fdNegList);
			assert.equal(resNegList.ok, false);
			if (!resNegList.ok) {
				assert.match(resNegList.fieldErrors.lines ?? '', /Price must be 0 or greater/);
			}
		});

		it('still allows catalog lines with zero or blank buy_price and discounts', () => {
			const fd = buildOrderFormData([
				{
					sku: 'CAT-001',
					name: 'Catalog Item',
					qty: '2',
					buy_price: '',
					unit_price: '50.00',
					discount_type: 'percent',
					discount_percent: '10',
					discount_amount: '0',
					coupon_discount: '0',
					tax_free: false,
					from_catalog: true
				}
			]);

			const result = parseAndValidateOrderForm(fd);
			assert.equal(result.ok, true);
			if (!result.ok) return;

			assert.equal(result.data.lines[0].buy_price, 0);
			assert.equal(result.data.lines[0].line_total, 90);
		});
	});

	describe('draft-storage compatibility', () => {
		const originalWindow = globalThis.window;

		afterEach(() => {
			if (originalWindow === undefined) {
				delete (globalThis as { window?: unknown }).window;
			} else {
				(globalThis as { window: unknown }).window = originalWindow;
			}
		});

		it('treats an empty line with buy_price: "" as blank', () => {
			const emptyLine = createEmptyOrderLine('line-1');
			assert.equal(emptyLine.buy_price, '');
			assert.equal(isLineBlankForDraft(emptyLine), true);

			const values = createEmptyOrderFormValues('North');
			assert.equal(hasOrderDraftContent(values, 'North'), false);

			values.lines[0].buy_price = '18.50';
			assert.equal(hasOrderDraftContent(values, 'North'), true);
		});

		it('hydrates both string buy_price and legacy numeric/null buy_price from localStorage', () => {
			const storageMap = new Map<string, string>();
			(globalThis as { window: unknown }).window = {
				localStorage: {
					getItem: (key: string) => storageMap.get(key) ?? null,
					setItem: (key: string, val: string) => storageMap.set(key, val),
					removeItem: (key: string) => storageMap.delete(key)
				}
			};

			const defaults = createEmptyOrderFormValues('North');
			storageMap.set(
				'draft-key',
				JSON.stringify({
					version: ORDER_DRAFT_STORAGE_VERSION,
					updatedAt: '2026-12-06T00:00:00.000Z',
					selectedCustomer: null,
					values: {
						...defaults,
						lines: [
							{
								...createEmptyOrderLine('line-1'),
								sku: 'REQ-10',
								name: 'Requested Item',
								buy_price: '19.95',
								unit_price: '39.95',
								from_catalog: false
							},
							{
								...createEmptyOrderLine('line-2'),
								sku: 'CAT-10',
								name: 'Legacy Catalog Item',
								buy_price: 12.5,
								unit_price: 25,
								from_catalog: true
							},
							{
								...createEmptyOrderLine('line-3'),
								sku: 'REQ-11',
								name: 'Legacy Null Buy',
								buy_price: null,
								unit_price: '30.00',
								from_catalog: false
							}
						]
					}
				})
			);

			const loaded = loadOrderDraft('draft-key', 'North');
			assert.ok(loaded);
			assert.equal(loaded.values.lines[0].buy_price, '19.95');
			assert.equal(loaded.values.lines[1].buy_price, '12.5');
			assert.equal(loaded.values.lines[1].unit_price, '25');
			assert.equal(loaded.values.lines[2].buy_price, '');
		});
	});

	describe('import-lines Buy Price hydration', () => {
		it('imports explicit Buy Price for unmatched SKUs and prefers catalog cost for matched SKUs', () => {
			const rows = parseImportLinesText(
				[
					'SKU, Name, Qty, List Price, Buy Price',
					'REQ-99, Unlisted Brush, 2, 40.00, 22.50',
					'CAT-99, Catalog Mop, 1, 60.00, 99.00',
					'REQ-100, Unlisted Without Prices, 1, , '
				].join('\n')
			);

			const hydrated = hydrateImportedLines(rows, [
				{
					id: 1,
					sku: 'CAT-99',
					model: 'Catalog Mop',
					default_price: 55,
					default_purchase_price: 30,
					tax_free: false,
					image_url: null
				}
			]);

			assert.equal(hydrated.lines[0].from_catalog, false);
			assert.equal(hydrated.lines[0].unit_price, '40.00');
			assert.equal(hydrated.lines[0].buy_price, '22.50');

			assert.equal(hydrated.lines[1].from_catalog, true);
			assert.equal(hydrated.lines[1].unit_price, '60.00');
			assert.equal(hydrated.lines[1].buy_price, '30.00');

			assert.equal(hydrated.lines[2].from_catalog, false);
			assert.equal(hydrated.lines[2].unit_price, '');
			assert.equal(hydrated.lines[2].buy_price, '');
		});
	});

	describe('order submission status defaults', () => {
		it('includes "For Review" in ORDER_STATUS_OPTIONS and defaults new orders to "For Review"', () => {
			assert.equal(ORDER_STATUS_OPTIONS.includes('For Review'), true);
			assert.equal(createEmptyOrderFormValues('North').status, 'For Review');

			const omittedStatusFd = buildOrderFormData([
				{
					sku: 'CAT-010',
					name: 'Catalog Cleaner',
					qty: '1',
					buy_price: '10.00',
					unit_price: '25.00',
					discount_type: 'percent',
					discount_percent: '0',
					discount_amount: '0',
					coupon_discount: '0',
					tax_free: false,
					from_catalog: true
				}
			]);
			const omittedResult = parseAndValidateOrderForm(omittedStatusFd);
			assert.equal(omittedResult.ok, true);
			if (omittedResult.ok) {
				assert.equal(omittedResult.data.status, 'For Review');
			}

			const explicitStatusFd = buildOrderFormData(
				[
					{
						sku: 'CAT-010',
						name: 'Catalog Cleaner',
						qty: '1',
						buy_price: '10.00',
						unit_price: '25.00',
						discount_type: 'percent',
						discount_percent: '0',
						discount_amount: '0',
						coupon_discount: '0',
						tax_free: false,
						from_catalog: true
					}
				],
				{ status: 'For Review' }
			);
			const explicitResult = parseAndValidateOrderForm(explicitStatusFd);
			assert.equal(explicitResult.ok, true);
			if (explicitResult.ok) {
				assert.equal(explicitResult.data.status, 'For Review');
			}
		});
	});
});
