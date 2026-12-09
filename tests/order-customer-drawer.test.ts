import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAROPOST_USERNAME_MAX_LENGTH } from '../src/lib/customers/constants.ts';
import {
	countCustomerAddressFieldErrors,
	findMissingRequiredCustomerAddressFields,
	isCustomerOrAddressFieldKey
} from '../src/lib/orders/customer-drawer.ts';

function buildValidInput(
	overrides: Partial<Parameters<typeof findMissingRequiredCustomerAddressFields>[0]> = {}
): Parameters<typeof findMissingRequiredCustomerAddressFields>[0] {
	return {
		creatingNewCustomer: false,
		newCustomerUsername: '',
		newCustomerPassword: '',
		billingFirstName: 'Jane',
		billingLastName: 'Doe',
		billingPhone: '0412345678',
		billingEmail: 'jane@example.com',
		shippingFirstName: 'Jane',
		shippingLastName: 'Doe',
		shippingPhone: '0412345678',
		...overrides
	};
}

describe('isCustomerOrAddressFieldKey', () => {
	it('matches billing, shipping, new_customer, and drawer order metadata keys', () => {
		const positiveKeys = [
			'billing_email',
			'billing_first_name',
			'shipping_phone',
			'shipping_street_address',
			'new_customer_username',
			'new_customer_password',
			'sales_channel',
			'order_type',
			'doc_template',
			'purchase_order_number',
			'date_required',
			'tax_reference',
			'customer_id',
			'shipping_address_id'
		];

		for (const key of positiveKeys) {
			assert.equal(isCustomerOrAddressFieldKey(key), true, `Expected ${key} to match`);
		}
	});

	it('ignores non-customer/address keys', () => {
		const negativeKeys = ['', 'lines', 'status', 'shipping_option', 'shipping_cost'];

		for (const key of negativeKeys) {
			assert.equal(isCustomerOrAddressFieldKey(key), false, `Expected ${key} not to match`);
		}
	});
});

describe('countCustomerAddressFieldErrors', () => {
	it('counts only non-empty customer/address error entries', () => {
		assert.equal(countCustomerAddressFieldErrors(null), 0);
		assert.equal(countCustomerAddressFieldErrors(undefined), 0);
		assert.equal(
			countCustomerAddressFieldErrors({
				billing_email: 'Billing Email Address is required.',
				shipping_phone: 'Shipping Phone is required.',
				billing_company: '   ',
				lines: 'Order lines are required.',
				shipping_option: 'Shipping option invalid.'
			}),
			2
		);
	});
});

describe('findMissingRequiredCustomerAddressFields', () => {
	it('returns all 7 required billing/shipping labels when empty in existing customer mode', () => {
		const missing = findMissingRequiredCustomerAddressFields({
			creatingNewCustomer: false,
			newCustomerUsername: '',
			newCustomerPassword: '',
			billingFirstName: '',
			billingLastName: '   ',
			billingPhone: '',
			billingEmail: '',
			shippingFirstName: '',
			shippingLastName: '',
			shippingPhone: ''
		});

		assert.deepEqual(missing, [
			'Billing First Name',
			'Billing Last Name',
			'Billing Phone',
			'Billing Email Address',
			'Shipping First Name',
			'Shipping Last Name',
			'Shipping Phone'
		]);
	});

	it('flags invalid billing email format', () => {
		const missing = findMissingRequiredCustomerAddressFields(
			buildValidInput({ billingEmail: 'not-an-email' })
		);

		assert.deepEqual(missing, ['Billing Email Address']);
	});

	it('requires username and password when creatingNewCustomer is true', () => {
		const missing = findMissingRequiredCustomerAddressFields(
			buildValidInput({
				creatingNewCustomer: true,
				newCustomerUsername: '',
				newCustomerPassword: ''
			})
		);

		assert.deepEqual(missing, ['Username', 'Password']);
	});

	it('rejects usernames with spaces or exceeding MAROPOST_USERNAME_MAX_LENGTH', () => {
		const withSpaces = findMissingRequiredCustomerAddressFields(
			buildValidInput({
				creatingNewCustomer: true,
				newCustomerUsername: 'jane doe',
				newCustomerPassword: 'SecretPassword123!'
			})
		);
		assert.deepEqual(withSpaces, ['Username']);

		const tooLong = findMissingRequiredCustomerAddressFields(
			buildValidInput({
				creatingNewCustomer: true,
				newCustomerUsername: 'a'.repeat(MAROPOST_USERNAME_MAX_LENGTH + 1),
				newCustomerPassword: 'SecretPassword123!'
			})
		);
		assert.deepEqual(tooLong, ['Username']);
	});

	it('returns empty array when all required fields are valid', () => {
		assert.deepEqual(findMissingRequiredCustomerAddressFields(buildValidInput()), []);
		assert.deepEqual(
			findMissingRequiredCustomerAddressFields(
				buildValidInput({
					creatingNewCustomer: true,
					newCustomerUsername: 'jandoe4821',
					newCustomerPassword: 'SecretPassword123!'
				})
			),
			[]
		);
	});
});
