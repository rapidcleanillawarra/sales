import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	calculateLineGrossProfit,
	calculateLineMetrics,
	calculateOrderTotals
} from '../src/lib/orders/calculations.ts';
import { hydrateImportedLines, parseImportLinesText } from '../src/lib/orders/import-lines.ts';
import { parseAndValidateOrderForm } from '../src/lib/orders/validation.ts';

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
	fd.set('orderLinesJson', JSON.stringify(lines));
	for (const [key, value] of Object.entries(overrides)) {
		fd.set(key, value);
	}
	return fd;
}

describe('order line discounts (percentage and flat rate)', () => {
	describe('calculateLineMetrics', () => {
		it('calculates percentage discount correctly', () => {
			const metrics = calculateLineMetrics({
				qty: 2,
				unit_price: 100,
				discount_type: 'percent',
				discount_percent: 15,
				discount_amount: 0,
				coupon_discount: 0,
				tax_free: false
			});

			assert.equal(metrics.gross, 200);
			assert.equal(metrics.appliedDiscount, 30);
			assert.equal(metrics.lineTotal, 170);
		});

		it('calculates flat-rate amount discount correctly', () => {
			const metrics = calculateLineMetrics({
				qty: 2,
				unit_price: 100,
				discount_type: 'amount',
				discount_percent: 0,
				discount_amount: 25,
				coupon_discount: 0,
				tax_free: false
			});

			assert.equal(metrics.gross, 200);
			assert.equal(metrics.appliedDiscount, 25);
			assert.equal(metrics.lineTotal, 175);
		});

		it('clamps flat-rate discount exceeding gross to gross so line total is 0', () => {
			const metrics = calculateLineMetrics({
				qty: 2,
				unit_price: 50,
				discount_type: 'amount',
				discount_percent: 0,
				discount_amount: 150,
				coupon_discount: 0,
				tax_free: false
			});

			assert.equal(metrics.gross, 100);
			assert.equal(metrics.appliedDiscount, 100);
			assert.equal(metrics.lineTotal, 0);
		});

		it('combines flat-rate discount with coupon_discount and clamps to gross', () => {
			const partial = calculateLineMetrics({
				qty: 2,
				unit_price: 100,
				discount_type: 'amount',
				discount_percent: 0,
				discount_amount: 25,
				coupon_discount: 10,
				tax_free: false
			});

			assert.equal(partial.gross, 200);
			assert.equal(partial.appliedDiscount, 35);
			assert.equal(partial.lineTotal, 165);

			const capped = calculateLineMetrics({
				qty: 1,
				unit_price: 50,
				discount_type: 'amount',
				discount_percent: 0,
				discount_amount: 40,
				coupon_discount: 25,
				tax_free: false
			});

			assert.equal(capped.gross, 50);
			assert.equal(capped.appliedDiscount, 50);
			assert.equal(capped.lineTotal, 0);
		});
	});

	describe('calculateLineGrossProfit', () => {
		it('calculates effective unit price and profit for percent vs flat-rate discounts', () => {
			const percentProfit = calculateLineGrossProfit({
				qty: 2,
				unit_price: 100,
				discount_type: 'percent',
				discount_percent: 10,
				discount_amount: 0,
				buy_price: 60
			});

			assert.equal(percentProfit.effectiveUnitPrice, 90);
			assert.equal(percentProfit.unitProfit, 30);
			assert.equal(percentProfit.lineProfit, 60);
			assert.equal(percentProfit.marginPercent, 33.33);

			const amountProfit = calculateLineGrossProfit({
				qty: 2,
				unit_price: 100,
				discount_type: 'amount',
				discount_percent: 0,
				discount_amount: 50,
				buy_price: 60
			});

			assert.equal(amountProfit.effectiveUnitPrice, 75);
			assert.equal(amountProfit.unitProfit, 15);
			assert.equal(amountProfit.lineProfit, 30);
			assert.equal(amountProfit.marginPercent, 20);
		});
	});

	describe('calculateOrderTotals', () => {
		it('aggregates mixed percent and flat-rate lines for tax-exclusive and tax-inclusive orders', () => {
			const lines = [
				{
					qty: 2,
					unit_price: 100,
					discount_type: 'percent' as const,
					discount_percent: 10,
					discount_amount: 0,
					coupon_discount: 0,
					tax_free: false
				},
				{
					qty: 1,
					unit_price: 80,
					discount_type: 'amount' as const,
					discount_percent: 0,
					discount_amount: 15,
					coupon_discount: 0,
					tax_free: false
				}
			];

			const taxExclusive = calculateOrderTotals(lines, {
				taxInclusive: false,
				taxRate: 10,
				shippingCost: 0,
				shippingDiscountAmount: 0,
				taxFreeShipping: false,
				surchargePercent: 0
			});

			assert.equal(taxExclusive.productSubtotal, 280);
			assert.equal(taxExclusive.lineDiscountTotal, 35);
			assert.equal(taxExclusive.discountSubtotal, 35);
			assert.equal(taxExclusive.taxAmount, 24.5);
			assert.equal(taxExclusive.grandTotal, 269.5);

			const taxInclusive = calculateOrderTotals(lines, {
				taxInclusive: true,
				taxRate: 10,
				shippingCost: 0,
				shippingDiscountAmount: 0,
				taxFreeShipping: false,
				surchargePercent: 0
			});

			assert.equal(taxInclusive.productSubtotal, 280);
			assert.equal(taxInclusive.lineDiscountTotal, 35);
			assert.equal(taxInclusive.discountSubtotal, 35);
			assert.equal(taxInclusive.taxAmount, 22.27);
			assert.equal(taxInclusive.grandTotal, 245);
		});
	});

	describe('parseAndValidateOrderForm', () => {
		it('validates amount-type line, zeroes discount_percent, and computes line_total', () => {
			const fd = buildOrderFormData([
				{
					sku: 'SKU-1',
					name: 'Floor Cleaner',
					qty: '2',
					unit_price: '100',
					discount_type: 'amount',
					discount_percent: '15',
					discount_amount: '25.50',
					coupon_discount: '0',
					tax_free: false,
					from_catalog: true
				}
			]);

			const result = parseAndValidateOrderForm(fd);
			assert.equal(result.ok, true);
			if (!result.ok) return;

			assert.equal(result.data.lines.length, 1);
			const line = result.data.lines[0];
			assert.equal(line.discount_type, 'amount');
			assert.equal(line.discount_amount, 25.5);
			assert.equal(line.discount_percent, 0);
			assert.equal(line.line_total, 174.5);
		});

		it('validates percent-type line, zeroes discount_amount, and computes line_total', () => {
			const fd = buildOrderFormData([
				{
					sku: 'SKU-2',
					name: 'Mop Bucket',
					qty: '2',
					unit_price: '100',
					discount_type: 'percent',
					discount_percent: '12.5',
					discount_amount: '40',
					coupon_discount: '0',
					tax_free: false,
					from_catalog: true
				}
			]);

			const result = parseAndValidateOrderForm(fd);
			assert.equal(result.ok, true);
			if (!result.ok) return;

			assert.equal(result.data.lines.length, 1);
			const line = result.data.lines[0];
			assert.equal(line.discount_type, 'percent');
			assert.equal(line.discount_percent, 12.5);
			assert.equal(line.discount_amount, 0);
			assert.equal(line.line_total, 175);
		});

		it('rejects negative discount_amount when discount_type is amount', () => {
			const fd = buildOrderFormData([
				{
					sku: 'SKU-3',
					name: 'Detergent',
					qty: '1',
					unit_price: '50',
					discount_type: 'amount',
					discount_percent: '0',
					discount_amount: '-5',
					coupon_discount: '0',
					tax_free: false,
					from_catalog: true
				}
			]);

			const result = parseAndValidateOrderForm(fd);
			assert.equal(result.ok, false);
			if (result.ok) return;

			assert.match(result.fieldErrors.lines ?? '', /Discount amount must be 0 or greater/);
		});

		it('rejects discount_percent over 100 when discount_type is percent', () => {
			const fd = buildOrderFormData([
				{
					sku: 'SKU-4',
					name: 'Sanitizer',
					qty: '1',
					unit_price: '50',
					discount_type: 'percent',
					discount_percent: '120',
					discount_amount: '0',
					coupon_discount: '0',
					tax_free: false,
					from_catalog: true
				}
			]);

			const result = parseAndValidateOrderForm(fd);
			assert.equal(result.ok, false);
			if (result.ok) return;

			assert.match(result.fieldErrors.lines ?? '', /Disc% must be between 0 and 100/);
		});
	});

	describe('parseImportLinesText and hydrateImportedLines', () => {
		it('imports Disc$ and Discount Amount headers as flat-rate amount discounts', () => {
			const csv = [
				'SKU, Name, Qty, Price, Disc$',
				'A100, Cleaner, 2, 50.00, 12.50',
				'SKU, Name, Qty, Price, Discount Amount'
			].slice(0, 2).join('\n');

			const rowsDiscDollar = parseImportLinesText(csv);
			assert.equal(rowsDiscDollar.length, 1);
			assert.equal(rowsDiscDollar[0].discountType, 'amount');
			assert.equal(rowsDiscDollar[0].discountAmount, 12.5);
			assert.equal(rowsDiscDollar[0].discountPercent, 0);

			const hydratedDollar = hydrateImportedLines(rowsDiscDollar, []);
			assert.equal(hydratedDollar.lines[0].discount_type, 'amount');
			assert.equal(hydratedDollar.lines[0].discount_amount, '12.50');
			assert.equal(hydratedDollar.lines[0].discount_percent, '0.00');

			const rowsDiscountAmount = parseImportLinesText(
				'SKU, Name, Qty, Price, Discount Amount\nB200, Brush, 1, 30, 5'
			);
			assert.equal(rowsDiscountAmount.length, 1);
			assert.equal(rowsDiscountAmount[0].discountType, 'amount');
			assert.equal(rowsDiscountAmount[0].discountAmount, 5);
		});

		it('imports headerless $15 discount as amount and 10 or 10% as percent', () => {
			const rows = parseImportLinesText(
				[
					'SKU-AMT, Item One, 2, 100, $15',
					'SKU-PCT1, Item Two, 2, 100, 10',
					'SKU-PCT2, Item Three, 2, 100, 10%'
				].join('\n')
			);

			assert.equal(rows.length, 3);
			const hydrated = hydrateImportedLines(rows, []);

			assert.equal(hydrated.lines[0].discount_type, 'amount');
			assert.equal(hydrated.lines[0].discount_amount, '15.00');
			assert.equal(hydrated.lines[0].discount_percent, '0.00');

			assert.equal(hydrated.lines[1].discount_type, 'percent');
			assert.equal(hydrated.lines[1].discount_percent, '10.00');
			assert.equal(hydrated.lines[1].discount_amount, '0.00');

			assert.equal(hydrated.lines[2].discount_type, 'percent');
			assert.equal(hydrated.lines[2].discount_percent, '10.00');
			assert.equal(hydrated.lines[2].discount_amount, '0.00');
		});
	});
});
