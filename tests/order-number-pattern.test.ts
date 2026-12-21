import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { getOrderDisplayNumber } from '../src/lib/orders/constants.ts';
import { buildDefaultCustomerQuoteSubject } from '../src/lib/orders/customer-quote-email.ts';
import {
	buildMaropostAddOrderPayload,
	buildNextBackorderNumber
} from '../src/lib/orders/maropost-order.ts';
import { matchesOrderNumberToken } from '../src/lib/orders/order-emails.ts';

describe('QO-0XXXXX order/quote number pattern compatibility', () => {
	it('migration updates public.next_order_number to QO- with at least 6 zero-padded digits on orders_number_seq', () => {
		const migrationSql = readFileSync(
			new URL(
				'../supabase/migrations/20261216000001_use_qo_six_digit_order_numbers.sql',
				import.meta.url
			),
			'utf8'
		);

		assert.match(
			migrationSql,
			/create or replace function public\.next_order_number\(p_order_type text default 'Sales Order'\)/i
		);
		assert.match(migrationSql, /nextval\('public\.orders_number_seq'\)/i);
		assert.match(migrationSql, /'QO-'\s*\|\|\s*lpad\(/i);
		assert.match(migrationSql, /greatest\(6,\s*char_length\(/i);
		assert.doesNotMatch(migrationSql, /'SO-'|'QT-'/);
	});

	it('follow-up migration allows service_role alongside superadmin/sales while preserving QO-0XXXXX formatting', () => {
		const migrationSql = readFileSync(
			new URL(
				'../supabase/migrations/20261221000001_allow_service_role_next_order_number.sql',
				import.meta.url
			),
			'utf8'
		);

		assert.match(
			migrationSql,
			/create or replace function public\.next_order_number\(p_order_type text default 'Sales Order'\)/i
		);
		assert.match(migrationSql, /nextval\('public\.orders_number_seq'\)/i);
		assert.match(migrationSql, /'QO-'\s*\|\|\s*lpad\(/i);
		assert.match(migrationSql, /greatest\(6,\s*char_length\(/i);
		assert.doesNotMatch(migrationSql, /'SO-'|'QT-'/);
		assert.match(migrationSql, /service_role/i);
		assert.match(
			migrationSql,
			/private\.has_any_role\(array\['superadmin',\s*'sales'\]::public\.app_role\[\]\)/i
		);
		assert.match(
			migrationSql,
			/revoke all on function public\.next_order_number\(text\) from public,\s*anon;/i
		);
		assert.match(
			migrationSql,
			/grant execute on function public\.next_order_number\(text\) to authenticated,\s*service_role;/i
		);
	});

	it('matches QO-0XXXXX and QO-0XXXXX-B1 tokens cleanly in email subjects and bodies', () => {
		assert.equal(matchesOrderNumberToken('For Review: QO-000086 — Rapid Clean', 'QO-000086'), true);
		assert.equal(matchesOrderNumberToken('Re: Quote QO-000086', 'QO-000086'), true);
		assert.equal(matchesOrderNumberToken('Quote QO-0000861', 'QO-000086'), false);
		assert.equal(matchesOrderNumberToken('Backorder QO-000086-B1', 'QO-000086'), false);
		assert.equal(matchesOrderNumberToken('Backorder QO-000086-B1', 'QO-000086-B1'), true);
		assert.equal(matchesOrderNumberToken('Legacy order SO-00042', 'SO-00042'), true);
	});

	it('displays QO-0XXXXX before Maropost sync and prefers maropost_order_id once synced', () => {
		assert.equal(
			getOrderDisplayNumber({ order_number: 'QO-000086', maropost_order_id: null }),
			'QO-000086'
		);
		assert.equal(
			getOrderDisplayNumber({ order_number: 'QO-000086', maropost_order_id: 'MP-12345' }),
			'MP-12345'
		);
	});

	it('formats customer quote subject and Maropost AddOrder refs cleanly for QO-0XXXXX', () => {
		assert.equal(
			buildDefaultCustomerQuoteSubject('QO-000086', 'Rapid Clean Illawarra'),
			'Quote QO-000086 — Rapid Clean Illawarra'
		);

		const childNumber = buildNextBackorderNumber('QO-000086', []);
		assert.equal(childNumber, 'QO-000086-B1');

		const rootPayload = buildMaropostAddOrderPayload({
			orderNumber: 'QO-000086',
			email: 'buyer@example.com.au',
			billingFirstName: 'Alex',
			billingLastName: 'Smith',
			billingCompany: 'Acme Cleaning',
			billingStreet1: '12 Main St',
			billingStreet2: null,
			billingCity: 'Wollongong',
			billingState: 'NSW',
			billingPostCode: '2500',
			billingCountry: 'Australia',
			billingPhone: '0242000000',
			shippingFirstName: 'Alex',
			shippingLastName: 'Smith',
			shippingCompany: 'Acme Cleaning',
			shippingStreet1: '12 Main St',
			shippingStreet2: null,
			shippingCity: 'Wollongong',
			shippingState: 'NSW',
			shippingPostCode: '2500',
			shippingCountry: 'Australia',
			shippingPhone: '0242000000',
			purchaseOrderNumber: null,
			dateRequired: null,
			salesChannel: 'Control Panel',
			docTemplate: 'Default',
			customerInstructions: null,
			internalNotes: null,
			shippingOption: 'North',
			shippingCost: 0,
			taxInclusive: false,
			taxFreeShipping: false,
			lines: [
				{
					id: 1,
					sku: 'SKU-1',
					name: 'Floor Cleaner',
					qty: 2,
					buy_price: 5,
					unit_price: 10,
					discount_type: 'percent',
					discount_percent: 0,
					discount_amount: 0,
					coupon_discount: 0,
					tax_free: false,
					line_note: null
				}
			]
		});

		assert.equal((rootPayload as Record<string, unknown>).CustomerRef1, 'QO-000086');
		assert.equal(
			(rootPayload as Record<string, unknown>).InternalOrderNotes,
			'Sales App Order: QO-000086'
		);
	});
});
