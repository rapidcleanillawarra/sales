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
import {
	buildQuoteReadyEmail,
	findUnresolvedRequestedSkus,
	normalizeUnderReviewSubmitIntent,
	resolveUnderReviewSubmission
} from '../src/lib/orders/quote-ready-email.ts';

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

describe('Quote Ready workflow transitions and guards', () => {
	it('places Quote Ready immediately after Under Review and leaves it unlocked for sales', () => {
		const underReviewIdx = ORDER_STATUS_OPTIONS.indexOf('Under Review');
		const quoteReadyIdx = ORDER_STATUS_OPTIONS.indexOf('Quote Ready');
		assert.notEqual(underReviewIdx, -1);
		assert.equal(quoteReadyIdx, underReviewIdx + 1);

		assert.equal(isOrderLockedForRole('Quote Ready', 'sales'), false);
		assert.equal(isOrderLockedForRole('Quote Ready', 'superadmin'), false);
		assert.equal(requiresRequestedLinePricing('Quote Ready'), true);
		assert.equal(requiresRequestedLinePricing('Cancelled'), false);
	});

	it('normalizes submit_intent values defensively', () => {
		assert.equal(normalizeUnderReviewSubmitIntent('save_draft'), 'save_draft');
		assert.equal(normalizeUnderReviewSubmitIntent(' quote_ready '), 'quote_ready');
		assert.equal(normalizeUnderReviewSubmitIntent('cancel'), 'cancel');
		assert.equal(normalizeUnderReviewSubmitIntent('other'), 'default');
		assert.equal(normalizeUnderReviewSubmitIntent(null), 'default');
	});

	it('resolves superadmin Under Review submissions across Quote Ready, Save Draft, Cancel, and explicit overrides', () => {
		assert.deepEqual(
			resolveUnderReviewSubmission({
				role: 'superadmin',
				existingStatus: 'Under Review',
				submittedStatus: 'Under Review',
				submitIntent: 'quote_ready'
			}),
			{
				effectiveStatus: 'Quote Ready',
				mode: 'quote_ready',
				shouldNotifyQuoteReady: true,
				requiresResolvedRequestedLines: true
			}
		);

		assert.deepEqual(
			resolveUnderReviewSubmission({
				role: 'superadmin',
				existingStatus: 'Under Review',
				submittedStatus: 'Under Review',
				submitIntent: 'default'
			}),
			{
				effectiveStatus: 'Quote Ready',
				mode: 'quote_ready',
				shouldNotifyQuoteReady: true,
				requiresResolvedRequestedLines: true
			}
		);

		assert.deepEqual(
			resolveUnderReviewSubmission({
				role: 'superadmin',
				existingStatus: 'Under Review',
				submittedStatus: 'Quote Ready',
				submitIntent: 'save_draft'
			}),
			{
				effectiveStatus: 'Under Review',
				mode: 'save_draft',
				shouldNotifyQuoteReady: false,
				requiresResolvedRequestedLines: false
			}
		);

		assert.deepEqual(
			resolveUnderReviewSubmission({
				role: 'superadmin',
				existingStatus: 'Under Review',
				submittedStatus: 'Under Review',
				submitIntent: 'cancel'
			}),
			{
				effectiveStatus: 'Cancelled',
				mode: 'cancel',
				shouldNotifyQuoteReady: false,
				requiresResolvedRequestedLines: false
			}
		);

		assert.deepEqual(
			resolveUnderReviewSubmission({
				role: 'superadmin',
				existingStatus: 'Under Review',
				submittedStatus: 'Cancelled',
				submitIntent: 'default'
			}),
			{
				effectiveStatus: 'Cancelled',
				mode: 'cancel',
				shouldNotifyQuoteReady: false,
				requiresResolvedRequestedLines: false
			}
		);

		assert.deepEqual(
			resolveUnderReviewSubmission({
				role: 'superadmin',
				existingStatus: 'Under Review',
				submittedStatus: 'Approved',
				submitIntent: 'default'
			}),
			{
				effectiveStatus: 'Approved',
				mode: 'standard',
				shouldNotifyQuoteReady: false,
				requiresResolvedRequestedLines: false
			}
		);

		assert.deepEqual(
			resolveUnderReviewSubmission({
				role: 'sales',
				existingStatus: 'For Review',
				submittedStatus: 'New',
				submitIntent: 'quote_ready'
			}),
			{
				effectiveStatus: 'New',
				mode: 'standard',
				shouldNotifyQuoteReady: false,
				requiresResolvedRequestedLines: false
			}
		);
	});

	it('identifies unresolved requested SKUs case-insensitively and deduplicates results', () => {
		assert.deepEqual(
			findUnresolvedRequestedSkus(
				[{ sku: 'ABC-1' }, { sku: 'req-001' }, { sku: 'REQ-001' }, { sku: 'req-002' }],
				['abc-1']
			),
			['req-001', 'req-002']
		);

		assert.deepEqual(
			findUnresolvedRequestedSkus([{ sku: 'CAT-10' }, { sku: 'cat-20' }], ['cat-10', 'CAT-20']),
			[]
		);
	});

	it('builds escaped Quote Ready email subject, HTML, and plain text', () => {
		const email = buildQuoteReadyEmail({
			orderId: 42,
			orderNumber: 'ORD-10042',
			orderType: 'Quote',
			customerDisplayName: 'Acme & <Co> "Pty"',
			recipientName: 'Alex <Sales>',
			recipientEmail: 'alex@example.com',
			reviewerName: null,
			reviewerEmail: 'boss@example.com',
			lineCount: 3,
			grandTotal: 1234.5,
			taxInclusive: true,
			orderUrl: 'https://sales.example.com/admin/orders/42'
		});

		assert.equal(email.subject, 'Quote Ready: ORD-10042 — Acme & <Co> "Pty"');
		assert.match(email.html, /Hi Alex &lt;Sales&gt;,/);
		assert.match(email.html, /Acme &amp; &lt;Co&gt; &quot;Pty&quot;/);
		assert.match(email.html, /\$1,234\.50 AUD \(incl\. GST\)/);
		assert.match(email.html, /3 items/);
		assert.match(email.html, /boss@example\.com/);
		assert.match(email.html, /https:\/\/sales\.example\.com\/admin\/orders\/42/);
		assert.doesNotMatch(email.html, /<Co>/);

		assert.match(email.text, /Hi Alex <Sales>,/);
		assert.match(email.text, /Grand Total: \$1,234\.50 AUD \(incl\. GST\)/);
		assert.match(email.text, /Reviewed By: boss@example\.com/);
		assert.match(email.text, /https:\/\/sales\.example\.com\/admin\/orders\/42/);
	});
});
