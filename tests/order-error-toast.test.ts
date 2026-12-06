import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	buildOrderErrorToastPayload,
	normalizeFieldLabel,
	summarizeInvalidFieldLabels
} from '../src/lib/orders/error-toast.ts';

describe('normalizeFieldLabel', () => {
	it('strips asterisks, colons, extra whitespace, and leading New Customer prefix', () => {
		assert.equal(normalizeFieldLabel('  Billing   First Name * : '), 'Billing First Name');
		assert.equal(normalizeFieldLabel('New Customer Billing First Name'), 'Billing First Name');
		assert.equal(normalizeFieldLabel('new customer   Shipping Phone *'), 'Shipping Phone');
	});
});

describe('buildOrderErrorToastPayload', () => {
	it('returns null when both formError and fieldErrors are empty', () => {
		assert.equal(buildOrderErrorToastPayload(null, null), null);
		assert.equal(buildOrderErrorToastPayload('   ', {}), null);
	});

	it('deduplicates when formError matches the single fieldError', () => {
		assert.deepEqual(
			buildOrderErrorToastPayload('Billing Email Address is required.', {
				billing_email: 'Billing Email Address is required.'
			}),
			{
				title: 'Unable to submit order',
				message: 'Billing Email Address is required.',
				details: []
			}
		);
	});

	it('returns formError alone when fieldErrors is empty', () => {
		assert.deepEqual(buildOrderErrorToastPayload('Selected shipping option is inactive.', {}), {
			title: 'Unable to submit order',
			message: 'Selected shipping option is inactive.',
			details: []
		});
	});

	it('lists multiple distinct fieldErrors cleanly and caps at 5 with overflow count', () => {
		const fieldErrors = {
			billing_first_name: 'Billing First Name is required.',
			billing_last_name: 'Billing Last Name is required.',
			billing_phone: 'Billing Phone is required.',
			billing_email: 'Billing Email Address is required.',
			shipping_first_name: 'Shipping First Name is required.',
			shipping_last_name: 'Shipping Last Name is required.',
			shipping_phone: 'Shipping Phone is required.'
		};

		assert.deepEqual(
			buildOrderErrorToastPayload('Billing First Name is required.', fieldErrors),
			{
				title: 'Please fix the highlighted fields',
				message: 'Review the errors below before submitting.',
				details: [
					'Billing First Name is required.',
					'Billing Last Name is required.',
					'Billing Phone is required.',
					'Billing Email Address is required.',
					'Shipping First Name is required.',
					'and 2 more'
				]
			}
		);
	});

	it('preserves a distinct formError alongside fieldErrors in details', () => {
		assert.deepEqual(
			buildOrderErrorToastPayload('Validation failed.', {
				billing_email: 'Enter a valid Billing Email Address.',
				new_customer_username: 'Username is required.'
			}),
			{
				title: 'Unable to submit order',
				message: 'Validation failed.',
				details: ['Enter a valid Billing Email Address.', 'Username is required.']
			}
		);
	});
});

describe('summarizeInvalidFieldLabels', () => {
	it('deduplicates New Customer and standard labels case-insensitively', () => {
		assert.deepEqual(
			summarizeInvalidFieldLabels([
				'New Customer Billing First Name',
				'Billing First Name',
				'billing first name'
			]),
			{
				title: 'Required field missing or invalid',
				message: 'Please check Billing First Name.',
				details: []
			}
		);
	});

	it('formats 2 to 4 labels and caps lists longer than 4 with overflow count', () => {
		assert.equal(summarizeInvalidFieldLabels([]), null);

		assert.deepEqual(
			summarizeInvalidFieldLabels(['Billing First Name', 'Shipping Phone']),
			{
				title: 'Required fields missing or invalid',
				message: 'Please complete the highlighted fields before submitting.',
				details: ['Billing First Name', 'Shipping Phone']
			}
		);

		assert.deepEqual(
			summarizeInvalidFieldLabels([
				'Billing First Name',
				'Billing Last Name',
				'Billing Phone',
				'Billing Email',
				'Shipping First Name',
				'Shipping Phone'
			]),
			{
				title: 'Required fields missing or invalid',
				message: 'Please complete the highlighted fields before submitting.',
				details: [
					'Billing First Name',
					'Billing Last Name',
					'Billing Phone',
					'Billing Email',
					'and 2 more'
				]
			}
		);
	});
});
