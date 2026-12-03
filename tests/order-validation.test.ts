import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseAndValidateOrderForm } from '../src/lib/orders/validation.ts';

function buildValidOrderFormData(overrides: Record<string, string> = {}): FormData {
	const fd = new FormData();
	fd.set('billing_first_name', 'Jane');
	fd.set('billing_last_name', 'Doe');
	fd.set('billing_phone', '0412 345 678');
	fd.set('billing_email', 'jane.doe@example.com');
	fd.set('shipping_first_name', 'John');
	fd.set('shipping_last_name', 'Smith');
	fd.set('shipping_phone', '0498 765 432');
	fd.set(
		'orderLinesJson',
		JSON.stringify([
			{
				sku: 'SKU-1',
				name: 'Floor Cleaner',
				qty: '1',
				unit_price: '50',
				discount_type: 'percent',
				discount_percent: '0',
				discount_amount: '0',
				coupon_discount: '0',
				tax_free: false
			}
		])
	);
	for (const [key, value] of Object.entries(overrides)) {
		fd.set(key, value);
	}
	return fd;
}

describe('order address details validation', () => {
	it('passes when all required billing and shipping fields are filled even without company', () => {
		const fd = buildValidOrderFormData({
			billing_first_name: '  Jane  ',
			billing_last_name: '  Doe  ',
			billing_phone: '  0412 345 678  ',
			billing_email: '  jane.doe@example.com  ',
			shipping_first_name: '  John  ',
			shipping_last_name: '  Smith  ',
			shipping_phone: '  0498 765 432  '
		});

		const result = parseAndValidateOrderForm(fd);
		assert.equal(result.ok, true);
		if (!result.ok) return;

		assert.equal(result.data.billing_first_name, 'Jane');
		assert.equal(result.data.billing_last_name, 'Doe');
		assert.equal(result.data.billing_company, null);
		assert.equal(result.data.billing_phone, '0412 345 678');
		assert.equal(result.data.billing_email, 'jane.doe@example.com');
		assert.equal(result.data.shipping_first_name, 'John');
		assert.equal(result.data.shipping_last_name, 'Smith');
		assert.equal(result.data.shipping_phone, '0498 765 432');
	});

	const requiredCases: Array<{
		field: string;
		expectedMessage: string;
	}> = [
		{ field: 'billing_first_name', expectedMessage: 'Billing First Name is required.' },
		{ field: 'billing_last_name', expectedMessage: 'Billing Last Name is required.' },
		{ field: 'billing_phone', expectedMessage: 'Billing Phone is required.' },
		{ field: 'billing_email', expectedMessage: 'Billing Email Address is required.' },
		{ field: 'shipping_first_name', expectedMessage: 'Shipping First Name is required.' },
		{ field: 'shipping_last_name', expectedMessage: 'Shipping Last Name is required.' },
		{ field: 'shipping_phone', expectedMessage: 'Shipping Phone is required.' }
	];

	for (const { field, expectedMessage } of requiredCases) {
		it(`fails when ${field} is missing or whitespace-only`, () => {
			for (const blankValue of ['', '   ']) {
				const fd = buildValidOrderFormData({ [field]: blankValue });
				if (blankValue === '') {
					fd.delete(field);
				}

				const result = parseAndValidateOrderForm(fd);
				assert.equal(result.ok, false);
				if (result.ok) return;

				assert.equal(result.fieldErrors[field], expectedMessage);
				assert.equal(result.fieldErrors.billing_company, undefined);
			}
		});
	}

	it('fails with invalid email message when billing_email format is invalid', () => {
		const fd = buildValidOrderFormData({ billing_email: 'not-an-email' });

		const result = parseAndValidateOrderForm(fd);
		assert.equal(result.ok, false);
		if (result.ok) return;

		assert.equal(result.fieldErrors.billing_email, 'Enter a valid Billing Email Address.');
	});
});
