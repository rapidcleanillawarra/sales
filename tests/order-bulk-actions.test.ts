import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	MAX_BULK_ORDER_IDS,
	canBulkCancelOrder,
	canBulkDeleteOrder,
	flattenOrdersWithBackorders,
	parseBulkOrderIds,
	partitionBulkCancelOrders,
	partitionBulkDeleteOrders,
	type BulkActionOrderTarget
} from '../src/lib/orders/bulk-actions.ts';

interface TestOrder extends BulkActionOrderTarget {
	backorders?: TestOrder[];
}

function makeOrder(
	id: number,
	status: string,
	maropostOrderId: string | null = null,
	backorders: TestOrder[] = []
): TestOrder {
	return {
		id,
		order_number: `ORD-${id}`,
		status,
		maropost_order_id: maropostOrderId,
		backorders
	};
}

describe('bulk order selection & eligibility helpers', () => {
	it('flattens parent orders and respects collapsed backorders', () => {
		const bo1 = makeOrder(11, 'Backorder');
		const bo2 = makeOrder(12, 'For Review');
		const bo3 = makeOrder(21, 'Quote Ready');
		const orders = [makeOrder(1, 'For Review', null, [bo1, bo2]), makeOrder(2, 'Quote', null, [bo3]), makeOrder(3, 'Quote Sent')];

		assert.deepEqual(
			flattenOrdersWithBackorders(orders).map((o) => o.id),
			[1, 11, 12, 2, 21, 3]
		);
		assert.deepEqual(
			flattenOrdersWithBackorders(orders, { 1: true }).map((o) => o.id),
			[1, 2, 21, 3]
		);
		assert.deepEqual(
			flattenOrdersWithBackorders(orders, { 1: true, 2: true }).map((o) => o.id),
			[1, 2, 3]
		);
	});

	it('determines bulk delete eligibility and skip reasons by role and Maropost ownership', () => {
		const orders = [
			makeOrder(1, 'For Review', null),
			makeOrder(2, 'Under Review', null),
			makeOrder(3, 'Quote', 'MP-3'),
			makeOrder(4, 'New', 'MP-4'),
			makeOrder(5, 'Dispatched', 'MP-5'),
			makeOrder(6, 'Cancelled', 'MP-6'),
			makeOrder(7, 'Cancelled', null)
		];

		assert.equal(canBulkDeleteOrder({ status: 'Under Review', role: 'sales', maropostOrderId: null }), false);
		assert.equal(canBulkDeleteOrder({ status: 'Under Review', role: 'superadmin', maropostOrderId: null }), true);
		assert.equal(canBulkDeleteOrder({ status: 'Quote', role: 'sales', maropostOrderId: 'MP-3' }), true);
		assert.equal(canBulkDeleteOrder({ status: 'New', role: 'superadmin', maropostOrderId: 'MP-4' }), false);

		const salesPartition = partitionBulkDeleteOrders(orders, 'sales');
		assert.deepEqual(
			salesPartition.eligible.map((o) => o.id),
			[1, 3, 7]
		);
		assert.deepEqual(
			salesPartition.skipped.map((entry) => [entry.order.id, entry.reason]),
			[
				[2, 'locked'],
				[4, 'maropost'],
				[5, 'maropost'],
				[6, 'maropost']
			]
		);

		const superadminPartition = partitionBulkDeleteOrders(orders, 'superadmin');
		assert.deepEqual(
			superadminPartition.eligible.map((o) => o.id),
			[1, 2, 3, 7]
		);
		assert.deepEqual(
			superadminPartition.skipped.map((entry) => [entry.order.id, entry.reason]),
			[
				[4, 'maropost'],
				[5, 'maropost'],
				[6, 'maropost']
			]
		);
	});

	it('determines bulk cancel eligibility and skip reasons across statuses and roles', () => {
		const orders = [
			makeOrder(1, 'For Review', null),
			makeOrder(2, 'Under Review', null),
			makeOrder(3, 'Quote Sent', 'MP-3'),
			makeOrder(4, 'New', 'MP-4'),
			makeOrder(5, 'Completed', 'MP-5'),
			makeOrder(6, 'Cancelled', null),
			makeOrder(7, 'Cancelled', 'MP-7'),
			makeOrder(8, 'Backorder', null)
		];

		assert.equal(canBulkCancelOrder({ status: 'Quote Sent', role: 'sales', maropostOrderId: 'MP-3' }), true);
		assert.equal(canBulkCancelOrder({ status: 'Under Review', role: 'sales', maropostOrderId: null }), false);
		assert.equal(canBulkCancelOrder({ status: 'Under Review', role: 'superadmin', maropostOrderId: null }), true);
		assert.equal(canBulkCancelOrder({ status: 'Cancelled', role: 'superadmin', maropostOrderId: null }), false);

		const salesPartition = partitionBulkCancelOrders(orders, 'sales');
		assert.deepEqual(
			salesPartition.eligible.map((o) => o.id),
			[1, 3, 8]
		);
		assert.deepEqual(
			salesPartition.skipped.map((entry) => [entry.order.id, entry.reason]),
			[
				[2, 'locked'],
				[4, 'maropost'],
				[5, 'maropost'],
				[6, 'already_cancelled'],
				[7, 'maropost']
			]
		);

		const superadminPartition = partitionBulkCancelOrders(orders, 'superadmin');
		assert.deepEqual(
			superadminPartition.eligible.map((o) => o.id),
			[1, 2, 3, 8]
		);
		assert.deepEqual(
			superadminPartition.skipped.map((entry) => [entry.order.id, entry.reason]),
			[
				[4, 'maropost'],
				[5, 'maropost'],
				[6, 'already_cancelled'],
				[7, 'maropost']
			]
		);
	});

	it('parses, deduplicates, sanitizes, and caps bulk order IDs from FormData', () => {
		const formData = new FormData();
		formData.append('orderIds', '12');
		formData.append('orderIds', '15, 12, 0, -5, 18.5, abc, 007, 99');
		formData.append('orderIds', '  ');
		formData.append('orderIds', '99, 100');

		assert.deepEqual(parseBulkOrderIds(formData), [12, 15, 7, 99, 100]);

		const largeForm = new FormData();
		for (let i = 1; i <= MAX_BULK_ORDER_IDS + 25; i++) {
			largeForm.append('orderIds', String(i));
		}
		const capped = parseBulkOrderIds(largeForm);
		assert.equal(capped.length, MAX_BULK_ORDER_IDS);
		assert.equal(capped[0], 1);
		assert.equal(capped[capped.length - 1], MAX_BULK_ORDER_IDS);

		assert.deepEqual(parseBulkOrderIds(formData, 0), []);
	});
});
