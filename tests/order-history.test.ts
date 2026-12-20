import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	computeOrderEditDiff,
	convertOrderEmailToHistoryEntry,
	countOrderHistoryByCategory,
	deriveOrderMilestones,
	filterOrderHistoryEntries,
	mergeOrderHistoryWithEmails,
	type OrderEditSnapshot,
	type OrderHistoryEntry
} from '../src/lib/orders/order-history.ts';
import type { OrderEmailMessage } from '../src/lib/orders/order-emails.ts';

function makeBaseSnapshot(overrides: Partial<OrderEditSnapshot> = {}): OrderEditSnapshot {
	return {
		order_type: 'Sales Order',
		sales_channel: 'Control Panel',
		doc_template: 'Default',
		purchase_order_number: 'PO-100',
		date_required: '2026-12-20',
		tax_reference: null,
		billing_first_name: 'Jane',
		billing_last_name: 'Doe',
		billing_company: 'Acme Pty Ltd',
		billing_email: 'jane@acme.example',
		billing_phone: '0400 000 000',
		billing_street_address: '10 Main St',
		billing_street_address_2: null,
		billing_suburb_city: 'Wollongong',
		billing_state: 'NSW',
		billing_postal_code: '2500',
		billing_country: 'Australia',
		shipping_first_name: 'Jane',
		shipping_last_name: 'Doe',
		shipping_company: 'Acme Pty Ltd',
		shipping_phone: '0400 000 000',
		shipping_street_address: '10 Main St',
		shipping_street_address_2: null,
		shipping_suburb_city: 'Wollongong',
		shipping_state: 'NSW',
		shipping_postal_code: '2500',
		shipping_country: 'Australia',
		customer_instructions: 'Leave at reception',
		internal_notes: 'VIP account',
		shipping_option: 'North',
		shipping_cost: 15,
		tax_inclusive: false,
		tax_rate: 10,
		surcharge_percent: 0,
		grand_total: 126.5,
		lines: [
			{
				id: 1,
				sku: 'SKU-001',
				name: 'Surface Cleaner 5L',
				status: 'New',
				qty: 2,
				unit_price: 50,
				buy_price: 25,
				discount_type: 'percent',
				discount_percent: 0,
				discount_amount: 0,
				coupon_discount: 0,
				tax_free: false,
				line_note: null,
				ignore_backorder: false
			}
		],
		...overrides
	};
}

function makeHistoryEntry(
	overrides: Partial<OrderHistoryEntry> & Pick<OrderHistoryEntry, 'id' | 'eventType' | 'category'>
): OrderHistoryEntry {
	return {
		orderId: 42,
		severity: 'info',
		title: 'Event',
		description: null,
		actorType: 'user',
		actorUserId: 'user-1',
		actorName: 'Alex Rep',
		actorEmail: 'alex@example.com',
		actorRole: 'sales',
		metadata: {},
		occurredAt: '2026-12-09T01:00:00.000Z',
		createdAt: '2026-12-09T01:00:00.000Z',
		...overrides
	};
}

describe('computeOrderEditDiff', () => {
	it('returns hasChanges=false for identical snapshots (skips no-op saves)', () => {
		const before = makeBaseSnapshot();
		const after = makeBaseSnapshot({
			billing_company: '  Acme Pty Ltd ',
			lines: before.lines.map((l) => ({ ...l }))
		});

		const diff = computeOrderEditDiff(before, after);
		assert.equal(diff.hasChanges, false);
		assert.equal(diff.fieldChanges.length, 0);
		assert.equal(diff.lineChanges.length, 0);
		assert.equal(diff.summary, '');
	});

	it('captures scalar field changes, grouped address changes, and grand total delta', () => {
		const before = makeBaseSnapshot();
		const after = makeBaseSnapshot({
			purchase_order_number: 'PO-202',
			shipping_option: 'South',
			shipping_cost: 25,
			tax_inclusive: true,
			shipping_street_address: '99 Harbour Rd',
			grand_total: 136.5
		});

		const diff = computeOrderEditDiff(before, after);
		assert.equal(diff.hasChanges, true);
		assert.deepEqual(
			diff.fieldChanges.map((c) => c.field),
			[
				'purchase_order_number',
				'shipping_address',
				'shipping_option',
				'shipping_cost',
				'tax_inclusive'
			]
		);
		assert.equal(diff.fieldChanges[0]?.before, 'PO-100');
		assert.equal(diff.fieldChanges[0]?.after, 'PO-202');
		assert.equal(diff.fieldChanges[3]?.before, '$15.00');
		assert.equal(diff.fieldChanges[3]?.after, '$25.00');
		assert.match(diff.summary, /PO #/);
		assert.match(diff.summary, /Total \$126\.50 → \$136\.50/);
	});

	it('detects added, removed, and updated line items', () => {
		const before = makeBaseSnapshot({
			lines: [
				{
					id: 1,
					sku: 'SKU-001',
					name: 'Surface Cleaner 5L',
					status: 'New',
					qty: 2,
					unit_price: 50,
					buy_price: 25,
					discount_type: 'percent',
					discount_percent: 0,
					discount_amount: 0,
					coupon_discount: 0,
					tax_free: false,
					line_note: null,
					ignore_backorder: false
				},
				{
					id: 2,
					sku: 'SKU-OLD',
					name: 'Old Broom',
					status: 'New',
					qty: 1,
					unit_price: 20,
					buy_price: 10,
					discount_type: 'percent',
					discount_percent: 0,
					discount_amount: 0,
					coupon_discount: 0,
					tax_free: false,
					line_note: null,
					ignore_backorder: false
				}
			]
		});

		const after = makeBaseSnapshot({
			grand_total: 220,
			lines: [
				{
					id: 1,
					sku: 'SKU-001',
					name: 'Surface Cleaner 5L',
					status: 'New',
					qty: 4,
					unit_price: 45,
					buy_price: 25,
					discount_type: 'amount',
					discount_percent: 0,
					discount_amount: 10,
					coupon_discount: 0,
					tax_free: true,
					line_note: 'Discount applied',
					ignore_backorder: true
				},
				{
					id: null,
					sku: 'SKU-NEW',
					name: 'Microfibre Mop',
					status: 'New',
					qty: 3,
					unit_price: 30,
					buy_price: 15,
					discount_type: 'percent',
					discount_percent: 0,
					discount_amount: 0,
					coupon_discount: 0,
					tax_free: false,
					line_note: null,
					ignore_backorder: false
				}
			]
		});

		const diff = computeOrderEditDiff(before, after);
		assert.equal(diff.hasChanges, true);
		assert.equal(diff.lineChanges.length, 3);

		const updated = diff.lineChanges.find((l) => l.action === 'updated');
		const removed = diff.lineChanges.find((l) => l.action === 'removed');
		const added = diff.lineChanges.find((l) => l.action === 'added');

		assert.ok(updated);
		assert.equal(updated.sku, 'SKU-001');
		assert.ok(updated.changes.some((c) => c.includes('Qty: 2 → 4')));
		assert.ok(updated.changes.some((c) => c.includes('Unit Price: $50.00 → $45.00')));
		assert.ok(updated.changes.some((c) => c.includes('Tax Free: No → Yes')));
		assert.ok(updated.changes.some((c) => c.includes('Ignore Backorder: No → Yes')));

		assert.ok(removed);
		assert.equal(removed.sku, 'SKU-OLD');

		assert.ok(added);
		assert.equal(added.sku, 'SKU-NEW');

		assert.match(diff.summary, /Added 1 item/);
		assert.match(diff.summary, /Removed 1 item/);
		assert.match(diff.summary, /Updated 1 item/);
	});
});

describe('deriveOrderMilestones', () => {
	it('shows pending review and downstream steps on a newly created For Review order', () => {
		const history: OrderHistoryEntry[] = [
			makeHistoryEntry({
				id: 1,
				eventType: 'order_created',
				category: 'status',
				severity: 'success',
				title: 'Sales Order created',
				actorName: 'Sam Sales',
				occurredAt: '2026-12-09T01:00:00.000Z'
			})
		];

		const milestones = deriveOrderMilestones({
			status: 'For Review',
			createdAt: '2026-12-09T01:00:00.000Z',
			history
		});

		assert.equal(milestones[0]?.state, 'completed');
		assert.equal(milestones[0]?.actorText, 'Sam Sales');
		assert.equal(milestones[1]?.state, 'pending');
		assert.equal(milestones[1]?.statusText, 'For Review');
		assert.equal(milestones[2]?.state, 'pending');
		assert.equal(milestones[3]?.state, 'pending');
		assert.equal(milestones[4]?.state, 'pending');
	});

	it('shows active Review milestone while Under Review', () => {
		const history: OrderHistoryEntry[] = [
			makeHistoryEntry({
				id: 2,
				eventType: 'review_started',
				category: 'status',
				title: 'Superadmin started review',
				actorName: 'Pat Admin',
				actorRole: 'superadmin',
				occurredAt: '2026-12-09T02:00:00.000Z'
			}),
			makeHistoryEntry({
				id: 1,
				eventType: 'order_created',
				category: 'status',
				actorName: 'Sam Sales',
				occurredAt: '2026-12-09T01:00:00.000Z'
			})
		];

		const milestones = deriveOrderMilestones({
			status: 'Under Review',
			createdAt: '2026-12-09T01:00:00.000Z',
			history
		});

		assert.equal(milestones[1]?.state, 'active');
		assert.equal(milestones[1]?.statusText, 'Under Review');
		assert.equal(milestones[1]?.actorText, 'Pat Admin');
		assert.equal(milestones[1]?.timestamp, '2026-12-09T02:00:00.000Z');
	});

	it('marks all 5 milestones completed for an approved, quoted, customer-approved, Maropost-synced order', () => {
		const history: OrderHistoryEntry[] = [
			makeHistoryEntry({
				id: 5,
				eventType: 'quote_approved',
				category: 'quote',
				severity: 'success',
				actorType: 'customer',
				actorName: 'Jane Doe',
				actorRole: 'customer',
				occurredAt: '2026-12-09T05:00:00.000Z',
				metadata: { purchaseOrderNumber: 'PO-999' }
			}),
			makeHistoryEntry({
				id: 4,
				eventType: 'quote_sent',
				category: 'quote',
				severity: 'success',
				actorName: 'Sam Sales',
				occurredAt: '2026-12-09T04:00:00.000Z',
				metadata: { toRecipients: ['jane@acme.example'] }
			}),
			makeHistoryEntry({
				id: 3,
				eventType: 'maropost_order_created',
				category: 'maropost',
				severity: 'success',
				actorName: 'Pat Admin',
				occurredAt: '2026-12-09T03:05:00.000Z',
				metadata: { maropostOrderId: 'MP-5001' }
			}),
			makeHistoryEntry({
				id: 2,
				eventType: 'review_approved',
				category: 'status',
				severity: 'success',
				actorName: 'Pat Admin',
				occurredAt: '2026-12-09T03:00:00.000Z',
				metadata: { nextStatus: 'Quote' }
			}),
			makeHistoryEntry({
				id: 1,
				eventType: 'order_created',
				category: 'status',
				actorName: 'Sam Sales',
				occurredAt: '2026-12-09T01:00:00.000Z'
			})
		];

		const milestones = deriveOrderMilestones({
			status: 'Approved',
			createdAt: '2026-12-09T01:00:00.000Z',
			maropostOrderId: 'MP-5001',
			maropostSyncedAt: '2026-12-09T03:05:00.000Z',
			history
		});

		assert.deepEqual(
			milestones.map((m) => m.state),
			['completed', 'completed', 'completed', 'completed', 'completed']
		);
		assert.equal(milestones[3]?.detail, 'PO: PO-999');
		assert.equal(milestones[4]?.statusText, 'MP-5001');
	});

	it('shows Review as Skipped when created directly as Quote Ready', () => {
		const createdAt = '2026-12-09T01:00:00.000Z';
		const milestones = deriveOrderMilestones({
			status: 'Quote Ready',
			createdAt,
			history: [
				makeHistoryEntry({
					id: 1,
					eventType: 'order_created',
					category: 'status',
					severity: 'success',
					title: 'Sales Order created',
					actorName: 'Sam Sales',
					occurredAt: createdAt,
					metadata: {
						status: 'Quote Ready',
						skippedReview: true,
						skippedCustomerConfirmation: false
					}
				})
			]
		});

		assert.equal(milestones[1]?.state, 'completed');
		assert.equal(milestones[1]?.statusText, 'Skipped');
		assert.equal(milestones[1]?.timestamp, createdAt);
		assert.equal(milestones[1]?.actorText, 'Sam Sales');
		assert.equal(milestones[1]?.detail, 'Skipped on creation');
		assert.equal(milestones[2]?.state, 'pending');
		assert.equal(milestones[2]?.statusText, 'Not sent');
		assert.equal(milestones[3]?.state, 'pending');
	});

	it('shows Review, Quote Sent, and Quote Approval as Skipped when created directly as Quote Approved', () => {
		const createdAt = '2026-12-09T01:30:00.000Z';
		const milestones = deriveOrderMilestones({
			status: 'Quote Approved',
			createdAt,
			history: [
				makeHistoryEntry({
					id: 1,
					eventType: 'order_created',
					category: 'status',
					severity: 'success',
					title: 'Sales Order created',
					actorName: 'Sam Sales',
					occurredAt: createdAt,
					metadata: {
						status: 'Quote Approved',
						skippedReview: true,
						skippedCustomerConfirmation: true
					}
				})
			]
		});

		assert.equal(milestones[1]?.state, 'completed');
		assert.equal(milestones[1]?.statusText, 'Skipped');
		assert.equal(milestones[1]?.timestamp, createdAt);
		assert.equal(milestones[1]?.actorText, 'Sam Sales');
		assert.equal(milestones[1]?.detail, 'Skipped on creation');

		assert.equal(milestones[2]?.state, 'completed');
		assert.equal(milestones[2]?.statusText, 'Skipped');
		assert.equal(milestones[2]?.timestamp, createdAt);
		assert.equal(milestones[2]?.actorText, 'Sam Sales');
		assert.equal(milestones[2]?.detail, 'Confirmation skipped');

		assert.equal(milestones[3]?.label, 'Quote Approval');
		assert.equal(milestones[3]?.state, 'completed');
		assert.equal(milestones[3]?.statusText, 'Skipped');
		assert.equal(milestones[3]?.timestamp, createdAt);
		assert.equal(milestones[3]?.actorText, 'Sam Sales');
		assert.equal(milestones[3]?.detail, 'Skipped on creation');
	});

	it('highlights warning and error states for adjustments, cancellations, backorders, and sync errors', () => {
		const milestones = deriveOrderMilestones({
			status: 'Backorder',
			createdAt: '2026-12-09T01:00:00.000Z',
			maropostSyncError: 'Stock unavailable',
			history: [
				makeHistoryEntry({
					id: 2,
					eventType: 'quote_adjustment_requested',
					category: 'quote',
					severity: 'warning',
					actorType: 'customer',
					actorName: 'Jane Doe',
					occurredAt: '2026-12-09T04:00:00.000Z'
				}),
				makeHistoryEntry({
					id: 1,
					eventType: 'maropost_held_backorder',
					category: 'maropost',
					severity: 'warning',
					occurredAt: '2026-12-09T03:00:00.000Z'
				})
			]
		});

		assert.equal(milestones[3]?.state, 'warning');
		assert.equal(milestones[3]?.statusText, 'Adjust Req.');
		assert.equal(milestones[4]?.state, 'warning');
		assert.equal(milestones[4]?.statusText, 'Backorder');
	});
});

describe('filterOrderHistoryEntries and countOrderHistoryByCategory', () => {
	it('counts and filters entries by category', () => {
		const entries: OrderHistoryEntry[] = [
			makeHistoryEntry({ id: 4, eventType: 'note_added', category: 'note' }),
			makeHistoryEntry({ id: 3, eventType: 'quote_sent', category: 'quote' }),
			makeHistoryEntry({ id: 2, eventType: 'order_updated', category: 'edit' }),
			makeHistoryEntry({ id: 1, eventType: 'order_created', category: 'status' })
		];

		const counts = countOrderHistoryByCategory(entries);
		assert.deepEqual(counts, {
			all: 4,
			status: 1,
			email: 0,
			quote: 1,
			maropost: 0,
			edit: 1,
			note: 1
		});

		assert.equal(filterOrderHistoryEntries(entries, 'all').length, 4);
		assert.deepEqual(
			filterOrderHistoryEntries(entries, 'note').map((e) => e.id),
			[4]
		);
	});
});

function makeOrderEmail(overrides: Partial<OrderEmailMessage> = {}): OrderEmailMessage {
	return {
		id: 101,
		orderId: 42,
		internetMessageId: '<msg-101@example.com>',
		graphMessageId: 'graph-101',
		graphConversationId: 'conv-101',
		conversationRootId: 'root-101',
		sourceMailbox: 'orders@rapidcleanillawarra.com.au',
		subject: 'Re: Quote SO-00011',
		fromName: 'Joeven Customer',
		fromEmail: 'joeven@customer.example',
		toRecipients: [{ address: 'orders@rapidcleanillawarra.com.au', name: 'Orders' }],
		ccRecipients: [],
		bodyPreview: 'Please add 2 more boxes.',
		bodyText: 'Please add 2 more boxes.\n\nOn Tue, 09 Dec 2026 wrote:\n> Quoted previous message',
		hasAttachments: true,
		webLink: 'https://outlook.office.com/mail/id/101',
		mailboxWebLinks: {
			'orders@rapidcleanillawarra.com.au': 'https://outlook.office.com/mail/orders/101'
		},
		sentAt: '2026-12-09T03:20:00.000Z',
		syncedAt: '2026-12-09T03:21:00.000Z',
		...overrides
	};
}

describe('convertOrderEmailToHistoryEntry and mergeOrderHistoryWithEmails', () => {
	it('converts inbound customer email with stripped quote body, negative ID, and Outlook link', () => {
		const entry = convertOrderEmailToHistoryEntry(
			makeOrderEmail(),
			'orders@rapidcleanillawarra.com.au'
		);

		assert.equal(entry.id, -101);
		assert.equal(entry.eventType, 'email_conversation');
		assert.equal(entry.category, 'email');
		assert.equal(entry.actorType, 'customer');
		assert.equal(entry.actorRole, 'customer');
		assert.equal(entry.title, 'Email received: Re: Quote SO-00011');
		assert.equal(entry.description, 'Please add 2 more boxes.');
		assert.equal(entry.metadata.emailDirection, 'inbound');
		assert.equal(entry.metadata.emailBodyText, 'Please add 2 more boxes.');
		assert.equal(entry.metadata.hasAttachments, true);
		assert.equal(
			entry.metadata.outlookWebLink,
			'https://outlook.office.com/mail/orders/101'
		);
	});

	it('detects outbound emails sent from internal domain and merges newest-first', () => {
		const outbound = makeOrderEmail({
			id: 102,
			fromName: 'Marketing Team',
			fromEmail: 'marketing@rapidcleanillawarra.com.au',
			toRecipients: [{ address: 'joeven@customer.example', name: 'Joeven' }],
			subject: 'Quote SO-00011 — Rapid Clean Illawarra',
			bodyText: 'Hi Joeven, please find your quote attached.',
			hasAttachments: false,
			sentAt: '2026-12-09T03:17:00.000Z'
		});
		const inbound = makeOrderEmail({
			id: 103,
			sentAt: '2026-12-09T03:30:00.000Z'
		});
		const logs: OrderHistoryEntry[] = [
			makeHistoryEntry({
				id: 2,
				eventType: 'quote_adjustment_requested',
				category: 'quote',
				occurredAt: '2026-12-09T03:24:00.000Z'
			}),
			makeHistoryEntry({
				id: 1,
				eventType: 'order_created',
				category: 'status',
				occurredAt: '2026-12-09T01:48:00.000Z'
			})
		];

		const merged = mergeOrderHistoryWithEmails(logs, [outbound, inbound]);
		assert.deepEqual(
			merged.map((item) => item.id),
			[-103, 2, -102, 1]
		);
		assert.equal(merged[2]?.metadata.emailDirection, 'outbound');
		assert.equal(merged[2]?.title, 'Email sent: Quote SO-00011 — Rapid Clean Illawarra');
		assert.equal(countOrderHistoryByCategory(merged).email, 2);
	});

	it('classifies cross-domain internal emails (e.g. tech@cleantrade.com.au) as outbound when tenantDomains includes their domain', () => {
		const crossDomainMessage = makeOrderEmail({
			id: 104,
			sourceMailbox: 'orders@rapidcleanillawarra.com.au',
			fromName: 'Benito Abraham',
			fromEmail: 'tech@cleantrade.com.au',
			subject: 'Re: SO-00012'
		});

		const entry = convertOrderEmailToHistoryEntry(
			crossDomainMessage,
			'tech@cleantrade.com.au',
			['rapidcleanillawarra.com.au', 'cleantrade.com.au']
		);
		assert.equal(entry.metadata.emailDirection, 'outbound');
		assert.equal(entry.title, 'Email sent: Re: SO-00012');
		assert.equal(entry.actorType, 'user');
	});
});
