import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	ORDER_STATUS_OPTIONS,
	isOrderLockedForRole
} from '../src/lib/orders/constants.ts';
import {
	parseAndValidateOrderForm,
	requiresRequestedLinePricing
} from '../src/lib/orders/validation.ts';

function buildOrderFormData(lines: unknown[], overrides: Record<string, string> = {}): FormData {
	const fd = new FormData();
	fd.set('billing_first_name', 'Jane');
	fd.set('billing_last_name', 'Doe');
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

describe('order review workflow constants and RBAC locking', () => {
	it('includes Under Review immediately after For Review in ORDER_STATUS_OPTIONS', () => {
		const forReviewIdx = ORDER_STATUS_OPTIONS.indexOf('For Review');
		const underReviewIdx = ORDER_STATUS_OPTIONS.indexOf('Under Review');
		assert.notEqual(forReviewIdx, -1);
		assert.equal(underReviewIdx, forReviewIdx + 1);
	});

	it('locks Under Review orders for sales, customer, and missing roles, but not for superadmin', () => {
		assert.equal(isOrderLockedForRole('Under Review', 'sales'), true);
		assert.equal(isOrderLockedForRole('Under Review', 'customer'), true);
		assert.equal(isOrderLockedForRole('Under Review', null), true);
		assert.equal(isOrderLockedForRole('Under Review', undefined), true);
		assert.equal(isOrderLockedForRole('Under Review', 'superadmin'), false);
	});

	it('does not lock other order statuses for sales users', () => {
		for (const status of ORDER_STATUS_OPTIONS) {
			if (status === 'Under Review') continue;
			assert.equal(isOrderLockedForRole(status, 'sales'), false);
			assert.equal(isOrderLockedForRole(status, 'superadmin'), false);
		}
	});
});

describe('Under Review requested product pricing', () => {
	it('requires requested line pricing while status is Under Review', () => {
		assert.equal(requiresRequestedLinePricing('Under Review'), true);

		for (const [unitPrice, buyPrice, expectedPattern] of [
			['0', '', /List price must be greater than 0 for requested products/],
			['', '25.00', /List price must be greater than 0 for requested products/],
			['45.00', '', /Buy price must be greater than 0 for requested products/],
			['45.00', '0', /Buy price must be greater than 0 for requested products/]
		] as const) {
			const fd = buildOrderFormData(
				[
					{
						sku: 'REQ-REVIEW-1',
						name: 'Requested Unpriced Item',
						qty: '2',
						buy_price: buyPrice,
						unit_price: unitPrice,
						discount_type: 'percent',
						discount_percent: '0',
						discount_amount: '0',
						coupon_discount: '0',
						tax_free: false,
						from_catalog: false
					}
				],
				{ status: 'Under Review' }
			);

			const result = parseAndValidateOrderForm(fd);
			assert.equal(result.ok, false);
			if (result.ok) return;
			assert.match(result.fieldErrors.lines ?? '', expectedPattern);
		}
	});

	it('accepts positive list and buy prices on requested lines when status is Under Review', () => {
		const fd = buildOrderFormData(
			[
				{
					sku: 'REQ-REVIEW-2',
					name: 'Requested Priced Item',
					qty: '2',
					buy_price: '20.50',
					unit_price: '45.00',
					discount_type: 'percent',
					discount_percent: '0',
					discount_amount: '0',
					coupon_discount: '0',
					tax_free: false,
					from_catalog: false
				}
			],
			{ status: 'Under Review' }
		);

		const result = parseAndValidateOrderForm(fd);
		assert.equal(result.ok, true);
		if (!result.ok) return;

		assert.equal(result.data.status, 'Under Review');
		assert.equal(result.data.lines[0].unit_price, 45);
		assert.equal(result.data.lines[0].buy_price, 20.5);
	});
});
