import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	formatProductStockTooltip,
	isLineBackordered,
	normalizeMaropostStockResults
} from '../src/lib/orders/product-stock.ts';

describe('Maropost product stock normalization', () => {
	it('normalizes single-object and array WarehouseQuantity, zero/negative AvailableSellQuantity, and Virtual flags', () => {
		const normalized = normalizeMaropostStockResults([
			{
				SKU: '140420',
				Virtual: 'False',
				AvailableSellQuantity: '16',
				CommittedQuantity: '1',
				PreOrderQuantity: '0',
				WarehouseQuantity: { WarehouseID: '1', Quantity: '17' }
			},
			{
				SKU: 'MULTI-WH',
				Virtual: false,
				AvailableSellQuantity: '-2',
				CommittedQuantity: '5',
				PreOrderQuantity: '3',
				WarehouseQuantity: [
					{ WarehouseID: '1', Quantity: '2' },
					{ WarehouseID: '2', Quantity: '1' }
				]
			},
			{
				SKU: 'FALLBACK-CALC',
				Virtual: '0',
				CommittedQuantity: '4',
				WarehouseQuantity: { WarehouseQuantity: [{ WarehouseID: '1', Quantity: '10' }] }
			},
			{
				SKU: 'VIRT-ITEM',
				Virtual: 'True',
				AvailableSellQuantity: '0'
			},
			{
				SKU: '   ',
				AvailableSellQuantity: '5'
			}
		]);

		assert.deepEqual(normalized, {
			'140420': {
				sku: '140420',
				availableQty: 16,
				warehouseQty: 17,
				committedQty: 1,
				preOrderQty: 0,
				isVirtual: false
			},
			'multi-wh': {
				sku: 'MULTI-WH',
				availableQty: -2,
				warehouseQty: 3,
				committedQty: 5,
				preOrderQty: 3,
				isVirtual: false
			},
			'fallback-calc': {
				sku: 'FALLBACK-CALC',
				availableQty: 6,
				warehouseQty: 10,
				committedQty: 4,
				preOrderQty: 0,
				isVirtual: false
			},
			'virt-item': {
				sku: 'VIRT-ITEM',
				availableQty: 0,
				warehouseQty: 0,
				committedQty: 0,
				preOrderQty: 0,
				isVirtual: true
			}
		});
	});
});

describe('isLineBackordered', () => {
	const stock16 = {
		sku: '140420',
		availableQty: 16,
		warehouseQty: 17,
		committedQty: 1,
		preOrderQty: 0,
		isVirtual: false
	};

	const stockZero = {
		sku: '140430',
		availableQty: 0,
		warehouseQty: 0,
		committedQty: 0,
		preOrderQty: 0,
		isVirtual: false
	};

	const stockNegative = {
		sku: 'NEG-1',
		availableQty: -2,
		warehouseQty: 0,
		committedQty: 2,
		preOrderQty: 0,
		isVirtual: false
	};

	const stockVirtual = {
		sku: 'VIRT-1',
		availableQty: 0,
		warehouseQty: 0,
		committedQty: 0,
		preOrderQty: 0,
		isVirtual: true
	};

	it('returns true only when ordered qty > availableQty for non-virtual products', () => {
		assert.equal(isLineBackordered('16', stock16), false);
		assert.equal(isLineBackordered(16, stock16), false);
		assert.equal(isLineBackordered('17', stock16), true);

		assert.equal(isLineBackordered('1', stockZero), true);
		assert.equal(isLineBackordered('0', stockZero), false);

		assert.equal(isLineBackordered('1', stockNegative), true);

		assert.equal(isLineBackordered('10', stockVirtual), false);
		assert.equal(isLineBackordered('5', null), false);
		assert.equal(isLineBackordered('5', undefined), false);
		assert.equal(isLineBackordered('', stockZero), false);
	});

	it('formats tooltips for standard and virtual stock entries', () => {
		assert.equal(
			formatProductStockTooltip(stock16),
			'Available: 16 | On hand: 17 | Committed: 1'
		);
		assert.equal(
			formatProductStockTooltip({ ...stockZero, preOrderQty: 4 }),
			'Available: 0 | On hand: 0 | Committed: 0 | Pre-order: 4'
		);
		assert.equal(
			formatProductStockTooltip(stockVirtual),
			'Virtual product (not stock-controlled)'
		);
	});
});
