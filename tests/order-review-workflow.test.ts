import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	ORDER_STATUS_OPTIONS,
	extractFirstName,
	getOrderDisplayNumber,
	isOrderLockedForRole,
	resolveGrandTotalTaxLabel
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
import { resolveNewOrderSubmission } from '../src/lib/orders/status-flow.ts';
import {
	DEFAULT_FOR_REVIEW_RECIPIENTS,
	buildOrderForReviewEmail,
	parseRecipientEmails,
	resolveForReviewEmailSender,
	shouldFallbackForReviewSenderError,
	shouldNotifyOrderForReview
} from '../src/lib/orders/for-review-email.ts';
import {
	extractConversationRootId,
	groupOrderEmailsIntoThreads,
	matchesOrderNumberToken,
	normalizeInternetMessageId,
	resolveOutlookWebLink,
	selectOrderMonitoredMailboxes,
	splitQuotedEmailBody,
	type OrderEmailMessage
} from '../src/lib/orders/order-emails.ts';
import {
	buildCustomerQuoteEmail,
	buildDefaultCustomerQuoteSubject,
	canSendQuoteToCustomer,
	resolveCustomerQuoteGreetingName,
	resolveCustomerQuoteSender,
	type CustomerQuoteEmailContext
} from '../src/lib/orders/customer-quote-email.ts';
import {
	buildQuoteAdjustmentCustomerEmail,
	buildQuoteAdjustmentRepEmail,
	buildQuoteApprovedCustomerEmail,
	buildQuoteApprovedRepEmail,
	buildQuoteCancellationCustomerEmail,
	buildQuoteCancellationRepEmail,
	computeQuoteApprovalExpiryIso,
	computeQuoteSnapshotHash,
	evaluateQuoteApprovalState,
	generateQuoteApprovalToken,
	hashQuoteApprovalToken,
	normalizeQuoteApprovalExpiryDays,
	type QuoteSnapshotSource
} from '../src/lib/orders/quote-approval.ts';
import {
	DEFAULT_COMPANY_BRAND_NAME,
	isEmailCompatibleLogoUrl,
	renderEmailBrandBarDiv,
	renderEmailBrandBarTableRow,
	resolveEmailCompanyName,
	resolveEmailLogoSrc,
	sanitizeEmailWebsiteUrl,
	toEmailCompanyBranding,
	type EmailCompanyBranding
} from '../src/lib/orders/email-branding.ts';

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
		assert.equal(isOrderLockedForRole('Quote', 'sales'), false);
		assert.equal(isOrderLockedForRole('Quote', 'superadmin'), false);
		assert.equal(requiresRequestedLinePricing('Quote Ready'), true);
		assert.equal(requiresRequestedLinePricing('Quote'), true);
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
				submittedStatus: 'Quote',
				submitIntent: 'default'
			}),
			{
				effectiveStatus: 'Quote',
				mode: 'quote_ready',
				shouldNotifyQuoteReady: true,
				requiresResolvedRequestedLines: true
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

	it('returns synced maropost_order_id as primary display number and falls back to order_number', () => {
		assert.equal(
			getOrderDisplayNumber({ order_number: 'SO-00042', maropost_order_id: '25-001234' }),
			'25-001234'
		);
		assert.equal(
			getOrderDisplayNumber({ orderNumber: 'SO-00042', maropostOrderId: '  MP-991  ' }),
			'MP-991'
		);
		assert.equal(
			getOrderDisplayNumber({ order_number: 'SO-00042', maropost_order_id: '   ' }),
			'SO-00042'
		);
		assert.equal(
			getOrderDisplayNumber({ orderNumber: 'SO-00042', maropostOrderId: null }),
			'SO-00042'
		);
	});

	it('builds escaped Quote Ready email subject, HTML, and plain text', () => {
		const syncedEmail = buildQuoteReadyEmail({
			orderId: 42,
			orderNumber: 'ORD-10042',
			maropostOrderId: '25-001234',
			orderType: 'Quote',
			customerDisplayName: 'Acme & <Co> "Pty"',
			recipientName: 'Alex <Sales>',
			recipientEmail: 'alex@example.com',
			reviewerName: null,
			reviewerEmail: 'boss@example.com',
			lineCount: 3,
			grandTotal: 1234.5,
			taxAmount: 112.23,
			taxInclusive: true,
			orderUrl: 'https://sales.example.com/admin/orders/42'
		});

		assert.equal(syncedEmail.subject, 'Quote Ready: ORD-10042 — Acme & <Co> "Pty"');
		assert.match(syncedEmail.html, /Hi Alex &lt;Sales&gt;,/);
		assert.match(syncedEmail.html, /25-001234 is Quote Ready/);
		assert.match(syncedEmail.html, /Local Reference/);
		assert.match(syncedEmail.html, /ORD-10042/);
		assert.match(syncedEmail.html, /Acme &amp; &lt;Co&gt; &quot;Pty&quot;/);
		assert.match(syncedEmail.html, /\$1,234\.50 AUD \(incl\. GST\)/);
		assert.match(syncedEmail.html, /3 items/);
		assert.match(syncedEmail.html, /boss@example\.com/);
		assert.match(syncedEmail.html, /https:\/\/sales\.example\.com\/admin\/orders\/42/);
		assert.doesNotMatch(syncedEmail.html, /<Co>/);

		assert.match(syncedEmail.text, /Hi Alex <Sales>,/);
		assert.match(syncedEmail.text, /Order \/ Quote: 25-001234 \(Quote\)/);
		assert.match(syncedEmail.text, /Local Reference: ORD-10042/);
		assert.match(syncedEmail.text, /Grand Total: \$1,234\.50 AUD \(incl\. GST\)/);
		assert.match(syncedEmail.text, /Reviewed By: boss@example\.com/);
		assert.match(syncedEmail.text, /https:\/\/sales\.example\.com\/admin\/orders\/42/);

		const unsyncedEmail = buildQuoteReadyEmail({
			orderId: 43,
			orderNumber: 'ORD-10043',
			maropostOrderId: null,
			orderType: 'Sales Order',
			customerDisplayName: 'Acme Co',
			recipientName: null,
			recipientEmail: 'alex@example.com',
			reviewerName: 'Reviewer',
			reviewerEmail: 'boss@example.com',
			lineCount: 1,
			grandTotal: 50,
			taxAmount: 5,
			taxInclusive: false,
			orderUrl: 'https://sales.example.com/admin/orders/43'
		});

		assert.equal(unsyncedEmail.subject, 'Quote Ready: ORD-10043 — Acme Co');
		assert.doesNotMatch(unsyncedEmail.html, /Local Reference/);
		assert.match(unsyncedEmail.html, /\$50\.00 AUD \(incl\. GST\)/);
		assert.doesNotMatch(unsyncedEmail.html, /excl\. GST/);

		const zeroTaxQuoteReady = buildQuoteReadyEmail({
			orderId: 44,
			orderNumber: 'ORD-10044',
			maropostOrderId: null,
			orderType: 'Quote',
			customerDisplayName: 'Acme Co',
			recipientName: null,
			recipientEmail: 'alex@example.com',
			reviewerName: 'Reviewer',
			reviewerEmail: 'boss@example.com',
			lineCount: 1,
			grandTotal: 50,
			taxAmount: 0,
			taxInclusive: false,
			orderUrl: 'https://sales.example.com/admin/orders/44'
		});
		assert.match(zeroTaxQuoteReady.html, /\$50\.00 AUD</);
		assert.doesNotMatch(zeroTaxQuoteReady.html, /incl\. GST|excl\. GST/);
		assert.match(zeroTaxQuoteReady.text, /Grand Total: \$50\.00 AUD$/m);
	});
});

describe('For Review email notifications', () => {
	it('parses, trims, deduplicates, and separates valid and invalid recipients', () => {
		assert.deepEqual(DEFAULT_FOR_REVIEW_RECIPIENTS, [
			'marketing@rapidcleanillawarra.com.au',
			'orders@rapidcleanillawarra.com.au'
		]);

		const parsed = parseRecipientEmails(
			'  marketing@rapidcleanillawarra.com.au,\nORDERS@rapidcleanillawarra.com.au; bad-email, Marketing@rapidcleanillawarra.com.au\nbad-email\n'
		);
		assert.deepEqual(parsed.recipients, [
			'marketing@rapidcleanillawarra.com.au',
			'ORDERS@rapidcleanillawarra.com.au'
		]);
		assert.deepEqual(parsed.invalid, ['bad-email']);

		assert.deepEqual(parseRecipientEmails(null), { recipients: [], invalid: [] });
		assert.deepEqual(parseRecipientEmails([]), { recipients: [], invalid: [] });
	});

	it('triggers notification on new For Review orders and transitions into For Review only', () => {
		assert.equal(
			shouldNotifyOrderForReview({ isNewOrder: true, nextStatus: 'For Review' }),
			true
		);
		assert.equal(
			shouldNotifyOrderForReview({ isNewOrder: true, nextStatus: 'New' }),
			false
		);

		for (const prev of ['New', 'Under Review', 'Quote Ready', 'Quote', 'Cancelled']) {
			assert.equal(
				shouldNotifyOrderForReview({
					isNewOrder: false,
					previousStatus: prev,
					nextStatus: 'For Review'
				}),
				true
			);
		}

		assert.equal(
			shouldNotifyOrderForReview({
				isNewOrder: false,
				previousStatus: 'For Review',
				nextStatus: 'For Review'
			}),
			false
		);
		assert.equal(
			shouldNotifyOrderForReview({
				isNewOrder: false,
				previousStatus: 'For Review',
				nextStatus: 'Under Review'
			}),
			false
		);
	});

	it('builds escaped For Review email for created orders with requested items and notes', () => {
		const email = buildOrderForReviewEmail({
			orderId: 88,
			orderNumber: 'ORD-10088',
			maropostOrderId: null,
			orderType: 'Sales Order',
			trigger: 'created',
			customerDisplayName: 'Acme & <Co> "Pty"',
			salesChannel: 'Phone',
			purchaseOrderNumber: 'PO-<777>',
			dateRequired: '2026-12-15',
			shippingOption: 'North',
			shippingCost: 25,
			submitterName: 'Sam <Sales>',
			submitterEmail: 'sam@rapidcleanillawarra.com.au',
			lines: [
				{
					sku: 'CAT-100',
					name: 'Catalog Mop',
					qty: 2,
					unitPrice: 15,
					lineTotal: 30,
					taxFree: false,
					isRequested: false,
					lineNote: null
				},
				{
					sku: 'REQ-<9>',
					name: 'Custom <Dispenser>',
					qty: 1,
					unitPrice: 0,
					lineTotal: 0,
					taxFree: false,
					isRequested: true,
					lineNote: 'Check supplier <lead> time'
				}
			],
			grandTotal: 60.5,
			taxAmount: 5.5,
			taxInclusive: true,
			customerInstructions: 'Deliver to <Back> Dock\nCall on arrival',
			internalNotes: 'Urgent <Quote>\nCheck stock',
			orderUrl: 'https://sales.example.com/admin/orders/88'
		});

		assert.equal(email.subject, 'For Review: ORD-10088 — Acme & <Co> "Pty"');
		assert.match(email.html, /New Order For Review/);
		assert.match(email.html, /ORD-10088 is ready for review/);
		assert.match(email.html, /Action needed:/);
		assert.match(email.html, /Acme &amp; &lt;Co&gt; &quot;Pty&quot;/);
		assert.match(email.html, /Sam &lt;Sales&gt; \(sam@rapidcleanillawarra\.com\.au\)/);
		assert.match(email.html, /PO-&lt;777&gt;/);
		assert.match(email.html, /2026-12-15/);
		assert.match(email.html, /North \(\$25\.00\)/);
		assert.match(email.html, /\$60\.50 AUD \(incl\. GST\) \(preliminary\)/);
		assert.match(email.html, /REQ-&lt;9&gt;/);
		assert.match(email.html, /Custom &lt;Dispenser&gt;/);
		assert.match(email.html, /Requested/);
		assert.match(email.html, /TBD/);
		assert.match(email.html, /Note: Check supplier &lt;lead&gt; time/);
		assert.match(email.html, /Urgent &lt;Quote&gt;<br \/>Check stock/);
		assert.match(email.html, /Deliver to &lt;Back&gt; Dock<br \/>Call on arrival/);
		assert.match(email.html, /Review ORD-10088/);
		assert.doesNotMatch(email.html, /Local Reference/);
		assert.doesNotMatch(email.html, /<Dispenser>/);

		assert.match(email.text, /\[REQ-<9>\] Custom <Dispenser> \[Requested\] x 1 — TBD \| Note: Check supplier <lead> time/);
		assert.match(email.text, /ACTION NEEDED: 1 "Will be requested" non-catalog item/);
		assert.match(email.text, /Review order: https:\/\/sales\.example\.com\/admin\/orders\/88/);
	});

	it('builds status_changed For Review email with Local Reference when synced Maropost ID exists', () => {
		const email = buildOrderForReviewEmail({
			orderId: 91,
			orderNumber: 'ORD-10091',
			maropostOrderId: '25-009100',
			orderType: 'Quote',
			trigger: 'status_changed',
			previousStatus: 'Quote Ready',
			customerDisplayName: 'Illawarra Cleaners',
			submitterName: null,
			submitterEmail: 'rep@rapidcleanillawarra.com.au',
			lines: [
				{
					sku: 'CLEAN-1',
					name: 'Floor Cleaner 5L',
					qty: 4,
					unitPrice: 25,
					lineTotal: 100,
					taxFree: false,
					isRequested: false
				}
			],
			grandTotal: 110,
			taxAmount: 10,
			taxInclusive: false,
			orderUrl: 'https://sales.example.com/admin/orders/91'
		});

		assert.equal(email.subject, 'For Review: ORD-10091 — Illawarra Cleaners');
		assert.match(email.html, /Status Changed To For Review/);
		assert.match(email.html, /moved from <strong>Quote Ready<\/strong> to <strong>For Review<\/strong>/);
		assert.match(email.html, /Local Reference/);
		assert.match(email.html, /ORD-10091/);
		assert.match(email.html, /\(was Quote Ready\)/);
		assert.match(email.html, /\$110\.00 AUD \(incl\. GST\)/);
		assert.doesNotMatch(email.html, /excl\. GST/);
		assert.doesNotMatch(email.html, /Action needed:/);
		assert.doesNotMatch(email.html, /preliminary/);
		assert.match(email.text, /Status: For Review \(was Quote Ready\)/);
		assert.match(email.text, /Local Reference: ORD-10091/);

		const zeroTaxReview = buildOrderForReviewEmail({
			orderId: 92,
			orderNumber: 'ORD-10092',
			orderType: 'Quote',
			trigger: 'created',
			customerDisplayName: 'Illawarra Cleaners',
			submitterName: null,
			submitterEmail: 'rep@rapidcleanillawarra.com.au',
			lines: [],
			grandTotal: 100,
			taxAmount: 0,
			taxInclusive: false,
			orderUrl: 'https://sales.example.com/admin/orders/92'
		});
		assert.match(zeroTaxReview.html, /\$100\.00 AUD</);
		assert.doesNotMatch(zeroTaxReview.html, /incl\. GST|excl\. GST/);
		assert.match(zeroTaxReview.text, /Grand Total: \$100\.00 AUD$/m);
	});

	it('resolves For Review sender to submitter tenant mailbox with default fallback', () => {
		assert.deepEqual(
			resolveForReviewEmailSender({
				submitterEmail: '  rep@rapidcleanillawarra.com.au  ',
				defaultSenderEmail: 'orders@rapidcleanillawarra.com.au'
			}),
			{
				fromEmail: 'rep@rapidcleanillawarra.com.au',
				usesSubmitterMailbox: true,
				fallbackSenderEmail: 'orders@rapidcleanillawarra.com.au'
			}
		);

		assert.deepEqual(
			resolveForReviewEmailSender({
				submitterEmail: 'ORDERS@rapidcleanillawarra.com.au',
				defaultSenderEmail: 'orders@rapidcleanillawarra.com.au'
			}),
			{
				fromEmail: 'ORDERS@rapidcleanillawarra.com.au',
				usesSubmitterMailbox: true,
				fallbackSenderEmail: null
			}
		);

		assert.deepEqual(
			resolveForReviewEmailSender({
				submitterEmail: 'rep@custom-tenant.example',
				defaultSenderEmail: 'sales@custom-tenant.example'
			}),
			{
				fromEmail: 'rep@custom-tenant.example',
				usesSubmitterMailbox: true,
				fallbackSenderEmail: 'sales@custom-tenant.example'
			}
		);

		assert.deepEqual(
			resolveForReviewEmailSender({
				submitterEmail: 'rep@gmail.com',
				defaultSenderEmail: 'orders@rapidcleanillawarra.com.au'
			}),
			{
				fromEmail: 'orders@rapidcleanillawarra.com.au',
				usesSubmitterMailbox: false,
				fallbackSenderEmail: null
			}
		);

		assert.deepEqual(
			resolveForReviewEmailSender({
				submitterEmail: null,
				defaultSenderEmail: 'orders@rapidcleanillawarra.com.au'
			}),
			{
				fromEmail: 'orders@rapidcleanillawarra.com.au',
				usesSubmitterMailbox: false,
				fallbackSenderEmail: null
			}
		);

		assert.deepEqual(
			resolveForReviewEmailSender({
				submitterEmail: 'tech@cleantrade.com.au',
				defaultSenderEmail: 'orders@rapidcleanillawarra.com.au',
				tenantDomains: ['rapidcleanillawarra.com.au', 'cleantrade.com.au']
			}),
			{
				fromEmail: 'tech@cleantrade.com.au',
				usesSubmitterMailbox: true,
				fallbackSenderEmail: 'orders@rapidcleanillawarra.com.au'
			}
		);

		assert.deepEqual(
			resolveForReviewEmailSender({
				submitterEmail: 'rep@gmail.com',
				defaultSenderEmail: ''
			}),
			{
				fromEmail: null,
				usesSubmitterMailbox: false,
				fallbackSenderEmail: null
			}
		);
	});

	it('falls back only on Graph send-stage mailbox rejection statuses', () => {
		assert.equal(shouldFallbackForReviewSenderError({ stage: 'send', status: 400 }), true);
		assert.equal(shouldFallbackForReviewSenderError({ stage: 'send', status: 403 }), true);
		assert.equal(shouldFallbackForReviewSenderError({ stage: 'send', status: 404 }), true);

		assert.equal(shouldFallbackForReviewSenderError({ stage: 'auth', status: 401 }), false);
		assert.equal(shouldFallbackForReviewSenderError({ stage: 'config' }), false);
		assert.equal(shouldFallbackForReviewSenderError({ stage: 'send', status: 429 }), false);
		assert.equal(shouldFallbackForReviewSenderError({ stage: 'send', status: 500 }), false);
		assert.equal(shouldFallbackForReviewSenderError(new Error('network error')), false);
		assert.equal(shouldFallbackForReviewSenderError(null), false);
	});
});

describe('Order email conversation helpers', () => {
	it('matches exact order_number tokens without matching backorders or longer numbers', () => {
		assert.equal(matchesOrderNumberToken('For Review: SO-00042 — Acme', 'SO-00042'), true);
		assert.equal(
			matchesOrderNumberToken('Quote Ready: 25-001234 [SO-00042] — Acme', 'SO-00042'),
			true
		);
		assert.equal(matchesOrderNumberToken('Please check so-00042.', 'SO-00042'), true);
		assert.equal(matchesOrderNumberToken('Backorder SO-00042-BO1 update', 'SO-00042'), false);
		assert.equal(matchesOrderNumberToken('Order SO-000420 inquiry', 'SO-00042'), false);
		assert.equal(matchesOrderNumberToken('Backorder SO-00042-BO1 update', 'SO-00042-BO1'), true);
		assert.equal(matchesOrderNumberToken(null, 'SO-00042'), false);
	});

	it('normalizes internetMessageId and falls back cleanly', () => {
		assert.equal(
			normalizeInternetMessageId(' <ABC123@RapidClean.local> ', 'graph-1'),
			'<abc123@rapidclean.local>'
		);
		assert.equal(normalizeInternetMessageId('   ', 'Graph-MSG-1'), 'graph:graph-msg-1');
	});

	it('splits Outlook, Gmail, and > quoted reply chains while keeping standalone text intact', () => {
		const outlookReply = [
			'Hi team, stock arrives Thursday.',
			'',
			'Thanks,',
			'Marketing',
			'',
			'From: Orders <orders@rapidcleanillawarra.com.au>',
			'Sent: Tuesday, 8 December 2026 6:30 PM',
			'To: Marketing',
			'Subject: For Review: SO-00042',
			'',
			'Original body here'
		].join('\n');

		assert.deepEqual(splitQuotedEmailBody(outlookReply), {
			latestText: 'Hi team, stock arrives Thursday.\n\nThanks,\nMarketing',
			quotedText: [
				'From: Orders <orders@rapidcleanillawarra.com.au>',
				'Sent: Tuesday, 8 December 2026 6:30 PM',
				'To: Marketing',
				'Subject: For Review: SO-00042',
				'',
				'Original body here'
			].join('\n')
		});

		const gmailReply = [
			'Approved to proceed.',
			'',
			'On Tue, 8 Dec 2026 at 18:45, Sam <sam@rapidcleanillawarra.com.au> wrote:',
			'> Please review SO-00042'
		].join('\n');

		assert.deepEqual(splitQuotedEmailBody(gmailReply), {
			latestText: 'Approved to proceed.',
			quotedText:
				'On Tue, 8 Dec 2026 at 18:45, Sam <sam@rapidcleanillawarra.com.au> wrote:\n> Please review SO-00042'
		});

		const plain = 'Fresh standalone email\nWith two lines';
		assert.deepEqual(splitQuotedEmailBody(plain), {
			latestText: plain,
			quotedText: null
		});
	});

	it('groups messages into multiple threads sorted by latest activity with chronological replies', () => {
		const makeMsg = (overrides: Partial<OrderEmailMessage>): OrderEmailMessage => ({
			id: 1,
			orderId: 42,
			internetMessageId: '<m1@local>',
			graphMessageId: 'g1',
			graphConversationId: 'conv-1',
			conversationRootId: '',
			sourceMailbox: 'orders@rapidcleanillawarra.com.au',
			subject: 'For Review: SO-00042',
			fromName: 'Orders',
			fromEmail: 'orders@rapidcleanillawarra.com.au',
			toRecipients: [{ address: 'marketing@rapidcleanillawarra.com.au', name: 'Marketing' }],
			ccRecipients: [],
			bodyPreview: 'Preview',
			bodyText: 'Body',
			hasAttachments: false,
			webLink: null,
			mailboxWebLinks: {},
			sentAt: '2026-12-08T08:00:00.000Z',
			syncedAt: '2026-12-08T09:00:00.000Z',
			...overrides
		});

		const threads = groupOrderEmailsIntoThreads([
			makeMsg({
				id: 2,
				internetMessageId: '<m2@local>',
				graphConversationId: 'conv-1',
				subject: 'Re: For Review: SO-00042',
				fromName: 'Marketing',
				fromEmail: 'marketing@rapidcleanillawarra.com.au',
				sentAt: '2026-12-08T08:15:00.000Z'
			}),
			makeMsg({
				id: 1,
				internetMessageId: '<m1@local>',
				graphConversationId: 'conv-1',
				subject: 'For Review: SO-00042',
				sentAt: '2026-12-08T08:00:00.000Z'
			}),
			makeMsg({
				id: 3,
				internetMessageId: '<m3@local>',
				graphConversationId: 'conv-2',
				subject: 'Supplier ETA for SO-00042',
				fromName: null,
				fromEmail: 'supplier@example.com',
				hasAttachments: true,
				sentAt: '2026-12-08T09:30:00.000Z'
			})
		]);

		assert.equal(threads.length, 2);
		assert.equal(threads[0].conversationId, 'conv-2');
		assert.equal(threads[0].subject, 'Supplier ETA for SO-00042');
		assert.equal(threads[0].hasAttachments, true);

		assert.equal(threads[1].conversationId, 'conv-1');
		assert.equal(threads[1].subject, 'For Review: SO-00042');
		assert.equal(threads[1].messageCount, 2);
		assert.deepEqual(
			threads[1].messages.map((m) => m.id),
			[1, 2]
		);
		assert.ok(
			threads[1].participants.includes('Marketing <marketing@rapidcleanillawarra.com.au>')
		);
	});

	it('merges cross-mailbox Exchange conversationIds sharing the same thread root into one thread', () => {
		const ordersConvId =
			'AAQkADFjMDE1YjkzLTMwZTItNDg1Yy1hZDNkLTEyZGE4NGMyZTNkYgAQAOMj_QAUd5VAhOqcq8P4raw=';
		const marketingConvId =
			'AAQkADJjZDk1YWMwLTFhYjQtNGM1MC1hYzYwLTY1NjIzNDRmZTBjOQAQAOMj_QAUd5VAhOqcq8P4raw=';

		assert.equal(
			extractConversationRootId(null, ordersConvId),
			extractConversationRootId(null, marketingConvId)
		);

		const makeMsg = (overrides: Partial<OrderEmailMessage>): OrderEmailMessage => ({
			id: 1,
			orderId: 12,
			internetMessageId: '<m1@local>',
			graphMessageId: 'g1',
			graphConversationId: ordersConvId,
			conversationRootId: '',
			sourceMailbox: 'orders@rapidcleanillawarra.com.au',
			subject: 'For Review: SO-00009 — Rapid Clean Illawarra',
			fromName: 'Orders',
			fromEmail: 'orders@rapidcleanillawarra.com.au',
			toRecipients: [],
			ccRecipients: [],
			bodyPreview: '',
			bodyText: 'Body',
			hasAttachments: false,
			webLink: null,
			mailboxWebLinks: {},
			sentAt: '2026-12-08T12:00:18.000Z',
			syncedAt: '2026-12-08T12:03:00.000Z',
			...overrides
		});

		const threads = groupOrderEmailsIntoThreads([
			makeMsg({
				id: 3,
				internetMessageId: '<m3@local>',
				graphConversationId: marketingConvId,
				sourceMailbox: 'marketing@rapidcleanillawarra.com.au',
				subject: 'Re: For Review: SO-00009 — Rapid Clean Illawarra',
				fromEmail: 'marketing@rapidcleanillawarra.com.au',
				sentAt: '2026-12-08T12:02:15.000Z'
			}),
			makeMsg({ id: 1 })
		]);

		assert.equal(threads.length, 1);
		assert.equal(threads[0].messageCount, 2);
		assert.deepEqual(
			threads[0].messages.map((m) => m.id),
			[1, 3]
		);
	});

	it('resolves Outlook Web links preferring the signed-in user mailbox before shared mailboxes', () => {
		const msg = {
			sourceMailbox: 'marketing@rapidcleanillawarra.com.au',
			webLink: 'https://outlook.office365.com/owa/?ItemID=fallback',
			mailboxWebLinks: {
				'orders@rapidcleanillawarra.com.au': 'https://outlook.office365.com/owa/?ItemID=orders',
				'marketing@rapidcleanillawarra.com.au': 'https://outlook.office365.com/owa/?ItemID=marketing',
				'rep@rapidcleanillawarra.com.au': 'https://outlook.office365.com/owa/?ItemID=rep'
			}
		};

		assert.deepEqual(resolveOutlookWebLink(msg, 'REP@rapidcleanillawarra.com.au'), {
			url: 'https://outlook.office365.com/owa/?ItemID=rep',
			mailbox: 'rep@rapidcleanillawarra.com.au'
		});
		assert.deepEqual(resolveOutlookWebLink(msg, 'other@rapidcleanillawarra.com.au'), {
			url: 'https://outlook.office365.com/owa/?ItemID=orders',
			mailbox: 'orders@rapidcleanillawarra.com.au'
		});
		assert.deepEqual(
			resolveOutlookWebLink(
				{
					sourceMailbox: 'orders@rapidcleanillawarra.com.au',
					webLink: 'javascript:alert(1)',
					mailboxWebLinks: {}
				},
				'rep@rapidcleanillawarra.com.au'
			),
			null
		);
	});

	it('monitors order creator and email-event mailboxes across verified domains and falls back only when none are valid', () => {
		const domains = ['rapidcleanillawarra.com.au', 'cleantrade.com.au'];

		assert.deepEqual(
			selectOrderMonitoredMailboxes({
				creatorEmail: 'tech@cleantrade.com.au',
				emailEventMailboxes: [
					'orders@rapidcleanillawarra.com.au',
					'TECH@cleantrade.com.au',
					'marketing@rapidcleanillawarra.com.au'
				],
				fallbackMailbox: 'orders@rapidcleanillawarra.com.au',
				allowedDomains: domains
			}),
			[
				'tech@cleantrade.com.au',
				'orders@rapidcleanillawarra.com.au',
				'marketing@rapidcleanillawarra.com.au'
			]
		);

		assert.deepEqual(
			selectOrderMonitoredMailboxes({
				creatorEmail: 'tech@cleantrade.com.au',
				emailEventMailboxes: [],
				fallbackMailbox: 'orders@rapidcleanillawarra.com.au',
				allowedDomains: domains
			}),
			['tech@cleantrade.com.au']
		);

		assert.deepEqual(
			selectOrderMonitoredMailboxes({
				creatorEmail: 'external.user@gmail.com',
				emailEventMailboxes: ['another@yahoo.com', 'sales@rapidcleanillawarra.com.au'],
				fallbackMailbox: 'orders@rapidcleanillawarra.com.au',
				allowedDomains: domains
			}),
			['sales@rapidcleanillawarra.com.au']
		);

		assert.deepEqual(
			selectOrderMonitoredMailboxes({
				creatorEmail: 'external.user@gmail.com',
				emailEventMailboxes: [],
				fallbackMailbox: 'orders@rapidcleanillawarra.com.au',
				allowedDomains: domains
			}),
			['orders@rapidcleanillawarra.com.au']
		);
	});
});

describe('Customer quote email builder & sender resolution', () => {
	it('enables sending customer quotes for Quote Ready, Quote, Quote Sent, and Quote Adjustment statuses', () => {
		assert.equal(canSendQuoteToCustomer('Quote Ready'), true);
		assert.equal(canSendQuoteToCustomer('Quote'), true);
		assert.equal(canSendQuoteToCustomer('Quote Sent'), true);
		assert.equal(canSendQuoteToCustomer('Quote Adjustment'), true);
		assert.equal(canSendQuoteToCustomer(' Quote Ready '), true);
		assert.equal(canSendQuoteToCustomer('For Review'), false);
		assert.equal(canSendQuoteToCustomer('Under Review'), false);
		assert.equal(canSendQuoteToCustomer('Approved'), false);
		assert.equal(canSendQuoteToCustomer('Cancelled'), false);
		assert.equal(canSendQuoteToCustomer(null), false);
	});

	it('builds customer quote subjects using the immutable order number', () => {
		assert.equal(
			buildDefaultCustomerQuoteSubject('SO-00009'),
			'Quote SO-00009 — Rapid Clean Illawarra'
		);
		assert.equal(
			buildDefaultCustomerQuoteSubject('  QT-1042  '),
			'Quote QT-1042 — Rapid Clean Illawarra'
		);
	});

	it('resolves tenant mailbox senders vs external email fallback', () => {
		assert.deepEqual(
			resolveCustomerQuoteSender({
				currentUserEmail: 'Marketing@RapidCleanIllawarra.com.au',
				defaultSenderEmail: 'orders@rapidcleanillawarra.com.au'
			}),
			{
				fromEmail: 'marketing@rapidcleanillawarra.com.au',
				usesLoggedInMailbox: true,
				fallbackReason: null
			}
		);

		assert.deepEqual(
			resolveCustomerQuoteSender({
				currentUserEmail: 'tech@cleantrade.com.au',
				defaultSenderEmail: 'orders@rapidcleanillawarra.com.au',
				tenantDomains: ['rapidcleanillawarra.com.au', 'cleantrade.com.au']
			}),
			{
				fromEmail: 'tech@cleantrade.com.au',
				usesLoggedInMailbox: true,
				fallbackReason: null
			}
		);

		const external = resolveCustomerQuoteSender({
			currentUserEmail: 'cervezajoeven@gmail.com',
			defaultSenderEmail: 'orders@rapidcleanillawarra.com.au'
		});
		assert.equal(external.fromEmail, 'orders@rapidcleanillawarra.com.au');
		assert.equal(external.usesLoggedInMailbox, false);
		assert.match(external.fallbackReason ?? '', /cervezajoeven@gmail\.com/);

		const missing = resolveCustomerQuoteSender({
			currentUserEmail: null,
			defaultSenderEmail: 'orders@rapidcleanillawarra.com.au'
		});
		assert.equal(missing.fromEmail, 'orders@rapidcleanillawarra.com.au');
		assert.equal(missing.usesLoggedInMailbox, false);
		assert.ok(missing.fallbackReason);
	});

	it('builds escaped HTML and text customer quote emails with optional message and backorders', () => {
		const baseContext: CustomerQuoteEmailContext = {
			orderId: 9,
			orderNumber: 'SO-00009',
			orderType: 'Quote',
			status: 'Quote Ready',
			createdAt: '2026-12-08T10:00:00.000Z',
			dateRequired: '2026-12-15',
			purchaseOrderNumber: 'PO-<77>',
			customerDisplayName: 'Acme & <Co>',
			billingName: 'Jane <Buyer>',
			billingCompany: 'Acme Pty Ltd',
			billingAddress: {
				company: 'Acme Pty Ltd',
				street1: '10 Main St',
				suburb: 'Wollongong',
				state: 'NSW',
				postalCode: '2500'
			},
			shippingAddress: {
				company: 'Acme Warehouse',
				street1: '20 Dock Rd',
				suburb: 'Port Kembla',
				state: 'NSW',
				postalCode: '2505'
			},
			shippingOption: 'Local Courier',
			customerInstructions: 'Deliver to <Rear Dock>\nCall on arrival',
			personalMessage: 'Hi Jane,\nHere is your <updated> quote.',
			senderName: 'Luke Richardson',
			senderEmail: 'luke@rapidcleanillawarra.com.au',
			taxInclusive: false,
			taxRate: 10,
			productSubtotal: 200,
			discountSubtotal: 20,
			shippingCost: 15,
			surchargeAmount: 0,
			taxAmount: 19.5,
			grandTotal: 214.5,
			lines: [
				{
					sku: 'CLEAN-<01>',
					title: 'Floor Cleaner & <Degreaser>',
					qty: 2,
					unitPrice: 100,
					discountPercent: 10,
					lineTotal: 180
				}
			],
			includeBackorders: true,
			backorders: [
				{
					orderNumber: 'BO-00010',
					status: 'Backorder',
					lines: [
						{
							sku: 'MOP-99',
							title: 'Microfibre Mop <Head>',
							qty: 5,
							unitPrice: 25,
							discountPercent: 0,
							lineTotal: 125
						}
					]
				}
			]
		};

		const withBackorders = buildCustomerQuoteEmail(baseContext);
		assert.equal(withBackorders.subject, 'Quote SO-00009 — Rapid Clean Illawarra');
		assert.match(withBackorders.html, /Hi Jane,/);
		assert.doesNotMatch(withBackorders.html, /Hi Jane &lt;Buyer&gt;,/);
		assert.match(withBackorders.html, /Prepared for Acme &amp; &lt;Co&gt;/);
		assert.match(withBackorders.html, /Here is your &lt;updated&gt; quote\./);
		assert.match(withBackorders.html, /Floor Cleaner &amp; &lt;Degreaser&gt;/);
		assert.match(withBackorders.html, /CLEAN-&lt;01&gt;/);
		assert.match(withBackorders.html, /Discount/);
		assert.match(withBackorders.html, /\$214\.50/);
		assert.match(withBackorders.html, /incl\. GST/);
		assert.doesNotMatch(withBackorders.html, /excl\. GST/);
		assert.match(withBackorders.text, /Grand Total \(AUD\): \$214\.50 incl\. GST/);
		assert.doesNotMatch(withBackorders.text, /excl\. GST/);
		assert.match(withBackorders.html, /Items on Backorder \(Pending Stock\)/);
		assert.match(withBackorders.html, /BO-00010/);
		assert.match(withBackorders.html, /Deliver to &lt;Rear Dock&gt;<br \/>Call on arrival/);
		assert.match(withBackorders.text, /Items on Backorder \(Pending Stock\):/);
		assert.match(withBackorders.text, /BO-00010 \(Backorder\):/);

		const escapedFirstName = buildCustomerQuoteEmail({
			...baseContext,
			billingFirstName: '<Jane>'
		});
		assert.match(escapedFirstName.html, /Hi &lt;Jane&gt;,/);
		assert.match(escapedFirstName.text, /Hi <Jane>,/);

		const zeroTaxQuote = buildCustomerQuoteEmail({
			...baseContext,
			taxAmount: 0,
			grandTotal: 100
		});
		assert.doesNotMatch(zeroTaxQuote.html, /incl\. GST|excl\. GST/);
		assert.match(zeroTaxQuote.text, /Grand Total \(AUD\): \$100\.00$/m);
		assert.doesNotMatch(zeroTaxQuote.text, /incl\. GST|excl\. GST/);

		const withoutBackorders = buildCustomerQuoteEmail({
			...baseContext,
			includeBackorders: false,
			discountSubtotal: 0,
			lines: [
				{
					sku: 'CLEAN-01',
					title: 'Floor Cleaner',
					qty: 2,
					unitPrice: 100,
					discountPercent: 0,
					lineTotal: 200
				}
			]
		});
		assert.doesNotMatch(withoutBackorders.html, /Items on Backorder \(Pending Stock\)/);
		assert.doesNotMatch(withoutBackorders.html, /BO-00010/);
		assert.doesNotMatch(withoutBackorders.text, /Items on Backorder/);
		assert.doesNotMatch(withoutBackorders.html, />Discount</);
		assert.doesNotMatch(withoutBackorders.html, /<img\b/i);
	});

	it('resolves customer quote greeting first name with shipping, company, and fallback chain', () => {
		assert.equal(extractFirstName('  Jane Doe  '), 'Jane');
		assert.equal(extractFirstName('   '), '');
		assert.equal(resolveGrandTotalTaxLabel(10), 'incl. GST');
		assert.equal(resolveGrandTotalTaxLabel(0), '');
		assert.equal(resolveGrandTotalTaxLabel(null), '');

		assert.equal(
			resolveCustomerQuoteGreetingName({
				billingFirstName: 'Mary Ann',
				billingName: 'Mary Ann Smith',
				shippingFirstName: 'Sam',
				billingCompany: 'Acme Pty Ltd'
			}),
			'Mary Ann'
		);

		// Blank billingFirstName must NOT fall back to billingName (which may contain only last name)
		assert.equal(
			resolveCustomerQuoteGreetingName({
				billingFirstName: null,
				billingName: 'Doe',
				shippingFirstName: 'Sam',
				billingCompany: 'Acme Pty Ltd'
			}),
			'Sam'
		);

		assert.equal(
			resolveCustomerQuoteGreetingName({
				billingFirstName: null,
				billingName: 'Doe',
				shippingFirstName: null,
				billingCompany: 'Acme Pty Ltd'
			}),
			'Acme Pty Ltd'
		);

		assert.equal(
			resolveCustomerQuoteGreetingName({
				billingFirstName: null,
				billingName: null,
				shippingFirstName: null,
				billingCompany: null,
				shippingAddress: { company: 'Acme Dock' }
			}),
			'Acme Dock'
		);

		assert.equal(
			resolveCustomerQuoteGreetingName({
				billingFirstName: null,
				billingName: null,
				shippingFirstName: null,
				billingCompany: null,
				billingAddress: null,
				shippingAddress: null
			}),
			'there'
		);
	});

	it('renders safe product thumbnails on quote and backorder lines and filters unsafe URLs', () => {
		const emailWithImages = buildCustomerQuoteEmail({
			orderId: 22,
			orderNumber: 'SO-00022',
			orderType: 'Quote',
			status: 'Quote Ready',
			createdAt: '2026-12-08T10:00:00.000Z',
			customerDisplayName: 'Clean Co',
			taxInclusive: true,
			taxRate: 10,
			productSubtotal: 150,
			discountSubtotal: 0,
			shippingCost: 0,
			surchargeAmount: 0,
			taxAmount: 13.64,
			grandTotal: 150,
			lines: [
				{
					sku: 'CLEAN-01',
					title: 'Floor Cleaner',
					qty: 1,
					unitPrice: 100,
					discountPercent: 0,
					lineTotal: 100,
					imageUrl: 'https://cdn.example.com/img.png?w=200&h=200'
				},
				{
					sku: 'CLEAN-02',
					title: 'Spray Bottle',
					qty: 1,
					unitPrice: 50,
					discountPercent: 0,
					lineTotal: 50,
					imageUrl: 'javascript:alert(1)'
				}
			],
			includeBackorders: true,
			backorders: [
				{
					orderNumber: 'BO-00023',
					status: 'Backorder',
					lines: [
						{
							sku: 'MOP-99',
							title: 'Mop Head',
							qty: 2,
							unitPrice: 20,
							discountPercent: 0,
							lineTotal: 40,
							imageUrl: 'https://cdn.example.com/mop.jpg?size=small&fmt=webp'
						},
						{
							sku: 'MOP-100',
							title: 'Mop Handle',
							qty: 1,
							unitPrice: 15,
							discountPercent: 0,
							lineTotal: 15,
							imageUrl: null
						}
					]
				}
			]
		});

		assert.match(
			emailWithImages.html,
			/<img src="https:\/\/cdn\.example\.com\/img\.png\?w=200&amp;h=200" alt="Floor Cleaner" width="52" height="52"/
		);
		assert.match(
			emailWithImages.html,
			/<img src="https:\/\/cdn\.example\.com\/mop\.jpg\?size=small&amp;fmt=webp" alt="Mop Head" width="40" height="40"/
		);
		assert.match(emailWithImages.html, />No img</);
		assert.doesNotMatch(emailWithImages.html, /javascript:/i);

		const emailWithInlineCids = buildCustomerQuoteEmail({
			orderId: 24,
			orderNumber: 'SO-00024',
			orderType: 'Quote',
			status: 'Quote Ready',
			createdAt: '2026-12-08T10:00:00.000Z',
			customerDisplayName: 'Clean Co',
			taxInclusive: true,
			taxRate: 10,
			productSubtotal: 100,
			discountSubtotal: 0,
			shippingCost: 0,
			surchargeAmount: 0,
			taxAmount: 9.09,
			grandTotal: 100,
			inlineImageCidByUrl: {
				'https://cdn.example.com/img.png?w=200&h=200': 'quote-item-1@rapidclean.local'
			},
			lines: [
				{
					sku: 'CLEAN-01',
					title: 'Floor Cleaner',
					qty: 1,
					unitPrice: 100,
					discountPercent: 0,
					lineTotal: 100,
					imageUrl: 'https://cdn.example.com/img.png?w=200&h=200'
				},
				{
					sku: 'CLEAN-03',
					title: 'No Image Item',
					qty: 1,
					unitPrice: 20,
					discountPercent: 0,
					lineTotal: 20,
					imageUrl: null
				}
			],
			includeBackorders: false,
			backorders: []
		});
		assert.match(
			emailWithInlineCids.html,
			/<img src="cid:quote-item-1@rapidclean\.local" alt="Floor Cleaner" width="52" height="52"/
		);
		assert.match(emailWithInlineCids.html, />No img</);

		const emailWithOnlyUnsafeUrl = buildCustomerQuoteEmail({
			orderId: 23,
			orderNumber: 'SO-00023',
			orderType: 'Quote',
			status: 'Quote Ready',
			createdAt: '2026-12-08T10:00:00.000Z',
			customerDisplayName: 'Clean Co',
			taxInclusive: true,
			taxRate: 10,
			productSubtotal: 50,
			discountSubtotal: 0,
			shippingCost: 0,
			surchargeAmount: 0,
			taxAmount: 4.55,
			grandTotal: 50,
			lines: [
				{
					sku: 'CLEAN-02',
					title: 'Spray Bottle',
					qty: 1,
					unitPrice: 50,
					discountPercent: 0,
					lineTotal: 50,
					imageUrl: 'data:text/html,<script>alert(1)</script>'
				}
			],
			includeBackorders: false,
			backorders: []
		});
		assert.doesNotMatch(emailWithOnlyUnsafeUrl.html, /<img\b/i);
		assert.match(emailWithOnlyUnsafeUrl.html, />No img</);
	});
});

describe('Customer quote approval links & security helpers', () => {
	it('normalizes expiry days to supported options defaulting to 14', () => {
		assert.equal(normalizeQuoteApprovalExpiryDays(7), 7);
		assert.equal(normalizeQuoteApprovalExpiryDays('14'), 14);
		assert.equal(normalizeQuoteApprovalExpiryDays(30), 30);
		assert.equal(normalizeQuoteApprovalExpiryDays(999), 14);
		assert.equal(normalizeQuoteApprovalExpiryDays(null), 14);

		const iso = computeQuoteApprovalExpiryIso(14, new Date('2026-12-09T00:00:00.000Z'));
		assert.equal(iso, '2026-12-23T00:00:00.000Z');
	});

	it('generates URL-safe high-entropy tokens and deterministic SHA-256 digests', async () => {
		const first = await generateQuoteApprovalToken();
		const second = await generateQuoteApprovalToken();

		assert.notEqual(first.rawToken, second.rawToken);
		assert.match(first.rawToken, /^[A-Za-z0-9_-]{40,}$/);
		assert.match(first.tokenHash, /^[a-f0-9]{64}$/);
		assert.equal(await hashQuoteApprovalToken(first.rawToken), first.tokenHash);
		assert.equal(await hashQuoteApprovalToken('   '), '');
	});

	it('computes deterministic quote snapshot hashes sensitive to pricing and backorder toggles', async () => {
		const snapshotBase: QuoteSnapshotSource = {
			orderType: 'Quote',
			taxInclusive: false,
			taxRate: 10,
			shippingOption: 'Local',
			shippingCost: 15,
			productSubtotal: 200,
			discountSubtotal: 0,
			surchargeAmount: 0,
			taxAmount: 21.5,
			grandTotal: 236.5,
			lines: [
				{
					sku: 'CLEAN-01',
					title: 'Floor Cleaner',
					qty: 2,
					unitPrice: 100,
					discountPercent: 0,
					lineTotal: 200
				}
			],
			backorders: [
				{
					orderNumber: 'BO-00010',
					status: 'Backorder',
					lines: [
						{
							sku: 'MOP-99',
							title: 'Mop Head',
							qty: 1,
							unitPrice: 25,
							discountPercent: 0,
							lineTotal: 25
						}
					]
				}
			]
		};

		const hashA = await computeQuoteSnapshotHash(snapshotBase, false);
		const hashB = await computeQuoteSnapshotHash({ ...snapshotBase }, false);
		const hashWithBo = await computeQuoteSnapshotHash(snapshotBase, true);
		const hashEditedPrice = await computeQuoteSnapshotHash(
			{
				...snapshotBase,
				lines: [{ ...snapshotBase.lines[0], unitPrice: 105, lineTotal: 210 }],
				grandTotal: 247.5
			},
			false
		);

		assert.equal(hashA, hashB);
		assert.notEqual(hashA, hashWithBo);
		assert.notEqual(hashA, hashEditedPrice);
	});

	it('evaluates valid, already_approved, revoked, cancelled, expired, and stale states accurately', () => {
		const now = new Date('2026-12-09T12:00:00.000Z');
		const baseApproval = {
			approvedAt: null,
			revokedAt: null,
			expiresAt: '2026-12-23T12:00:00.000Z',
			quoteSnapshotHash: 'hash-1'
		};

		assert.equal(
			evaluateQuoteApprovalState({
				approval: baseApproval,
				currentOrderStatus: 'Quote Ready',
				currentSnapshotHash: 'hash-1',
				now
			}),
			'valid'
		);
		assert.equal(
			evaluateQuoteApprovalState({
				approval: { ...baseApproval, approvedAt: '2026-12-09T11:00:00.000Z' },
				currentOrderStatus: 'Approved',
				currentSnapshotHash: 'different-hash',
				now
			}),
			'already_approved'
		);
		assert.equal(
			evaluateQuoteApprovalState({
				approval: { ...baseApproval, revokedAt: '2026-12-09T11:30:00.000Z' },
				currentOrderStatus: 'Quote Ready',
				currentSnapshotHash: 'hash-1',
				now
			}),
			'revoked'
		);
		assert.equal(
			evaluateQuoteApprovalState({
				approval: baseApproval,
				currentOrderStatus: 'Cancelled',
				currentSnapshotHash: 'hash-1',
				now
			}),
			'revoked'
		);
		assert.equal(
			evaluateQuoteApprovalState({
				approval: { ...baseApproval, expiresAt: '2026-12-09T11:59:59.000Z' },
				currentOrderStatus: 'Quote Ready',
				currentSnapshotHash: 'hash-1',
				now
			}),
			'expired'
		);
		assert.equal(
			evaluateQuoteApprovalState({
				approval: baseApproval,
				currentOrderStatus: 'Quote Ready',
				currentSnapshotHash: 'hash-2',
				now
			}),
			'stale'
		);
		assert.equal(
			evaluateQuoteApprovalState({
				approval: {
					...baseApproval,
					responseAction: 'adjust',
					respondedAt: '2026-12-09T11:45:00.000Z'
				},
				currentOrderStatus: 'Quote Ready',
				currentSnapshotHash: 'different-hash',
				now
			}),
			'adjustment_requested'
		);
		assert.equal(
			evaluateQuoteApprovalState({
				approval: {
					...baseApproval,
					responseAction: 'cancel',
					respondedAt: '2026-12-09T11:50:00.000Z'
				},
				currentOrderStatus: 'Quote Ready',
				currentSnapshotHash: 'hash-1',
				now
			}),
			'cancellation_requested'
		);
	});

	it('renders Approve, Request Adjustment, and Cancel CTAs in quote emails and escapes response emails', () => {
		const quoteWithCta = buildCustomerQuoteEmail({
			orderId: 31,
			orderNumber: 'SO-00031',
			orderType: 'Quote',
			status: 'Quote Ready',
			createdAt: '2026-12-09T01:00:00.000Z',
			customerDisplayName: 'Coastal Cleaning',
			taxInclusive: false,
			taxRate: 10,
			productSubtotal: 100,
			discountSubtotal: 0,
			shippingCost: 0,
			surchargeAmount: 0,
			taxAmount: 10,
			grandTotal: 110,
			lines: [
				{
					sku: 'CL-1',
					title: 'Sanitiser',
					qty: 1,
					unitPrice: 100,
					discountPercent: 0,
					lineTotal: 100
				}
			],
			includeBackorders: false,
			backorders: [],
			approvalUrl: 'https://sales.example.com/quotes/abc_123',
			approvalExpiresAt: '2026-12-23T01:00:00.000Z'
		});
		assert.match(
			quoteWithCta.html,
			/href="https:\/\/sales\.example\.com\/quotes\/abc_123\?action=approve"/
		);
		assert.match(
			quoteWithCta.html,
			/href="https:\/\/sales\.example\.com\/quotes\/abc_123\?action=adjust"/
		);
		assert.match(
			quoteWithCta.html,
			/href="https:\/\/sales\.example\.com\/quotes\/abc_123\?action=cancel"/
		);
		assert.match(quoteWithCta.html, /Approve Quote/);
		assert.match(quoteWithCta.html, /Request Adjustment/);
		assert.match(quoteWithCta.html, /Cancel Quote/);
		assert.match(quoteWithCta.html, /valid until/i);
		assert.match(quoteWithCta.text, /Approve Quote: https:\/\/sales\.example\.com\/quotes\/abc_123\?action=approve/);
		assert.match(quoteWithCta.text, /Request Adjustment: https:\/\/sales\.example\.com\/quotes\/abc_123\?action=adjust/);
		assert.match(quoteWithCta.text, /Cancel Quote: https:\/\/sales\.example\.com\/quotes\/abc_123\?action=cancel/);

		const quoteWithUnsafeCta = buildCustomerQuoteEmail({
			orderId: 32,
			orderNumber: 'SO-00032',
			orderType: 'Quote',
			status: 'Quote Ready',
			createdAt: '2026-12-09T01:00:00.000Z',
			customerDisplayName: 'Coastal Cleaning',
			taxInclusive: false,
			taxRate: 10,
			productSubtotal: 100,
			discountSubtotal: 0,
			shippingCost: 0,
			surchargeAmount: 0,
			taxAmount: 10,
			grandTotal: 110,
			lines: [],
			includeBackorders: false,
			backorders: [],
			approvalUrl: 'javascript:alert(1)'
		});
		assert.doesNotMatch(quoteWithUnsafeCta.html, /javascript:/i);
		assert.doesNotMatch(quoteWithUnsafeCta.html, /Approve Quote/);
		assert.doesNotMatch(quoteWithUnsafeCta.html, /Request Adjustment/);
		assert.doesNotMatch(quoteWithUnsafeCta.html, /Cancel Quote/);

		const repEmail = buildQuoteApprovedRepEmail({
			orderId: 31,
			orderNumber: 'SO-00031',
			orderType: 'Quote',
			customerDisplayName: 'Acme & <Co>',
			approverName: 'Jane <Approver>',
			purchaseOrderNumber: 'PO-<55>',
			approvalNote: 'Deliver <Monday>\nLeave at dock',
			approvedAt: '2026-12-09T02:00:00.000Z',
			grandTotal: 110,
			taxAmount: 10,
			taxInclusive: false,
			orderUrl: 'https://sales.example.com/admin/orders/31'
		});
		assert.equal(repEmail.subject, 'Quote Approved: SO-00031 — Acme & <Co>');
		assert.match(repEmail.html, /Jane &lt;Approver&gt;/);
		assert.match(repEmail.html, /\$110\.00 AUD \(incl\. GST\)/);
		assert.doesNotMatch(repEmail.html, /excl\. GST/);
		assert.match(repEmail.html, /PO-&lt;55&gt;/);
		assert.match(repEmail.html, /Deliver &lt;Monday&gt;<br \/>Leave at dock/);
		assert.match(repEmail.html, /View Order &amp; Push to Maropost/);

		const customerEmail = buildQuoteApprovedCustomerEmail({
			orderNumber: 'SO-00031',
			customerDisplayName: 'Acme & <Co>',
			approverName: 'Jane <Approver>',
			purchaseOrderNumber: 'PO-55',
			approvalNote: null,
			approvedAt: '2026-12-09T02:00:00.000Z',
			grandTotal: 110,
			taxAmount: 10,
			taxInclusive: false,
			senderName: 'Luke Richardson',
			senderEmail: 'luke@rapidcleanillawarra.com.au'
		});
		assert.equal(customerEmail.subject, 'Quote Approved: SO-00031 — Rapid Clean Illawarra');
		assert.match(customerEmail.html, /Hi Jane,/);
		assert.doesNotMatch(customerEmail.html, /Hi Jane &lt;Approver&gt;,/);
		assert.match(customerEmail.html, /Approved By<\/td>\s*<td[^>]*>Jane &lt;Approver&gt;/);
		assert.match(customerEmail.html, /\$110\.00 AUD \(incl\. GST\)/);
		assert.doesNotMatch(customerEmail.html, /excl\. GST/);
		assert.match(customerEmail.text, /Hi Jane,/);
		assert.match(customerEmail.html, /luke@rapidcleanillawarra\.com\.au/);

		const adjRepEmail = buildQuoteAdjustmentRepEmail({
			orderId: 31,
			orderNumber: 'SO-00031',
			orderType: 'Quote',
			customerDisplayName: 'Acme & <Co>',
			responderName: 'Jane <Requester>',
			adjustmentDetails: 'Change qty to <5>\nExclude freight',
			respondedAt: '2026-12-09T02:30:00.000Z',
			grandTotal: 110,
			taxAmount: 10,
			taxInclusive: false,
			orderUrl: 'https://sales.example.com/admin/orders/31'
		});
		assert.equal(adjRepEmail.subject, 'Adjustment Requested: SO-00031 — Acme & <Co>');
		assert.match(adjRepEmail.html, /Jane &lt;Requester&gt;/);
		assert.match(adjRepEmail.html, /\$110\.00 AUD \(incl\. GST\)/);
		assert.match(adjRepEmail.html, /Change qty to &lt;5&gt;<br \/>Exclude freight/);
		assert.match(adjRepEmail.html, /Review &amp; Update Quote/);

		const adjCustomerEmail = buildQuoteAdjustmentCustomerEmail({
			orderNumber: 'SO-00031',
			customerDisplayName: 'Acme & <Co>',
			responderName: 'Jane <Requester>',
			adjustmentDetails: 'Change qty to 5',
			respondedAt: '2026-12-09T02:30:00.000Z',
			grandTotal: 110,
			taxAmount: 10,
			taxInclusive: false,
			senderName: 'Luke Richardson',
			senderEmail: 'luke@rapidcleanillawarra.com.au'
		});
		assert.equal(
			adjCustomerEmail.subject,
			'Adjustment Request Received: SO-00031 — Rapid Clean Illawarra'
		);
		assert.match(adjCustomerEmail.html, /Hi Jane,/);
		assert.doesNotMatch(adjCustomerEmail.html, /Hi Jane &lt;Requester&gt;,/);
		assert.match(adjCustomerEmail.html, /Submitted By<\/td>\s*<td[^>]*>Jane &lt;Requester&gt;/);
		assert.match(adjCustomerEmail.html, /\$110\.00 AUD \(incl\. GST\)/);
		assert.match(adjCustomerEmail.html, /Change qty to 5/);

		const cancelRepEmail = buildQuoteCancellationRepEmail({
			orderId: 31,
			orderNumber: 'SO-00031',
			orderType: 'Quote',
			customerDisplayName: 'Acme & <Co>',
			responderName: 'Jane <Canceller>',
			cancellationReason: 'Project <on hold>\nBudget frozen',
			respondedAt: '2026-12-09T03:00:00.000Z',
			grandTotal: 110,
			taxAmount: 10,
			taxInclusive: false,
			orderUrl: 'https://sales.example.com/admin/orders/31'
		});
		assert.equal(cancelRepEmail.subject, 'Quote Cancellation Requested: SO-00031 — Acme & <Co>');
		assert.match(cancelRepEmail.html, /Jane &lt;Canceller&gt;/);
		assert.match(cancelRepEmail.html, /\$110\.00 AUD \(incl\. GST\)/);
		assert.match(cancelRepEmail.html, /Project &lt;on hold&gt;<br \/>Budget frozen/);
		assert.match(cancelRepEmail.html, /not<\/strong> automatically changed to Cancelled/i);

		const cancelCustomerEmail = buildQuoteCancellationCustomerEmail({
			orderNumber: 'SO-00031',
			customerDisplayName: 'Acme & <Co>',
			responderName: 'Jane <Canceller>',
			cancellationReason: 'Project on hold',
			respondedAt: '2026-12-09T03:00:00.000Z',
			grandTotal: 110,
			taxAmount: 0,
			taxInclusive: false,
			senderName: 'Luke Richardson',
			senderEmail: 'luke@rapidcleanillawarra.com.au'
		});
		assert.equal(
			cancelCustomerEmail.subject,
			'Quote Cancellation Request Received: SO-00031 — Rapid Clean Illawarra'
		);
		assert.match(cancelCustomerEmail.html, /Hi Jane,/);
		assert.doesNotMatch(cancelCustomerEmail.html, /Hi Jane &lt;Canceller&gt;,/);
		assert.match(cancelCustomerEmail.html, /Submitted By<\/td>\s*<td[^>]*>Jane &lt;Canceller&gt;/);
		assert.match(cancelCustomerEmail.html, /\$110\.00 AUD</);
		assert.doesNotMatch(cancelCustomerEmail.html, /incl\. GST|excl\. GST/);
		assert.match(cancelCustomerEmail.html, /Project on hold/);
	});
});

describe('email company branding helpers and template integration', () => {
	const rasterBranding: EmailCompanyBranding = {
		companyName: 'CleanCo Australia',
		logoUrl: 'https://cdn.example.com/company-assets/logos/brand.png',
		website: 'https://cleanco.com.au'
	};

	const cidBranding: EmailCompanyBranding = {
		...rasterBranding,
		logoCid: 'company-logo@rapidclean.local'
	};

	const svgBranding: EmailCompanyBranding = {
		companyName: 'CleanCo Australia',
		logoUrl: 'https://cdn.example.com/company-assets/logos/brand.svg?v=2',
		website: 'https://cleanco.com.au',
		logoCid: 'company-logo@rapidclean.local'
	};

	it('validates logo URLs, rejects SVGs and unsafe schemes, and prefers CID when available', () => {
		assert.equal(resolveEmailCompanyName(null), DEFAULT_COMPANY_BRAND_NAME);
		assert.equal(resolveEmailCompanyName('   '), DEFAULT_COMPANY_BRAND_NAME);
		assert.equal(resolveEmailCompanyName('  CleanCo  '), 'CleanCo');

		assert.equal(
			isEmailCompatibleLogoUrl('https://cdn.example.com/logo.png'),
			'https://cdn.example.com/logo.png'
		);
		assert.equal(
			isEmailCompatibleLogoUrl('https://cdn.example.com/logo.webp?width=400'),
			'https://cdn.example.com/logo.webp?width=400'
		);
		assert.equal(isEmailCompatibleLogoUrl('https://cdn.example.com/logo.svg'), null);
		assert.equal(isEmailCompatibleLogoUrl('https://cdn.example.com/logo.SVG?v=1'), null);
		assert.equal(isEmailCompatibleLogoUrl('javascript:alert(1)'), null);
		assert.equal(isEmailCompatibleLogoUrl('data:image/png;base64,AAA'), null);
		assert.equal(isEmailCompatibleLogoUrl(null), null);

		assert.equal(sanitizeEmailWebsiteUrl('https://cleanco.com.au'), 'https://cleanco.com.au');
		assert.equal(sanitizeEmailWebsiteUrl('javascript:alert(1)'), null);

		assert.equal(
			resolveEmailLogoSrc(rasterBranding),
			'https://cdn.example.com/company-assets/logos/brand.png'
		);
		assert.equal(resolveEmailLogoSrc(cidBranding), 'cid:company-logo@rapidclean.local');
		assert.equal(resolveEmailLogoSrc(svgBranding), null);

		const mapped = toEmailCompanyBranding({
			companyName: '  CleanCo  ',
			logoUrl: 'https://cdn.example.com/logo.svg',
			website: 'javascript:alert(1)'
		});
		assert.deepEqual(mapped, {
			companyName: 'CleanCo',
			logoUrl: null,
			website: null,
			logoCid: null
		});
	});

	it('renders left-aligned white brand bars only for valid raster logos and sanitizes website links', () => {
		const rowHtml = renderEmailBrandBarTableRow(rasterBranding, { padding: '16px 28px' });
		assert.match(rowHtml, /background-color:#ffffff;padding:16px 28px;border-bottom:1px solid #e2e8f0;text-align:left;/);
		assert.match(rowHtml, /<a href="https:\/\/cleanco\.com\.au"/);
		assert.match(
			rowHtml,
			/<img src="https:\/\/cdn\.example\.com\/company-assets\/logos\/brand\.png" alt="CleanCo Australia" height="40"/
		);

		const unsafeWebsiteDiv = renderEmailBrandBarDiv({
			companyName: null,
			logoUrl: 'https://cdn.example.com/logo.jpg',
			website: 'javascript:alert(1)',
			logoCid: 'company-logo@rapidclean.local'
		});
		assert.match(unsafeWebsiteDiv, /background-color:#ffffff;padding:16px 24px;border-bottom:1px solid #e2e8f0;text-align:left;/);
		assert.match(unsafeWebsiteDiv, /src="cid:company-logo@rapidclean\.local"/);
		assert.match(unsafeWebsiteDiv, /alt="Rapid Clean Illawarra"/);
		assert.doesNotMatch(unsafeWebsiteDiv, /<a\b/);

		assert.equal(renderEmailBrandBarTableRow(null), '');
		assert.equal(renderEmailBrandBarTableRow(svgBranding), '');
		assert.equal(renderEmailBrandBarDiv(null), '');
		assert.equal(renderEmailBrandBarDiv(svgBranding), '');
	});

	it('includes white top brand bar and dynamic company name across customer quote email preview and send modes', () => {
		const baseCtx: CustomerQuoteEmailContext = {
			orderId: 55,
			orderNumber: 'SO-00055',
			orderType: 'Quote',
			status: 'Quote Ready',
			createdAt: '2026-12-01T00:00:00.000Z',
			customerDisplayName: 'Harbour Hotel',
			taxInclusive: true,
			taxRate: 10,
			productSubtotal: 100,
			discountSubtotal: 0,
			shippingCost: 0,
			surchargeAmount: 0,
			taxAmount: 9.09,
			grandTotal: 100,
			lines: [
				{
					sku: 'SKU-1',
					title: 'Floor Cleaner',
					qty: 1,
					unitPrice: 100,
					discountPercent: 0,
					lineTotal: 100
				}
			],
			includeBackorders: false,
			backorders: []
		};

		const previewEmail = buildCustomerQuoteEmail({
			...baseCtx,
			companyBranding: rasterBranding
		});
		assert.equal(previewEmail.subject, 'Quote SO-00055 — CleanCo Australia');
		assert.match(previewEmail.html, /background-color:#ffffff;padding:16px 28px;border-bottom:1px solid #e2e8f0;text-align:left;/);
		assert.match(previewEmail.html, /src="https:\/\/cdn\.example\.com\/company-assets\/logos\/brand\.png"/);
		assert.match(previewEmail.html, /<a href="https:\/\/cleanco\.com\.au"/);
		assert.match(previewEmail.html, /from CleanCo Australia\./);
		assert.match(previewEmail.html, /CleanCo Australia Sales Team/);
		assert.match(previewEmail.text, /from CleanCo Australia\./);
		// White brand bar appears before the emerald banner
		const brandBarIdx = previewEmail.html.indexOf('https://cdn.example.com/company-assets/logos/brand.png');
		const bannerIdx = previewEmail.html.indexOf('background-color:#047857;padding:20px 28px;');
		assert.ok(brandBarIdx > 0 && brandBarIdx < bannerIdx);

		const sentEmail = buildCustomerQuoteEmail({
			...baseCtx,
			companyBranding: cidBranding
		});
		assert.match(sentEmail.html, /src="cid:company-logo@rapidclean\.local"/);

		const svgLogoEmail = buildCustomerQuoteEmail({
			...baseCtx,
			companyBranding: svgBranding
		});
		assert.doesNotMatch(svgLogoEmail.html, /brand\.svg/);
		assert.doesNotMatch(svgLogoEmail.html, /cid:company-logo@rapidclean\.local/);
		assert.doesNotMatch(svgLogoEmail.html, /<img\b/);
	});

	it('includes white top brand bar on For Review, Quote Ready, and all 6 Quote Response email templates', () => {
		const forReview = buildOrderForReviewEmail({
			orderId: 60,
			orderNumber: 'SO-00060',
			orderType: 'Quote',
			trigger: 'created',
			customerDisplayName: 'Harbour Hotel',
			submitterName: 'Alex Rep',
			submitterEmail: 'alex@cleanco.com.au',
			lines: [],
			grandTotal: 100,
			taxInclusive: true,
			orderUrl: 'https://sales.example.com/admin/orders/60',
			companyBranding: cidBranding
		});
		assert.match(forReview.html, /src="cid:company-logo@rapidclean\.local"/);
		assert.ok(
			forReview.html.indexOf('cid:company-logo@rapidclean.local') <
				forReview.html.indexOf('background-color:#b45309;padding:20px 24px;')
		);
		const forReviewNoLogo = buildOrderForReviewEmail({
			orderId: 60,
			orderNumber: 'SO-00060',
			orderType: 'Quote',
			trigger: 'created',
			customerDisplayName: 'Harbour Hotel',
			submitterName: 'Alex Rep',
			submitterEmail: 'alex@cleanco.com.au',
			lines: [],
			grandTotal: 100,
			taxInclusive: true,
			orderUrl: 'https://sales.example.com/admin/orders/60',
			companyBranding: svgBranding
		});
		assert.doesNotMatch(forReviewNoLogo.html, /<img\b/);

		const quoteReady = buildQuoteReadyEmail({
			orderId: 60,
			orderNumber: 'SO-00060',
			orderType: 'Quote',
			customerDisplayName: 'Harbour Hotel',
			recipientName: 'Alex Rep',
			recipientEmail: 'alex@cleanco.com.au',
			reviewerName: 'Admin',
			reviewerEmail: 'admin@cleanco.com.au',
			lineCount: 1,
			grandTotal: 100,
			taxInclusive: true,
			orderUrl: 'https://sales.example.com/admin/orders/60',
			companyBranding: cidBranding
		});
		assert.match(quoteReady.html, /src="cid:company-logo@rapidclean\.local"/);
		assert.ok(
			quoteReady.html.indexOf('cid:company-logo@rapidclean.local') <
				quoteReady.html.indexOf('background-color:#15803d;padding:20px 24px;')
		);

		const approvedRep = buildQuoteApprovedRepEmail({
			orderId: 60,
			orderNumber: 'SO-00060',
			orderType: 'Quote',
			customerDisplayName: 'Harbour Hotel',
			approverName: 'Sam Buyer',
			approvedAt: '2026-12-09T02:00:00.000Z',
			grandTotal: 100,
			taxInclusive: true,
			orderUrl: 'https://sales.example.com/admin/orders/60',
			companyBranding: cidBranding
		});
		assert.match(approvedRep.html, /src="cid:company-logo@rapidclean\.local"/);

		const approvedCustomer = buildQuoteApprovedCustomerEmail({
			orderNumber: 'SO-00060',
			customerDisplayName: 'Harbour Hotel',
			approverName: 'Sam Buyer',
			approvedAt: '2026-12-09T02:00:00.000Z',
			grandTotal: 100,
			taxInclusive: true,
			companyBranding: cidBranding
		});
		assert.equal(approvedCustomer.subject, 'Quote Approved: SO-00060 — CleanCo Australia');
		assert.match(approvedCustomer.html, /src="cid:company-logo@rapidclean\.local"/);
		assert.match(approvedCustomer.html, /CleanCo Australia Sales Team/);
		assert.match(approvedCustomer.text, /CleanCo Australia/);

		const adjRep = buildQuoteAdjustmentRepEmail({
			orderId: 60,
			orderNumber: 'SO-00060',
			orderType: 'Quote',
			customerDisplayName: 'Harbour Hotel',
			responderName: 'Sam Buyer',
			adjustmentDetails: 'Adjust qty',
			respondedAt: '2026-12-09T02:00:00.000Z',
			grandTotal: 100,
			taxInclusive: true,
			orderUrl: 'https://sales.example.com/admin/orders/60',
			companyBranding: cidBranding
		});
		assert.match(adjRep.html, /src="cid:company-logo@rapidclean\.local"/);

		const adjCustomer = buildQuoteAdjustmentCustomerEmail({
			orderNumber: 'SO-00060',
			customerDisplayName: 'Harbour Hotel',
			responderName: 'Sam Buyer',
			adjustmentDetails: 'Adjust qty',
			respondedAt: '2026-12-09T02:00:00.000Z',
			grandTotal: 100,
			taxInclusive: true,
			companyBranding: cidBranding
		});
		assert.equal(adjCustomer.subject, 'Adjustment Request Received: SO-00060 — CleanCo Australia');
		assert.match(adjCustomer.html, /src="cid:company-logo@rapidclean\.local"/);
		assert.match(adjCustomer.html, /CleanCo Australia Sales/);

		const cancelRep = buildQuoteCancellationRepEmail({
			orderId: 60,
			orderNumber: 'SO-00060',
			orderType: 'Quote',
			customerDisplayName: 'Harbour Hotel',
			responderName: 'Sam Buyer',
			cancellationReason: 'No longer needed',
			respondedAt: '2026-12-09T02:00:00.000Z',
			grandTotal: 100,
			taxInclusive: true,
			orderUrl: 'https://sales.example.com/admin/orders/60',
			companyBranding: cidBranding
		});
		assert.match(cancelRep.html, /src="cid:company-logo@rapidclean\.local"/);

		const cancelCustomer = buildQuoteCancellationCustomerEmail({
			orderNumber: 'SO-00060',
			customerDisplayName: 'Harbour Hotel',
			responderName: 'Sam Buyer',
			cancellationReason: 'No longer needed',
			respondedAt: '2026-12-09T02:00:00.000Z',
			grandTotal: 100,
			taxInclusive: true,
			companyBranding: cidBranding
		});
		assert.equal(
			cancelCustomer.subject,
			'Quote Cancellation Request Received: SO-00060 — CleanCo Australia'
		);
		assert.match(cancelCustomer.html, /src="cid:company-logo@rapidclean\.local"/);
	});

	it('keeps computeQuoteSnapshotHash invariant when companyBranding or greeting fields change', async () => {
		const snapshotSource: QuoteSnapshotSource = {
			orderType: 'Quote',
			taxInclusive: true,
			taxRate: 10,
			shippingOption: 'North',
			shippingCost: 15,
			productSubtotal: 100,
			discountSubtotal: 0,
			surchargeAmount: 0,
			taxAmount: 10.45,
			grandTotal: 115,
			lines: [
				{
					sku: 'SKU-1',
					title: 'Item 1',
					qty: 1,
					unitPrice: 100,
					discountPercent: 0,
					lineTotal: 100
				}
			],
			backorders: []
		};

		const hashA = await computeQuoteSnapshotHash(snapshotSource, false);
		const hashB = await computeQuoteSnapshotHash(
			{
				...snapshotSource,
				// @ts-expect-error extra property should not affect hash
				companyBranding: cidBranding,
				billingFirstName: 'Jane',
				shippingFirstName: 'Sam'
			},
			false
		);
		assert.equal(hashA, hashB);
	});
});

describe('resolveNewOrderSubmission', () => {
	it('defaults to For Review with review notification when neither skip option is selected', () => {
		assert.deepEqual(
			resolveNewOrderSubmission({ skipReview: false, skipCustomerConfirmation: false }),
			{
				status: 'For Review',
				skipReview: false,
				skipCustomerConfirmation: false,
				shouldNotifyForReview: true,
				requiresResolvedRequestedLines: false
			}
		);
	});

	it('creates as Quote Ready without review email when only skipReview is checked', () => {
		assert.deepEqual(
			resolveNewOrderSubmission({ skipReview: true, skipCustomerConfirmation: false }),
			{
				status: 'Quote Ready',
				skipReview: true,
				skipCustomerConfirmation: false,
				shouldNotifyForReview: false,
				requiresResolvedRequestedLines: true
			}
		);
	});

	it('creates as Quote Approved without review email when both skip options are checked', () => {
		assert.deepEqual(
			resolveNewOrderSubmission({ skipReview: true, skipCustomerConfirmation: true }),
			{
				status: 'Quote Approved',
				skipReview: true,
				skipCustomerConfirmation: true,
				shouldNotifyForReview: false,
				requiresResolvedRequestedLines: true
			}
		);
	});

	it('enforces cascading skipReview when only skipCustomerConfirmation is passed', () => {
		assert.deepEqual(
			resolveNewOrderSubmission({ skipReview: false, skipCustomerConfirmation: true }),
			{
				status: 'Quote Approved',
				skipReview: true,
				skipCustomerConfirmation: true,
				shouldNotifyForReview: false,
				requiresResolvedRequestedLines: true
			}
		);
	});
});
