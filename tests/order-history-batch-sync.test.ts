import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	ORDER_HISTORY_SYNC_PAGE_SIZE,
	buildOrderHistoryDatePreset,
	buildOrderHistoryPageLogEntries,
	getDefaultOrderHistoryDateRange,
	mapMaropostOrderHistoryRecord,
	parseMaropostDateTimeUtc,
	prepareMaropostOrderHistoryBatch,
	validateAndNormalizeOrderHistoryDateRange
} from '../src/lib/orders/history-batch-sync.ts';

describe('Maropost order history batch sync helpers', () => {
	it('uses a batch size of 100', () => {
		assert.equal(ORDER_HISTORY_SYNC_PAGE_SIZE, 100);
	});

	it('computes default rolling 12-month and preset date ranges in UTC', () => {
		const now = new Date('2026-12-16T10:30:00Z');

		assert.deepEqual(getDefaultOrderHistoryDateRange(now), {
			fromDate: '2025-12-16',
			toDate: '2026-12-16'
		});
		assert.deepEqual(buildOrderHistoryDatePreset('30d', now), {
			fromDate: '2026-11-16',
			toDate: '2026-12-16'
		});
		assert.deepEqual(buildOrderHistoryDatePreset('90d', now), {
			fromDate: '2026-09-17',
			toDate: '2026-12-16'
		});
		assert.deepEqual(buildOrderHistoryDatePreset('last_year', now), {
			fromDate: '2025-01-01',
			toDate: '2025-12-31'
		});
	});

	it('validates and formats date ranges for Maropost UTC queries', () => {
		const valid = validateAndNormalizeOrderHistoryDateRange('2025-12-16', '2026-12-16');
		assert.equal(valid.ok, true);
		if (valid.ok) {
			assert.equal(valid.maropostFrom, '2025-12-16 00:00:00');
			assert.equal(valid.maropostTo, '2026-12-16 23:59:59');
			assert.equal(valid.fromIso, '2025-12-16T00:00:00.000Z');
			assert.equal(valid.toIso, '2026-12-16T23:59:59.999Z');
		}

		const inverted = validateAndNormalizeOrderHistoryDateRange('2026-12-16', '2025-12-16');
		assert.equal(inverted.ok, false);

		const invalidDay = validateAndNormalizeOrderHistoryDateRange('2026-02-30', '2026-03-01');
		assert.equal(invalidDay.ok, false);

		const tooLong = validateAndNormalizeOrderHistoryDateRange('2020-01-01', '2026-12-16');
		assert.equal(tooLong.ok, false);
	});

	it('parses Maropost DatePlaced timestamps and rejects zero or invalid dates', () => {
		assert.equal(parseMaropostDateTimeUtc('2026-06-15 14:22:09'), '2026-06-15T14:22:09.000Z');
		assert.equal(parseMaropostDateTimeUtc('2026-06-15'), '2026-06-15T00:00:00.000Z');
		assert.equal(parseMaropostDateTimeUtc('2026-06-15T14:22:09Z'), '2026-06-15T14:22:09.000Z');
		assert.equal(parseMaropostDateTimeUtc('0000-00-00 00:00:00'), null);
		assert.equal(parseMaropostDateTimeUtc('   '), null);
		assert.equal(parseMaropostDateTimeUtc(undefined), null);
	});

	it('maps valid dispatched orders with array or single-object OrderLine and filters invalid lines', () => {
		const mapped = mapMaropostOrderHistoryRecord({
			OrderID: 'N12345',
			Username: ' acme_cleaning ',
			Email: 'buyer@acme.example.com',
			OrderStatus: 'Dispatched',
			DatePlaced: '2026-05-10 08:30:00',
			GrandTotal: '245.50',
			OrderLine: [
				{ SKU: 'SKU-100', ProductName: 'Floor Cleaner 5L', Quantity: '2', UnitPrice: '45.25' },
				{ SKU: '   ', ProductName: 'Blank SKU', Quantity: '1', UnitPrice: '10.00' },
				{ SKU: 'SKU-ZERO', ProductName: 'Zero Qty', Quantity: '0', UnitPrice: '10.00' }
			]
		});

		assert.equal(mapped.ok, true);
		if (mapped.ok) {
			assert.equal(mapped.data.maropost_order_id, 'N12345');
			assert.equal(mapped.data.customer_username, 'acme_cleaning');
			assert.equal(mapped.data.customer_email, 'buyer@acme.example.com');
			assert.equal(mapped.data.date_placed, '2026-05-10T08:30:00.000Z');
			assert.equal(mapped.data.grand_total, 245.5);
			assert.equal(mapped.data.lines.length, 1);
			assert.deepEqual(mapped.data.lines[0], {
				sku: 'SKU-100',
				product_name: 'Floor Cleaner 5L',
				qty: 2,
				unit_price: 45.25,
				line_total: 90.5
			});
		}

		const singleLineMapped = mapMaropostOrderHistoryRecord({
			OrderID: 999,
			Username: 'solo_user',
			DatePlaced: '2026-06-01 00:00:00',
			OrderLine: { SKU: 'MOP-1', ProductName: 'Mop Head', Quantity: 3, UnitPrice: 12 }
		});
		assert.equal(singleLineMapped.ok, true);
		if (singleLineMapped.ok) {
			assert.equal(singleLineMapped.data.maropost_order_id, '999');
			assert.equal(singleLineMapped.data.lines.length, 1);
			assert.equal(singleLineMapped.data.lines[0]?.line_total, 36);
		}
	});

	it('skips orders missing OrderID, valid DatePlaced, or valid lines', () => {
		const noId = mapMaropostOrderHistoryRecord({
			OrderID: ' ',
			DatePlaced: '2026-05-10 08:30:00',
			OrderLine: [{ SKU: 'A', Quantity: 1 }]
		});
		assert.equal(noId.ok, false);

		const badDate = mapMaropostOrderHistoryRecord({
			OrderID: 'N1',
			DatePlaced: '0000-00-00 00:00:00',
			OrderLine: [{ SKU: 'A', Quantity: 1 }]
		});
		assert.equal(badDate.ok, false);

		const noLines = mapMaropostOrderHistoryRecord({
			OrderID: 'N2',
			DatePlaced: '2026-05-10 08:30:00',
			OrderLine: [{ SKU: 'A', Quantity: 0 }]
		});
		assert.equal(noLines.ok, false);
	});

	it('deduplicates duplicate OrderIDs within a single batch and builds structured logs', () => {
		const { validRecords, skipped } = prepareMaropostOrderHistoryBatch([
			{
				OrderID: 'N100',
				Username: 'alpha',
				DatePlaced: '2026-05-10 08:30:00',
				OrderLine: { SKU: 'S1', Quantity: 1, UnitPrice: 10 }
			},
			{
				OrderID: 'n100',
				Username: 'alpha',
				DatePlaced: '2026-05-10 08:30:00',
				OrderLine: { SKU: 'S1', Quantity: 1, UnitPrice: 10 }
			},
			{
				OrderID: 'N101',
				Username: 'beta',
				DatePlaced: '0000-00-00 00:00:00',
				OrderLine: { SKU: 'S2', Quantity: 2, UnitPrice: 5 }
			}
		]);

		assert.equal(validRecords.length, 1);
		assert.equal(skipped.length, 2);

		const logs = buildOrderHistoryPageLogEntries({
			page: 0,
			fetchedCount: 3,
			importedCount: 1,
			updatedCount: 0,
			linesUpserted: 1,
			skipped,
			failed: [{ maropostOrderId: 'N102', customerUsername: 'gamma', reason: 'DB error' }]
		});

		assert.equal(logs.length, 4);
		assert.equal(logs[0]?.level, 'info');
		assert.match(logs[0]?.message ?? '', /Batch 1: fetched 3/);
		assert.equal(logs[1]?.level, 'warning');
		assert.equal(logs[2]?.level, 'warning');
		assert.equal(logs[3]?.level, 'error');
		assert.equal(logs[3]?.maropost_order_id, 'N102');
	});
});
