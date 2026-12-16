import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	buildNotificationOrderHref,
	computeOrderRowUnreadSummary,
	extractOrderReferenceTokens,
	formatNotificationCount,
	getNotificationTone,
	shouldNotifyForSyncedEmail
} from '../src/lib/orders/notifications.ts';

describe('formatNotificationCount', () => {
	it('formats zero, positive, and 99+ overflow counts', () => {
		assert.equal(formatNotificationCount(0), '');
		assert.equal(formatNotificationCount(-3), '');
		assert.equal(formatNotificationCount(1), '1');
		assert.equal(formatNotificationCount(42), '42');
		assert.equal(formatNotificationCount(99), '99');
		assert.equal(formatNotificationCount(100), '99+');
		assert.equal(formatNotificationCount(250), '99+');
	});
});

describe('extractOrderReferenceTokens', () => {
	it('extracts QO, SO, and BO order numbers from subjects and bodies without duplicates', () => {
		const tokens = extractOrderReferenceTokens(
			'Re: Quote QO-000123 — Acme Pty Ltd (also see SO-00045 and qo-000123, BO-12-1)'
		);
		assert.deepEqual(tokens, ['QO-000123', 'SO-00045', 'BO-12-1']);
	});

	it('returns empty array when no order tokens are present', () => {
		assert.deepEqual(extractOrderReferenceTokens('General inquiry about floor cleaner'), []);
		assert.deepEqual(extractOrderReferenceTokens(null), []);
	});
});

describe('shouldNotifyForSyncedEmail', () => {
	it('notifies for external customer emails', () => {
		const res = shouldNotifyForSyncedEmail({
			fromEmail: 'jane@customer.com.au',
			subject: 'Re: Quote QO-000123',
			sentAt: '2026-12-16T08:00:00.000Z',
			sourceMailbox: 'orders@rapidcleanillawarra.com.au',
			tenantDomains: ['rapidcleanillawarra.com.au'],
			recencyCutoffIso: '2026-12-16T07:00:00.000Z'
		});
		assert.deepEqual(res, { notify: true, isInternalReply: false });
	});

	it('skips shared mailbox echoes and app notification subjects', () => {
		assert.deepEqual(
			shouldNotifyForSyncedEmail({
				fromEmail: 'orders@rapidcleanillawarra.com.au',
				subject: 'Quote QO-000123',
				sentAt: '2026-12-16T08:00:00.000Z',
				tenantDomains: ['rapidcleanillawarra.com.au']
			}),
			{ notify: false, isInternalReply: false }
		);

		assert.deepEqual(
			shouldNotifyForSyncedEmail({
				fromEmail: 'alex@rapidcleanillawarra.com.au',
				subject: 'For Review: QO-000123 — Acme',
				sentAt: '2026-12-16T08:00:00.000Z',
				tenantDomains: ['rapidcleanillawarra.com.au']
			}),
			{ notify: false, isInternalReply: false }
		);

		assert.deepEqual(
			shouldNotifyForSyncedEmail({
				fromEmail: 'alex@rapidcleanillawarra.com.au',
				subject: 'Quote QO-000123 — RapidClean',
				sentAt: '2026-12-16T08:00:00.000Z',
				tenantDomains: ['rapidcleanillawarra.com.au']
			}),
			{ notify: false, isInternalReply: false }
		);
	});

	it('notifies for human Outlook replies from internal staff unless matching known app subject', () => {
		assert.deepEqual(
			shouldNotifyForSyncedEmail({
				fromEmail: 'alex@rapidcleanillawarra.com.au',
				subject: 'Re: Quote QO-000123 — RapidClean',
				sentAt: '2026-12-16T08:00:00.000Z',
				tenantDomains: ['rapidcleanillawarra.com.au']
			}),
			{ notify: true, isInternalReply: true }
		);

		assert.deepEqual(
			shouldNotifyForSyncedEmail({
				fromEmail: 'alex@rapidcleanillawarra.com.au',
				subject: 'Re: Quote QO-000123',
				sentAt: '2026-12-16T08:00:00.000Z',
				tenantDomains: ['rapidcleanillawarra.com.au'],
				knownAppSentSubjects: ['Re: Quote QO-000123']
			}),
			{ notify: false, isInternalReply: false }
		);
	});

	it('skips historical emails older than the recency cutoff', () => {
		assert.deepEqual(
			shouldNotifyForSyncedEmail({
				fromEmail: 'jane@customer.com.au',
				subject: 'Old reply',
				sentAt: '2026-12-15T06:00:00.000Z',
				recencyCutoffIso: '2026-12-16T07:00:00.000Z'
			}),
			{ notify: false, isInternalReply: false }
		);
	});
});

describe('buildNotificationOrderHref', () => {
	it('deep-links email and note notifications to the history drawer', () => {
		assert.equal(
			buildNotificationOrderHref({ orderId: 42, category: 'email', eventType: 'email_conversation' }),
			'/admin/orders/42?history=1&historyTab=email'
		);
		assert.equal(
			buildNotificationOrderHref({ orderId: 42, category: 'note', eventType: 'note_added' }),
			'/admin/orders/42?history=1'
		);
		assert.equal(
			buildNotificationOrderHref({ orderId: 42, category: 'status', eventType: 'status_changed' }),
			'/admin/orders/42'
		);
	});
});

describe('computeOrderRowUnreadSummary', () => {
	it('computes own, backorder, and total unread counts cleanly', () => {
		const summary = computeOrderRowUnreadSummary(
			{
				id: 10,
				backorders: [{ id: 11 }, { id: 12 }]
			},
			{ 10: 2, 11: 1, 12: 3, 99: 5 }
		);
		assert.deepEqual(summary, { ownCount: 2, backorderCount: 4, totalCount: 6 });
	});

	it('ignores invalid or zero counts', () => {
		const summary = computeOrderRowUnreadSummary({ id: 10 }, { 10: 0 });
		assert.deepEqual(summary, { ownCount: 0, backorderCount: 0, totalCount: 0 });
	});
});

describe('getNotificationTone', () => {
	it('returns appropriate labels and classes', () => {
		assert.equal(getNotificationTone('email', 'info').label, 'Email');
		assert.equal(getNotificationTone('quote', 'warning').dotClass, 'bg-amber-500');
		assert.equal(getNotificationTone('maropost', 'error').dotClass, 'bg-red-500');
	});
});
