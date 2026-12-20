import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	AGENT_SUBMISSION_ACTIONS,
	buildOrderFormDataFromAgentPayload,
	extractApiKeyFromHeaders,
	parseAgentRequestorInput,
	parseAgentSubmissionAction,
	verifyApiKeyConstantTime
} from '../src/lib/orders/agent-api.ts';
import {
	createEmptyOrderFormValues,
	type CustomerSearchOption,
	type ProductSearchOption
} from '../src/lib/orders/constants.ts';
import { parseAndValidateOrderForm } from '../src/lib/orders/validation.ts';

describe('extractApiKeyFromHeaders and verifyApiKeyConstantTime', () => {
	it('extracts Bearer token and X-API-Key header values', () => {
		assert.equal(
			extractApiKeyFromHeaders(new Headers({ Authorization: 'Bearer secret-token-123' })),
			'secret-token-123'
		);
		assert.equal(
			extractApiKeyFromHeaders(new Headers({ authorization: 'bearer lower-case-token' })),
			'lower-case-token'
		);
		assert.equal(
			extractApiKeyFromHeaders(new Headers({ 'X-API-Key': 'alt-header-key' })),
			'alt-header-key'
		);
		assert.equal(extractApiKeyFromHeaders(new Headers()), null);
		assert.equal(extractApiKeyFromHeaders(new Headers({ Authorization: 'Basic abc' })), null);
	});

	it('compares API keys in constant time and rejects empty or mismatched values', () => {
		assert.equal(verifyApiKeyConstantTime('abc-123', 'abc-123'), true);
		assert.equal(verifyApiKeyConstantTime('abc-123', 'abc-124'), false);
		assert.equal(verifyApiKeyConstantTime('abc-123', 'abc-1234'), false);
		assert.equal(verifyApiKeyConstantTime('', ''), false);
		assert.equal(verifyApiKeyConstantTime(null, 'abc-123'), false);
		assert.equal(verifyApiKeyConstantTime('abc-123', undefined), false);
	});
});

describe('parseAgentRequestorInput', () => {
	it('parses requestor fields from nested body.requestor, top-level body, and headers', () => {
		const nested = parseAgentRequestorInput(
			{
				requestor: {
					email_address: '  Alex@Example.COM ',
					profile_name: '  Alex Agent '
				}
			},
			new Headers()
		);
		assert.deepEqual(nested, {
			ok: true,
			emailAddress: 'alex@example.com',
			profileName: 'Alex Agent'
		});

		const topLevel = parseAgentRequestorInput(
			{
				email_address: 'Sam@Example.com',
				profile_name: 'Sam Rep'
			},
			new Headers()
		);
		assert.deepEqual(topLevel, {
			ok: true,
			emailAddress: 'sam@example.com',
			profileName: 'Sam Rep'
		});

		const fromHeaders = parseAgentRequestorInput(
			{},
			new Headers({
				'X-Requestor-Email': 'Bot@Example.com',
				'X-Requestor-Name': 'Intake Bot'
			})
		);
		assert.deepEqual(fromHeaders, {
			ok: true,
			emailAddress: 'bot@example.com',
			profileName: 'Intake Bot'
		});
	});

	it('rejects missing, invalid, or overlong requestor fields', () => {
		const missing = parseAgentRequestorInput({}, new Headers());
		assert.equal(missing.ok, false);
		if (!missing.ok) {
			assert.ok(missing.fieldErrors.email_address);
			assert.ok(missing.fieldErrors.profile_name);
		}

		const badEmail = parseAgentRequestorInput(
			{ email_address: 'not-an-email', profile_name: 'Alex' },
			new Headers()
		);
		assert.equal(badEmail.ok, false);
		if (!badEmail.ok) {
			assert.ok(badEmail.fieldErrors.email_address);
		}

		const overlongName = parseAgentRequestorInput(
			{ email_address: 'alex@example.com', profile_name: 'A'.repeat(161) },
			new Headers()
		);
		assert.equal(overlongName.ok, false);
		if (!overlongName.ok) {
			assert.ok(overlongName.fieldErrors.profile_name);
		}
	});
});

describe('parseAgentSubmissionAction', () => {
	it('accepts all supported workflow actions and rejects unknown actions', () => {
		for (const action of AGENT_SUBMISSION_ACTIONS) {
			assert.equal(parseAgentSubmissionAction(action), action);
		}
		assert.equal(parseAgentSubmissionAction('  mark_quote_ready  '), 'mark_quote_ready');
		assert.equal(parseAgentSubmissionAction('delete_everything'), null);
		assert.equal(parseAgentSubmissionAction(''), null);
		assert.equal(parseAgentSubmissionAction(123), null);
	});
});

describe('buildOrderFormDataFromAgentPayload', () => {
	const sampleCustomer: CustomerSearchOption = {
		id: 77,
		username: 'acme_buyer',
		company: 'Acme Pty Ltd',
		first_name: 'Jane',
		last_name: 'Buyer',
		email: 'jane@acme.example',
		phone: '0400 111 222',
		fax: null,
		user_group: 'Trade',
		billing_street_address: '10 Main St',
		billing_street_address_2: null,
		billing_country: 'Australia',
		billing_postal_code: '2500',
		billing_suburb_city: 'Wollongong',
		billing_state: 'NSW',
		default_shipping_address_id: 901,
		default_document_template: 'Default',
		default_invoice_terms: '30 Days',
		default_discount_percentage: 0,
		shipping_addresses: [
			{
				id: 901,
				title: 'Main Depot',
				contact_name: 'Sam Receiver',
				street_address: '20 Depot Rd',
				street_address_2: null,
				suburb_city: 'Unanderra',
				state: 'NSW',
				postal_code: '2526',
				country: 'Australia',
				phone: '0400 333 444',
				fax: null,
				status: 'active'
			}
		]
	};

	const catalogMap = new Map<string, ProductSearchOption>([
		[
			'clean-5l',
			{
				id: 1,
				sku: 'CLEAN-5L',
				model: 'Heavy Duty Cleaner 5L',
				default_price: 45,
				default_purchase_price: 22,
				tax_free: false,
				image_url: 'https://cdn.example.com/clean-5l.jpg'
			}
		]
	]);

	it('auto-fills customer, catalog lines, and default shipping while honoring explicit overrides', () => {
		const fd = buildOrderFormDataFromAgentPayload({
			body: {
				order_type: 'Quote',
				billing_phone: '0499 999 999',
				purchase_order_number: 'PO-500',
				lines: [
					{ sku: 'clean-5l', qty: 3 },
					{ sku: 'REQ-CUSTOM', name: 'Special Bracket', qty: 1, unit_price: 120, discount_amount: 10 }
				]
			},
			baseValues: createEmptyOrderFormValues('North'),
			matchedCustomer: sampleCustomer,
			catalogProductsBySku: catalogMap,
			defaultShippingOption: 'North'
		});

		const validated = parseAndValidateOrderForm(fd, { statusOverride: 'For Review' });
		assert.equal(validated.ok, true);
		if (!validated.ok) return;

		assert.equal(validated.data.customer_id, 77);
		assert.equal(validated.data.order_type, 'Quote');
		assert.equal(validated.data.billing_first_name, 'Jane');
		assert.equal(validated.data.billing_phone, '0499 999 999');
		assert.equal(validated.data.shipping_first_name, 'Sam');
		assert.equal(validated.data.shipping_option, 'North');
		assert.equal(validated.data.purchase_order_number, 'PO-500');
		assert.equal(validated.data.lines.length, 2);

		assert.equal(validated.data.lines[0]?.sku, 'CLEAN-5L');
		assert.equal(validated.data.lines[0]?.name, 'Heavy Duty Cleaner 5L');
		assert.equal(validated.data.lines[0]?.unit_price, 45);
		assert.equal(validated.data.lines[0]?.buy_price, 22);
		assert.equal(validated.data.lines[0]?.qty, 3);
		assert.equal(validated.values.lines[0]?.from_catalog, true);

		assert.equal(validated.data.lines[1]?.sku, 'REQ-CUSTOM');
		assert.equal(validated.data.lines[1]?.discount_type, 'amount');
		assert.equal(validated.data.lines[1]?.discount_amount, 10);
		assert.equal(validated.values.lines[1]?.from_catalog, false);
	});

	it('preserves existing base values and lines during partial PATCH updates', () => {
		const baseValues = createEmptyOrderFormValues('South');
		baseValues.billing_first_name = 'Existing';
		baseValues.billing_last_name = 'Buyer';
		baseValues.billing_phone = '0411 222 333';
		baseValues.billing_email = 'existing@example.com';
		baseValues.shipping_first_name = 'Existing';
		baseValues.shipping_last_name = 'Receiver';
		baseValues.shipping_phone = '0411 222 333';
		baseValues.lines = [
			{
				...baseValues.lines[0],
				id: 55,
				sku: 'CLEAN-5L',
				name: 'Heavy Duty Cleaner 5L',
				qty: '2',
				unit_price: '45.00',
				from_catalog: true
			}
		];

		const fd = buildOrderFormDataFromAgentPayload({
			body: { internal_notes: 'Updated via agent' },
			baseValues,
			matchedCustomer: null,
			catalogProductsBySku: catalogMap,
			defaultShippingOption: 'North'
		});

		const validated = parseAndValidateOrderForm(fd, { statusOverride: 'For Review' });
		assert.equal(validated.ok, true);
		if (!validated.ok) return;

		assert.equal(validated.data.internal_notes, 'Updated via agent');
		assert.equal(validated.data.shipping_option, 'South');
		assert.equal(validated.data.billing_email, 'existing@example.com');
		assert.equal(validated.data.lines.length, 1);
		assert.equal(validated.data.lines[0]?.id, 55);
		assert.equal(validated.data.lines[0]?.qty, 2);
	});
});
