import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createEmptyOrderLine } from '../src/lib/orders/constants.ts';
import {
	buildMaropostAddOrderPayload,
	buildMaropostCancelOrderPayload,
	buildMaropostChangeOrderStatusPayload,
	buildMaropostUpdateOrderPayload,
	buildNextBackorderNumber,
	canConvertMaropostQuoteToNewOrder,
	canSubmitOrderToMaropost,
	classifyMaropostQuoteSyncStrategy,
	computeDraftBackorderItems,
	computeOrderStockSplit,
	isMaropostCustomerNotFoundMessage,
	mapLocalStatusToMaropostOrderStatus,
	parseMaropostOrderLineNumericId,
	recomputeMaropostSplitPreview,
	shouldCreateMaropostOrderOnSave,
	shouldSyncExistingMaropostQuoteOnSave,
	type MaropostOrderSplitPreview,
	type SplitSourceOrderLine
} from '../src/lib/orders/maropost-order.ts';
import type { ProductStockInfo } from '../src/lib/orders/product-stock.ts';

function makeLine(overrides: Partial<SplitSourceOrderLine> = {}): SplitSourceOrderLine {
	return {
		id: 1,
		sort_order: 0,
		status: 'New',
		qty: 10,
		bko: 0,
		sku: 'SKU-1',
		name: 'Product 1',
		warehouse: 'Rapidclean',
		buy_price: 10,
		unit_price: 20,
		discount_type: 'percent',
		discount_percent: 0,
		discount_amount: 0,
		coupon_discount: 0,
		line_total: 200,
		tax_free: false,
		line_note: null,
		image_url: null,
		...overrides
	};
}

function makeStock(sku: string, availableQty: number, isVirtual = false): ProductStockInfo {
	return {
		sku,
		availableQty,
		warehouseQty: Math.max(0, availableQty),
		committedQty: 0,
		preOrderQty: 0,
		isVirtual
	};
}

describe('isMaropostCustomerNotFoundMessage', () => {
	it('matches Maropost missing customer and username errors while ignoring unrelated errors', () => {
		assert.equal(
			isMaropostCustomerNotFoundMessage('Maropost AddOrder failed: Username zeagha0341 does not exist, not adding order'),
			true
		);
		assert.equal(isMaropostCustomerNotFoundMessage('Customer does not exist'), true);
		assert.equal(isMaropostCustomerNotFoundMessage('Customer not found'), true);
		assert.equal(isMaropostCustomerNotFoundMessage('Username does not exist'), true);
		assert.equal(isMaropostCustomerNotFoundMessage('Invalid ShippingMethod supplied'), false);
	});
});

describe('canSubmitOrderToMaropost', () => {
	it('allows un-synced Quote Ready, Quote, Approved, Backorder, Pending, and New orders', () => {
		for (const status of ['Quote Ready', 'Quote', 'Approved', 'Backorder', 'Pending', 'New']) {
			assert.equal(canSubmitOrderToMaropost({ status, maropostOrderId: null }), true);
		}
	});

	it('blocks review, cancelled, and already-synced orders', () => {
		assert.equal(canSubmitOrderToMaropost({ status: 'For Review', maropostOrderId: null }), false);
		assert.equal(canSubmitOrderToMaropost({ status: 'Under Review', maropostOrderId: null }), false);
		assert.equal(canSubmitOrderToMaropost({ status: 'Cancelled', maropostOrderId: null }), false);
		assert.equal(
			canSubmitOrderToMaropost({ status: 'Quote Ready', maropostOrderId: 'SO-00001' }),
			false
		);
	});
});

describe('canConvertMaropostQuoteToNewOrder and buildMaropostChangeOrderStatusPayload', () => {
	it('allows converting only when already synced to Maropost and local status is Quote', () => {
		assert.equal(
			canConvertMaropostQuoteToNewOrder({ status: 'Quote', maropostOrderId: '26-0015643' }),
			true
		);
		assert.equal(
			canConvertMaropostQuoteToNewOrder({ status: ' Quote ', maropostOrderId: ' 26-0015643 ' }),
			true
		);
	});

	it('blocks converting un-synced orders or non-Quote statuses', () => {
		for (const maropostOrderId of [null, undefined, '', '   ']) {
			assert.equal(
				canConvertMaropostQuoteToNewOrder({ status: 'Quote', maropostOrderId }),
				false
			);
		}
		for (const status of [
			'New',
			'Approved',
			'Quote Ready',
			'For Review',
			'Under Review',
			'Cancelled',
			'Backorder'
		]) {
			assert.equal(
				canConvertMaropostQuoteToNewOrder({ status, maropostOrderId: '26-0015643' }),
				false
			);
		}
	});

	it('builds a minimal UpdateOrder status payload truncated to 15 chars for OrderID', () => {
		assert.deepEqual(
			buildMaropostChangeOrderStatusPayload({
				maropostOrderId: ' 26-0015643-EXTRA ',
				orderStatus: ' New '
			}),
			{
				OrderID: '26-0015643-EXTR',
				OrderStatus: 'New'
			}
		);
	});
});

describe('shouldCreateMaropostOrderOnSave', () => {
	it('defers automatic Maropost creation so sales pushes after customer approval', () => {
		for (const status of [
			'Quote Ready',
			' Quote Ready ',
			'Quote',
			' Quote ',
			'For Review',
			'Under Review',
			'Approved',
			'New',
			'Cancelled',
			'Backorder'
		]) {
			assert.equal(
				shouldCreateMaropostOrderOnSave({
					effectiveStatus: status,
					existingMaropostOrderId: null
				}),
				false
			);
			assert.equal(
				shouldCreateMaropostOrderOnSave({
					effectiveStatus: status,
					existingMaropostOrderId: 'SO-00001'
				}),
				false
			);
		}
	});
});

describe('computeOrderStockSplit', () => {
	it('sends 100% of lines to fulfillLines when all items have stock or are virtual', () => {
		const lines = [
			makeLine({ id: 1, sku: '140420', qty: 5, unit_price: 25, line_total: 125 }),
			makeLine({ id: 2, sku: 'VIRT-1', qty: 3, unit_price: 10, line_total: 30 })
		];
		const stock = {
			'140420': makeStock('140420', 10, false),
			'virt-1': makeStock('VIRT-1', 0, true)
		};

		const split = computeOrderStockSplit(lines, stock);
		assert.equal(split.mode, 'full');
		assert.equal(split.totalFulfillQty, 8);
		assert.equal(split.totalBackorderQty, 0);
		assert.equal(split.fulfillLines.length, 2);
		assert.equal(split.backorderLines.length, 0);
	});

	it('splits partial quantities and proportionally splits flat $ discounts while preserving % discounts', () => {
		const lines = [
			makeLine({
				id: 1,
				sku: 'PARTIAL-FLAT',
				qty: 10,
				unit_price: 20,
				discount_type: 'amount',
				discount_amount: 10,
				line_total: 190
			}),
			makeLine({
				id: 2,
				sku: 'PARTIAL-PCT',
				qty: 4,
				unit_price: 50,
				discount_type: 'percent',
				discount_percent: 10,
				line_total: 180
			}),
			makeLine({
				id: 3,
				sku: 'OUT-OF-STOCK',
				qty: 2,
				unit_price: 30,
				line_total: 60
			})
		];
		const stock = {
			'partial-flat': makeStock('PARTIAL-FLAT', 6, false),
			'partial-pct': makeStock('PARTIAL-PCT', 3, false),
			'out-of-stock': makeStock('OUT-OF-STOCK', -1, false)
		};

		const split = computeOrderStockSplit(lines, stock);
		assert.equal(split.mode, 'partial');
		assert.equal(split.totalFulfillQty, 9);
		assert.equal(split.totalBackorderQty, 7);

		assert.equal(split.fulfillLines.length, 2);
		assert.equal(split.fulfillLines[0].qty, 6);
		assert.equal(split.fulfillLines[0].discount_amount, 6);
		assert.equal(split.fulfillLines[0].line_total, 114);
		assert.equal(split.fulfillLines[1].qty, 3);
		assert.equal(split.fulfillLines[1].discount_percent, 10);
		assert.equal(split.fulfillLines[1].line_total, 135);

		assert.equal(split.backorderLines.length, 3);
		assert.equal(split.backorderLines[0].qty, 4);
		assert.equal(split.backorderLines[0].discount_amount, 4);
		assert.equal(split.backorderLines[0].line_total, 76);
		assert.equal(split.backorderLines[1].qty, 1);
		assert.equal(split.backorderLines[1].discount_percent, 10);
		assert.equal(split.backorderLines[1].line_total, 45);
		assert.equal(split.backorderLines[2].qty, 2);
		assert.equal(split.backorderLines[2].status, 'Backorder');
	});

	it('marks backorder_only when all lines are out of stock or missing stock data', () => {
		const lines = [makeLine({ id: 1, sku: 'MISSING', qty: 2, unit_price: 15, line_total: 30 })];
		const split = computeOrderStockSplit(lines, {});

		assert.equal(split.mode, 'backorder_only');
		assert.equal(split.fulfillLines.length, 0);
		assert.equal(split.backorderLines.length, 1);
		assert.equal(split.totalBackorderQty, 2);
		assert.equal(split.allocations[0].stockShortageDetected, true);
		assert.equal(split.allocations[0].ignoreBackorder, false);
	});

	it('respects ignore_backorder overrides and toggles modes cleanly in recomputeMaropostSplitPreview', () => {
		const lines = [
			makeLine({ id: 101, sku: 'AGAR', qty: 3, unit_price: 20, line_total: 60, ignore_backorder: true }),
			makeLine({ id: 102, sku: 'BLEACH', qty: 5, unit_price: 10, line_total: 50, ignore_backorder: false })
		];
		const stock = {
			agar: makeStock('AGAR', -1, false),
			bleach: makeStock('BLEACH', 2, false)
		};

		const initialSplit = computeOrderStockSplit(lines, stock);
		assert.equal(initialSplit.mode, 'partial');
		assert.equal(initialSplit.allocations[0].stockShortageDetected, true);
		assert.equal(initialSplit.allocations[0].ignoreBackorder, true);
		assert.equal(initialSplit.allocations[0].fulfillQty, 3);
		assert.equal(initialSplit.allocations[0].backorderQty, 0);
		assert.equal(initialSplit.allocations[1].fulfillQty, 2);
		assert.equal(initialSplit.allocations[1].backorderQty, 3);

		const basePreview: MaropostOrderSplitPreview = {
			orderId: 50,
			orderNumber: 'SO-00050',
			status: 'Quote Ready',
			customerUsername: 'acme',
			billingEmail: 'accounts@acme.com.au',
			mode: initialSplit.mode,
			hasZeroInStock: false,
			allocations: initialSplit.allocations,
			fulfillProductSubtotal: 80,
			fulfillShippingCost: 15,
			fulfillGrandTotal: 104.5,
			backorderProductSubtotal: 30,
			backorderGrandTotal: 33,
			totalOrderedQty: 8,
			totalFulfillQty: 5,
			totalBackorderQty: 3,
			pricingConfig: {
				taxInclusive: false,
				taxRate: 10,
				shippingCost: 15,
				shippingDiscountAmount: 0,
				taxFreeShipping: false,
				surchargePercent: 0,
				amountPaid: 0
			},
			stockBySku: stock
		};

		const bothIgnored = recomputeMaropostSplitPreview(basePreview, [101, 102]);
		assert.equal(bothIgnored.mode, 'full');
		assert.equal(bothIgnored.totalFulfillQty, 8);
		assert.equal(bothIgnored.totalBackorderQty, 0);
		assert.equal(bothIgnored.fulfillProductSubtotal, 110);

		const noneIgnored = recomputeMaropostSplitPreview(basePreview, []);
		assert.equal(noneIgnored.mode, 'partial');
		assert.equal(noneIgnored.totalFulfillQty, 2);
		assert.equal(noneIgnored.totalBackorderQty, 6);
		assert.equal(noneIgnored.fulfillProductSubtotal, 20);
	});
});

describe('buildNextBackorderNumber and buildMaropostAddOrderPayload', () => {
	it('generates incrementing backorder order numbers within 15 chars', () => {
		assert.equal(buildNextBackorderNumber('SO-00042', []), 'SO-00042-B1');
		assert.equal(
			buildNextBackorderNumber('SO-00042', ['SO-00042-B1', 'SO-00042-B2']),
			'SO-00042-B3'
		);
		assert.equal(buildNextBackorderNumber('SO-00042-B1', ['SO-00042-B1']), 'SO-00042-B2');
		assert.ok(buildNextBackorderNumber('VERY-LONG-ORDER-NUMBER', []).length <= 15);
	});

	it('builds valid AddOrder payload without OrderID (auto-generated), OrderType sales, OrderStatus New by default, ISO2 countries, and CustomerRef1', () => {
		const payload = buildMaropostAddOrderPayload({
			orderNumber: 'SO-00042-B1',
			rootOrderNumber: 'SO-00042',
			customerUsername: 'acme_user',
			email: 'accounts@acme.com.au',
			billingFirstName: 'Jane',
			billingLastName: 'Doe',
			billingCompany: '',
			billingStreet1: '10 Main St',
			billingStreet2: null,
			billingCity: 'Wollongong',
			billingState: 'NSW',
			billingPostCode: '2500',
			billingCountry: 'Australia',
			billingPhone: '0242000000',
			shippingFirstName: 'Jane',
			shippingLastName: 'Doe',
			shippingCompany: null,
			shippingStreet1: '10 Main St',
			shippingStreet2: null,
			shippingCity: 'Wollongong',
			shippingState: 'NSW',
			shippingPostCode: '2500',
			shippingCountry: 'New Zealand',
			shippingPhone: '0242000000',
			purchaseOrderNumber: 'PO-991',
			dateRequired: '2026-12-15',
			salesChannel: 'Control Panel',
			docTemplate: 'Default',
			customerInstructions: 'Leave at dock',
			internalNotes: 'Urgent',
			shippingOption: 'North',
			shippingCost: 15.5,
			taxInclusive: false,
			taxFreeShipping: false,
			lines: [
				makeLine({
					sku: '140420',
					name: 'Tutti Fruitti 5L',
					qty: 3,
					buy_price: 12,
					unit_price: 25,
					discount_type: 'percent',
					discount_percent: 5,
					line_note: 'Batch A',
					tax_free: false
				})
			]
		});

		assert.equal('OrderID' in payload, false);
		assert.equal(payload.OrderType, 'sales');
		assert.equal(payload.OrderStatus, 'New');
		assert.equal(payload.BillCompany, 'Jane Doe');
		assert.equal(payload.ShipCompany, 'Jane Doe');
		assert.equal(payload.BillCountry, 'AU');
		assert.equal(payload.ShipCountry, 'NZ');
		assert.equal((payload as Record<string, unknown>).CustomerRef1, 'SO-00042');
		assert.match(String((payload as Record<string, unknown>).InternalOrderNotes), /Backorder split from SO-00042/);
		assert.deepEqual(payload.OrderLine, [
			{
				SKU: '140420',
				Quantity: 3,
				UnitPrice: 25,
				UnitCost: 12,
				TaxFree: false,
				ItemDescription: 'Tutti Fruitti 5L',
				ItemNotes: 'Batch A',
				DiscountPercent: 5
			}
		]);

		const rootPayload = buildMaropostAddOrderPayload({
			orderNumber: 'SO-00042',
			rootOrderNumber: 'SO-00042',
			customerUsername: 'acme_user',
			email: 'accounts@acme.com.au',
			billingFirstName: 'Jane',
			billingLastName: 'Doe',
			billingCompany: 'Acme Co',
			billingStreet1: null,
			billingStreet2: null,
			billingCity: null,
			billingState: null,
			billingPostCode: null,
			billingCountry: 'Australia',
			billingPhone: null,
			shippingFirstName: 'Jane',
			shippingLastName: 'Doe',
			shippingCompany: null,
			shippingStreet1: null,
			shippingStreet2: null,
			shippingCity: null,
			shippingState: null,
			shippingPostCode: null,
			shippingCountry: 'Australia',
			shippingPhone: null,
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
			lines: [makeLine()]
		});

		assert.equal('OrderID' in rootPayload, false);
		assert.equal(rootPayload.OrderType, 'sales');
		assert.equal(rootPayload.OrderStatus, 'New');
		assert.equal((rootPayload as Record<string, unknown>).CustomerRef1, 'SO-00042');
		assert.match(String((rootPayload as Record<string, unknown>).InternalOrderNotes), /Sales App Order: SO-00042/);
	});
});

describe('computeDraftBackorderItems', () => {
	it('builds live backorder items only for catalog non-virtual shortages without ignore_backorder', () => {
		const stock = {
			'partial-flat': makeStock('PARTIAL-FLAT', 4, false),
			'zero-stock': makeStock('ZERO-STOCK', -1, false),
			'in-stock': makeStock('IN-STOCK', 10, false),
			'ignored-sku': makeStock('IGNORED-SKU', 0, false),
			'virtual-sku': makeStock('VIRTUAL-SKU', 0, true)
		};

		const draftLines = [
			{
				...createEmptyOrderLine('l1'),
				sku: 'PARTIAL-FLAT',
				name: 'Partial Item',
				qty: '10',
				buy_price: '12.00',
				unit_price: '20.00',
				discount_type: 'amount' as const,
				discount_amount: '10.00',
				from_catalog: true,
				ignore_backorder: false
			},
			{
				...createEmptyOrderLine('l2'),
				sku: 'ZERO-STOCK',
				name: 'Out of Stock Item',
				qty: '2',
				unit_price: '50.00',
				discount_type: 'percent' as const,
				discount_percent: '10',
				from_catalog: true,
				ignore_backorder: false
			},
			{
				...createEmptyOrderLine('l3'),
				sku: 'IN-STOCK',
				name: 'In Stock Item',
				qty: '3',
				unit_price: '15.00',
				from_catalog: true
			},
			{
				...createEmptyOrderLine('l4'),
				sku: 'IGNORED-SKU',
				name: 'Ignored Shortage',
				qty: '4',
				unit_price: '25.00',
				from_catalog: true,
				ignore_backorder: true
			},
			{
				...createEmptyOrderLine('l5'),
				sku: 'VIRTUAL-SKU',
				name: 'Virtual Service',
				qty: '5',
				unit_price: '30.00',
				from_catalog: true
			},
			{
				...createEmptyOrderLine('l6'),
				sku: 'REQ-ONLY',
				name: 'Requested Product',
				qty: '2',
				unit_price: '10.00',
				from_catalog: false
			},
			{
				...createEmptyOrderLine('l7'),
				id: 99,
				sku: 'PARTIAL-FLAT',
				name: 'Removed Line',
				qty: '0',
				bko: '',
				unit_price: '20.00',
				from_catalog: true
			}
		];

		const summary = computeDraftBackorderItems(draftLines, stock, {
			taxInclusive: false,
			taxRate: 10
		});

		assert.equal(summary.items.length, 2);
		assert.equal(summary.totalFulfillQty, 4);
		assert.equal(summary.totalBackorderQty, 8);
		assert.equal(summary.items[0].sku, 'PARTIAL-FLAT');
		assert.equal(summary.items[0].fulfillQty, 4);
		assert.equal(summary.items[0].backorderQty, 6);
		assert.equal(summary.items[0].buyPrice, 12);
		assert.equal(summary.items[0].discountAmount, 6);
		assert.equal(summary.items[0].appliedDiscount, 6);
		assert.equal(summary.items[0].gross, 120);
		assert.equal(summary.items[0].lineTotal, 114);
		assert.equal(summary.items[0].lineProfit, 42);
		assert.equal(summary.items[0].marginPercent, 36.84);
		assert.equal(summary.items[1].sku, 'ZERO-STOCK');
		assert.equal(summary.items[1].fulfillQty, 0);
		assert.equal(summary.items[1].backorderQty, 2);
		assert.equal(summary.items[1].buyPrice, null);
		assert.equal(summary.items[1].appliedDiscount, 10);
		assert.equal(summary.items[1].gross, 100);
		assert.equal(summary.items[1].lineTotal, 90);
		assert.equal(summary.items[1].lineProfit, null);
		assert.equal(summary.items[1].marginPercent, null);
		assert.equal(summary.productSubtotal, 204);
		assert.equal(summary.taxAmount, 20.4);
		assert.equal(summary.taxRate, 10);
		assert.equal(summary.grandTotal, 224.4);
	});
});

describe('synced Maropost Quote classification and UpdateOrder builders', () => {
	it('triggers quote re-sync only when already synced and either existing or effective status is Quote', () => {
		assert.equal(
			shouldSyncExistingMaropostQuoteOnSave({
				existingStatus: 'Quote',
				effectiveStatus: 'Quote',
				existingMaropostOrderId: '26-0015643'
			}),
			true
		);
		assert.equal(
			shouldSyncExistingMaropostQuoteOnSave({
				existingStatus: 'Quote',
				effectiveStatus: 'Cancelled',
				existingMaropostOrderId: '26-0015643'
			}),
			true
		);
		assert.equal(
			shouldSyncExistingMaropostQuoteOnSave({
				existingStatus: 'Quote',
				effectiveStatus: 'Quote',
				existingMaropostOrderId: ''
			}),
			false
		);
		assert.equal(
			shouldSyncExistingMaropostQuoteOnSave({
				existingStatus: 'Approved',
				effectiveStatus: 'Dispatched',
				existingMaropostOrderId: '26-0015643'
			}),
			false
		);
	});

	it('parses Maropost composite and integer OrderLineIDs safely', () => {
		assert.equal(parseMaropostOrderLineNumericId('26-0015643-0'), 0);
		assert.equal(parseMaropostOrderLineNumericId('26-0015643-12'), 12);
		assert.equal(parseMaropostOrderLineNumericId(4), 4);
		assert.equal(parseMaropostOrderLineNumericId(''), null);
		assert.equal(mapLocalStatusToMaropostOrderStatus('Approved'), 'New');
		assert.equal(mapLocalStatusToMaropostOrderStatus('For Review'), null);
	});

	it('classifies metadata/note/description edits as update_in_place and line/price/shipping edits as replace_quote', () => {
		const remoteOrder = {
			OrderStatus: 'Quote',
			ShippingOption: 'North',
			ShippingTotal: '12.00',
			TaxInclusive: 'False',
			OrderLine: [
				{
					OrderLineID: '26-0015643-3',
					SKU: '140340',
					ProductName: 'Old Product Name',
					Quantity: '1',
					UnitPrice: '25.85000000',
					CostPrice: '12.41000000',
					PercentDiscount: '0.00',
					ProductDiscount: '0.00',
					ItemNotes: 'Old note'
				},
				{
					OrderLineID: '26-0015643-1',
					SKU: '140030',
					ProductName: 'Trojan - 5L',
					Quantity: '2',
					UnitPrice: '24.23000000',
					CostPrice: '11.63000000',
					PercentDiscount: '0.00',
					ProductDiscount: '0.00',
					ItemNotes: '\n'
				}
			]
		};

		const baseLines: SplitSourceOrderLine[] = [
			makeLine({
				id: 1,
				sku: '140030',
				name: 'Trojan - 5L',
				qty: 2,
				unit_price: 24.23,
				buy_price: 11.63,
				discount_type: 'percent',
				discount_percent: 0,
				discount_amount: 0,
				line_note: ''
			}),
			makeLine({
				id: 2,
				sku: '140340',
				name: 'Renamed Product',
				qty: 1,
				unit_price: 25.85,
				buy_price: 12.41,
				discount_type: 'percent',
				discount_percent: 0,
				discount_amount: 0,
				line_note: ''
			})
		];

		// Renaming description and clearing an existing ItemNotes should update in place (using "\n" to clear)
		const metaClassification = classifyMaropostQuoteSyncStrategy({
			localLines: baseLines,
			localShippingOption: 'North',
			localShippingCost: 12,
			localTaxInclusive: false,
			localTaxFreeShipping: false,
			targetLocalStatus: 'Quote',
			remoteOrder
		});
		assert.equal(metaClassification.strategy, 'update_in_place');
		assert.equal(metaClassification.matchedLineUpdates.length, 1);
		assert.deepEqual(metaClassification.matchedLineUpdates[0], {
			orderLineId: 3,
			sku: '140340',
			itemDescription: 'Renamed Product',
			itemNotes: '\n'
		});

		// Changing quantity triggers replace_quote
		const qtyChanged = classifyMaropostQuoteSyncStrategy({
			localLines: [{ ...baseLines[0], qty: 3 }, baseLines[1]],
			localShippingOption: 'North',
			localShippingCost: 12,
			localTaxInclusive: false,
			localTaxFreeShipping: false,
			targetLocalStatus: 'Quote',
			remoteOrder
		});
		assert.equal(qtyChanged.strategy, 'replace_quote');

		// Changing shipping cost triggers replace_quote
		const shippingChanged = classifyMaropostQuoteSyncStrategy({
			localLines: baseLines,
			localShippingOption: 'North',
			localShippingCost: 25,
			localTaxInclusive: false,
			localTaxFreeShipping: false,
			targetLocalStatus: 'Quote',
			remoteOrder
		});
		assert.equal(shippingChanged.strategy, 'replace_quote');

		// Cancelling always updates in place
		const cancelClassification = classifyMaropostQuoteSyncStrategy({
			localLines: [{ ...baseLines[0], qty: 99 }],
			localShippingOption: 'Other',
			localShippingCost: 99,
			localTaxInclusive: true,
			localTaxFreeShipping: true,
			targetLocalStatus: 'Cancelled',
			remoteOrder
		});
		assert.equal(cancelClassification.strategy, 'update_in_place');
	});

	it('builds compliant UpdateOrder, CancelOrder, and superseding AddOrder payloads', () => {
		const updatePayload = buildMaropostUpdateOrderPayload({
			maropostOrderId: '26-0015643',
			orderNumber: 'SO-00006',
			orderStatus: 'Quote',
			email: 'buyer@example.com',
			billingFirstName: 'Alex',
			billingLastName: 'Smith',
			billingCompany: 'Acme Pty Ltd',
			billingStreet1: '10 Main St',
			billingStreet2: null,
			billingCity: 'Sydney',
			billingState: 'NSW',
			billingPostCode: '2000',
			billingCountry: 'Australia',
			billingPhone: '0290001111',
			shippingFirstName: 'Alex',
			shippingLastName: 'Smith',
			shippingCompany: 'Acme Pty Ltd',
			shippingStreet1: '10 Main St',
			shippingStreet2: null,
			shippingCity: 'Sydney',
			shippingState: 'NSW',
			shippingPostCode: '2000',
			shippingCountry: 'Australia',
			shippingPhone: '0290001111',
			purchaseOrderNumber: 'PO-55',
			dateRequired: null,
			salesChannel: 'Control Panel',
			customerInstructions: 'Call on arrival',
			internalNotes: 'Sales App Order: SO-00006',
			matchedLineUpdates: [
				{ orderLineId: 1, sku: '140030', itemNotes: 'Fragile' }
			]
		});

		assert.equal(updatePayload.OrderID, '26-0015643');
		assert.equal(updatePayload.OrderStatus, 'Quote');
		assert.equal(updatePayload.BillCountry, 'AU');
		assert.equal(updatePayload.OrderLine?.[0]?.OrderLineID, 1);
		assert.equal(updatePayload.OrderLine?.[0]?.ItemNotes, 'Fragile');
		assert.equal((updatePayload.OrderLine?.[0] as Record<string, unknown>).Quantity, undefined);
		assert.equal((updatePayload.OrderLine?.[0] as Record<string, unknown>).UnitPrice, undefined);
		assert.equal(updatePayload.InternalOrderNotes, 'Sales App Order: SO-00006');

		const cancelPayload = buildMaropostCancelOrderPayload({
			maropostOrderId: '26-0015643',
			reasonNote: 'Superseded by Maropost Quote 26-0015644',
			existingInternalNotes: 'Sales App Order: SO-00006'
		});
		assert.equal(cancelPayload.OrderID, '26-0015643');
		assert.equal(cancelPayload.OrderStatus, 'Cancelled');
		assert.match(String(cancelPayload.InternalOrderNotes), /Superseded by Maropost Quote 26-0015644/);

		const addPayload = buildMaropostAddOrderPayload({
			orderNumber: 'SO-00006',
			email: 'buyer@example.com',
			billingFirstName: 'Alex',
			billingLastName: 'Smith',
			billingCompany: 'Acme Pty Ltd',
			billingStreet1: '10 Main St',
			billingStreet2: null,
			billingCity: 'Sydney',
			billingState: 'NSW',
			billingPostCode: '2000',
			billingCountry: 'Australia',
			billingPhone: null,
			shippingFirstName: 'Alex',
			shippingLastName: 'Smith',
			shippingCompany: 'Acme Pty Ltd',
			shippingStreet1: '10 Main St',
			shippingStreet2: null,
			shippingCity: 'Sydney',
			shippingState: 'NSW',
			shippingPostCode: '2000',
			shippingCountry: 'Australia',
			shippingPhone: null,
			purchaseOrderNumber: null,
			dateRequired: null,
			salesChannel: 'Control Panel',
			docTemplate: null,
			customerInstructions: null,
			internalNotes: 'Sales App Order: SO-00006',
			supersedesMaropostOrderId: '26-0015643',
			shippingOption: 'North',
			shippingCost: 12,
			taxInclusive: false,
			taxFreeShipping: false,
			lines: [makeLine({ sku: '140030', qty: 3, unit_price: 24.23 })]
		});
		assert.match(
			String((addPayload as Record<string, unknown>).InternalOrderNotes),
			/Supersedes Maropost Quote: 26-0015643/
		);
	});
});
