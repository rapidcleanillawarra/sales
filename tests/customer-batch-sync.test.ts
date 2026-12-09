import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	CUSTOMER_SYNC_PAGE_SIZE,
	buildPageSyncLogEntries,
	mapMaropostCustomerRecord,
	prepareMaropostCustomerBatch
} from '../src/lib/customers/batch-sync.ts';

describe('Maropost customer batch sync helpers', () => {
	it('uses a batch size of 200', () => {
		assert.equal(CUSTOMER_SYNC_PAGE_SIZE, 200);
	});

	it('maps valid customer billing and shipping details with normalization and clamping', () => {
		const res = mapMaropostCustomerRecord({
			ID: 4812,
			Username: '  acme_buyer  ',
			EmailAddress: '  orders@acme.example.com  ',
			SecondaryEmailAddress: 'accounts@acme.example.com',
			DefaultDiscounts: '125',
			DefaultDocumentTemplate: 'Tax Invoice',
			InternalNotes: 'VIP account',
			ABN: '12 345 678 901',
			DefaultInvoiceTerms: '30 Days',
			Active: 'True',
			UserGroup: 'Wholesale',
			BillingAddress: {
				BillFirstName: 'Jane',
				BillLastName: 'Doe',
				BillCompany: 'Acme Cleaning Pty Ltd',
				BillStreetLine1: '100 Market St',
				BillStreetLine2: 'Suite 4',
				BillCity: 'Wollongong',
				BillState: 'NSW',
				BillPostCode: '2500',
				BillCountry: 'AU',
				BillPhone: '0242001111',
				BillFax: '0242001112'
			},
			ShippingAddress: {
				ShipTitle: 'Warehouse',
				ShipFirstName: 'Receiving',
				ShipLastName: 'Dock',
				ShipStreetLine1: '20 Industrial Rd',
				ShipCity: 'Unanderra',
				ShipState: 'NSW',
				ShipPostCode: '2526',
				ShipCountry: 'AU',
				ShipPhone: '0242002222'
			}
		});

		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.equal(res.data.maropost_customer_id, '4812');
		assert.equal(res.data.username, 'acme_buyer');
		assert.equal(res.data.email, 'orders@acme.example.com');
		assert.equal(res.data.company, 'Acme Cleaning Pty Ltd');
		assert.equal(res.data.billing_country, 'Australia');
		assert.equal(res.data.default_discount_percentage, 100);
		assert.equal(res.data.is_active, true);
		assert.equal(res.data.user_group, 'Wholesale');
		assert.deepEqual(res.data.shipping, {
			title: 'Warehouse',
			contact_name: 'Receiving Dock',
			street_address: '20 Industrial Rd',
			street_address_2: null,
			suburb_city: 'Unanderra',
			state: 'NSW',
			postal_code: '2526',
			country: 'Australia',
			phone: '0242002222',
			fax: null,
			status: 'active'
		});
	});

	it('skips customers missing username, exceeding username limit, or missing email', () => {
		const noUser = mapMaropostCustomerRecord({
			ID: '101',
			Username: '   ',
			EmailAddress: 'a@example.com'
		});
		assert.equal(noUser.ok, false);
		if (!noUser.ok) {
			assert.equal(noUser.skip.maropostCustomerId, '101');
			assert.match(noUser.skip.reason, /without a username/i);
		}

		const longUser = mapMaropostCustomerRecord({
			ID: '102',
			Username: 'x'.repeat(55),
			EmailAddress: 'b@example.com'
		});
		assert.equal(longUser.ok, false);
		if (!longUser.ok) {
			assert.equal(longUser.skip.username?.length, 50);
			assert.match(longUser.skip.reason, /exceeds 50/i);
		}

		const noEmail = mapMaropostCustomerRecord({
			ID: '103',
			Username: 'pos_walkin',
			EmailAddress: '   '
		});
		assert.equal(noEmail.ok, false);
		if (!noEmail.ok) {
			assert.equal(noEmail.skip.username, 'pos_walkin');
			assert.equal(noEmail.skip.maropostCustomerId, '103');
			assert.match(noEmail.skip.reason, /does not have an email/i);
		}
	});

	it('deduplicates duplicate usernames and Maropost IDs within a single batch', () => {
		const { validRecords, skipped } = prepareMaropostCustomerBatch([
			{ ID: '1', Username: 'AlphaUser', EmailAddress: 'alpha@example.com' },
			{ ID: '2', Username: 'alphauser', EmailAddress: 'alpha2@example.com' },
			{ ID: '1', Username: 'BetaUser', EmailAddress: 'beta@example.com' },
			{ ID: '3', Username: 'NoEmailUser', EmailAddress: '' },
			{ ID: '4', Username: 'GammaUser', EmailAddress: 'gamma@example.com' }
		]);

		assert.deepEqual(
			validRecords.map((r) => r.username),
			['AlphaUser', 'GammaUser']
		);
		assert.equal(skipped.length, 3);
		assert.match(skipped[0].reason, /Duplicate username/i);
		assert.match(skipped[1].reason, /Duplicate Maropost customer ID/i);
		assert.match(skipped[2].reason, /does not have an email/i);
	});

	it('builds info, warning, and error log entries for a processed batch', () => {
		const logs = buildPageSyncLogEntries({
			page: 0,
			fetchedCount: 5,
			importedCount: 2,
			updatedCount: 1,
			skipped: [
				{
					username: 'no_email_user',
					maropostCustomerId: '500',
					reason: 'Cannot import customer: Maropost record does not have an email address.'
				}
			],
			failed: [
				{
					username: 'conflict_user',
					maropostCustomerId: '501',
					reason: 'Username "@conflict_user" conflicts with another local customer.'
				}
			]
		});

		assert.equal(logs.length, 3);
		assert.equal(logs[0].level, 'info');
		assert.equal(logs[0].page, 0);
		assert.match(logs[0].message, /Batch 1: fetched 5 — 2 imported, 1 updated, 1 skipped, 1 failed\./);

		assert.equal(logs[1].level, 'warning');
		assert.equal(logs[1].username, 'no_email_user');
		assert.equal(logs[1].maropost_customer_id, '500');

		assert.equal(logs[2].level, 'error');
		assert.equal(logs[2].username, 'conflict_user');
		assert.equal(logs[2].maropost_customer_id, '501');
	});
});
