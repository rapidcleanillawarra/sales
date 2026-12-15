import { countryNameToIso2, iso2ToCountryName } from '#lib/customers/constants.ts';
import {
	ORDER_FIELD_LIMITS,
	type OrderLineDraft,
	type OrderLineStatus,
	type OrderStatus
} from './constants.ts';
import {
	calculateLineGrossProfit,
	calculateLineMetrics,
	calculateOrderTotals,
	parseOptionalNonNegativeNumber,
	roundTo
} from './calculations.ts';
import type { ProductStockInfo } from './product-stock.ts';

export interface SplitSourceOrderLine {
	id: number;
	sort_order: number;
	status: string;
	qty: number;
	bko: number;
	sku: string;
	name: string;
	warehouse: string;
	buy_price: number;
	unit_price: number;
	discount_type: 'percent' | 'amount';
	discount_percent: number;
	discount_amount: number;
	coupon_discount: number;
	line_total: number;
	tax_free: boolean;
	line_note: string | null;
	image_url: string | null;
	ignore_backorder?: boolean;
}

export interface SplitLineAllocation {
	line: SplitSourceOrderLine;
	orderedQty: number;
	availableQty: number | null;
	isVirtual: boolean;
	stockShortageDetected: boolean;
	ignoreBackorder: boolean;
	fulfillQty: number;
	backorderQty: number;
	fulfillLine: SplitSourceOrderLine | null;
	backorderLine: SplitSourceOrderLine | null;
}

export type OrderStockSplitMode = 'full' | 'partial' | 'backorder_only';

export interface OrderStockSplitPlan {
	mode: OrderStockSplitMode;
	allocations: SplitLineAllocation[];
	fulfillLines: SplitSourceOrderLine[];
	backorderLines: SplitSourceOrderLine[];
	totalOrderedQty: number;
	totalFulfillQty: number;
	totalBackorderQty: number;
}

export interface DraftBackorderItem {
	clientKey: string;
	sku: string;
	name: string;
	imageUrl: string | null;
	orderedQty: number;
	availableQty: number;
	fulfillQty: number;
	backorderQty: number;
	unitPrice: number;
	buyPrice: number | null;
	discountType: 'percent' | 'amount';
	discountPercent: number;
	discountAmount: number;
	appliedDiscount: number;
	gross: number;
	lineTotal: number;
	unitProfit: number | null;
	lineProfit: number | null;
	marginPercent: number | null;
	taxFree: boolean;
	lineNote: string;
}

export interface DraftBackorderSummary {
	items: DraftBackorderItem[];
	totalOrderedQty: number;
	totalFulfillQty: number;
	totalBackorderQty: number;
	productSubtotal: number;
	taxAmount: number;
	taxRate: number;
	grandTotal: number;
}

export interface LinkedBackorderSummary {
	id: number;
	orderNumber: string;
	status: string;
	maropostOrderId: string | null;
	taxInclusive: boolean;
	taxRate: number;
	taxAmount: number;
	productSubtotal: number;
	discountSubtotal: number;
	grandTotal: number;
	createdAt: string;
	lines: Array<{
		id: number;
		sku: string;
		name: string;
		qty: number;
		unitPrice: number;
		buyPrice: number | null;
		discountType: 'percent' | 'amount';
		discountPercent: number;
		discountAmount: number;
		couponDiscount: number;
		lineTotal: number;
		taxFree: boolean;
		lineNote: string | null;
		imageUrl: string | null;
	}>;
}

export function computeDraftBackorderItems(
	lines: readonly OrderLineDraft[],
	stockBySku: Record<string, ProductStockInfo>,
	taxConfig: { taxInclusive: boolean; taxRate: number | string }
): DraftBackorderSummary {
	const items: DraftBackorderItem[] = [];
	const metricInputs: Array<{
		qty: number;
		unit_price: number;
		discount_type: 'percent' | 'amount';
		discount_percent: number;
		discount_amount: number;
		coupon_discount: number;
		tax_free: boolean;
	}> = [];
	let totalOrderedQty = 0;
	let totalFulfillQty = 0;
	let totalBackorderQty = 0;

	for (const line of lines) {
		const markedForRemoval =
			line.id !== null &&
			line.qty.trim() === '0' &&
			(line.bko.trim() === '' || line.bko.trim() === '0');
		if (markedForRemoval || !line.from_catalog || line.ignore_backorder) {
			continue;
		}

		const sku = line.sku.trim();
		if (!sku) continue;

		const stock = stockBySku[sku.toLowerCase()] ?? null;
		if (!stock || stock.isVirtual) continue;

		const orderedQty = Math.trunc(Number(line.qty) || 0);
		if (orderedQty <= 0 || orderedQty <= stock.availableQty) {
			continue;
		}

		const fulfillQty = Math.max(0, Math.min(orderedQty, stock.availableQty));
		const backorderQty = orderedQty - fulfillQty;
		if (backorderQty <= 0) continue;

		const unitPrice = Math.max(0, Number(line.unit_price) || 0);
		const discountType = line.discount_type === 'amount' ? 'amount' : 'percent';
		const discountPercent =
			discountType === 'percent' ? Math.max(0, Number(line.discount_percent) || 0) : 0;
		const rawDiscountAmount =
			discountType === 'amount' ? Math.max(0, Number(line.discount_amount) || 0) : 0;
		const fulfillDiscountAmount =
			fulfillQty === orderedQty
				? rawDiscountAmount
				: fulfillQty === 0
					? 0
					: roundTo((rawDiscountAmount * fulfillQty) / orderedQty, 2);
		const backorderDiscountAmount =
			backorderQty === orderedQty
				? rawDiscountAmount
				: roundTo(Math.max(0, rawDiscountAmount - fulfillDiscountAmount), 2);

		const rawCoupon = Math.max(0, Number(line.coupon_discount) || 0);
		const fulfillCoupon =
			fulfillQty === orderedQty
				? rawCoupon
				: fulfillQty === 0
					? 0
					: roundTo((rawCoupon * fulfillQty) / orderedQty, 2);
		const backorderCoupon =
			backorderQty === orderedQty
				? rawCoupon
				: roundTo(Math.max(0, rawCoupon - fulfillCoupon), 2);

		const buyPrice = parseOptionalNonNegativeNumber(line.buy_price);

		const metrics = calculateLineMetrics({
			qty: backorderQty,
			unit_price: unitPrice,
			discount_type: discountType,
			discount_percent: discountPercent,
			discount_amount: backorderDiscountAmount,
			coupon_discount: backorderCoupon,
			tax_free: Boolean(line.tax_free)
		});
		const profitMetrics = calculateLineGrossProfit({
			qty: backorderQty,
			unit_price: unitPrice,
			discount_type: discountType,
			discount_percent: metrics.discountPercent,
			discount_amount: metrics.discountAmount,
			buy_price: buyPrice
		});

		metricInputs.push({
			qty: backorderQty,
			unit_price: unitPrice,
			discount_type: discountType,
			discount_percent: metrics.discountPercent,
			discount_amount: metrics.discountAmount,
			coupon_discount: metrics.couponDiscount,
			tax_free: Boolean(line.tax_free)
		});

		totalOrderedQty += orderedQty;
		totalFulfillQty += fulfillQty;
		totalBackorderQty += backorderQty;

		items.push({
			clientKey: line.clientKey,
			sku,
			name: line.name.trim() || sku,
			imageUrl: line.image_url ?? null,
			orderedQty,
			availableQty: stock.availableQty,
			fulfillQty,
			backorderQty,
			unitPrice,
			buyPrice,
			discountType,
			discountPercent: metrics.discountPercent,
			discountAmount: metrics.discountAmount,
			appliedDiscount: metrics.appliedDiscount,
			gross: metrics.gross,
			lineTotal: metrics.lineTotal,
			unitProfit: profitMetrics.unitProfit,
			lineProfit: profitMetrics.lineProfit,
			marginPercent: profitMetrics.marginPercent,
			taxFree: Boolean(line.tax_free),
			lineNote: line.line_note.trim()
		});
	}

	const totals = calculateOrderTotals(metricInputs, {
		taxInclusive: taxConfig.taxInclusive,
		taxRate: taxConfig.taxRate,
		shippingCost: 0,
		shippingDiscountAmount: 0,
		taxFreeShipping: true,
		surchargePercent: 0,
		amountPaid: 0
	});

	return {
		items,
		totalOrderedQty,
		totalFulfillQty,
		totalBackorderQty,
		productSubtotal: roundTo(totals.productSubtotal - totals.discountSubtotal, 2),
		taxAmount: roundTo(totals.taxAmount, 2),
		taxRate: totals.taxRate,
		grandTotal: roundTo(totals.grandTotal, 2)
	};
}

export interface MaropostOrderSplitPricingConfig {
	taxInclusive: boolean;
	taxRate: number;
	shippingCost: number;
	shippingDiscountAmount: number;
	taxFreeShipping: boolean;
	surchargePercent: number;
	amountPaid: number;
}

export interface MaropostOrderSplitPreview {
	orderId: number;
	orderNumber: string;
	status: string;
	customerUsername: string | null;
	billingEmail: string;
	mode: OrderStockSplitMode;
	hasZeroInStock: boolean;
	allocations: SplitLineAllocation[];
	fulfillProductSubtotal: number;
	fulfillShippingCost: number;
	fulfillGrandTotal: number;
	backorderProductSubtotal: number;
	backorderGrandTotal: number;
	totalOrderedQty: number;
	totalFulfillQty: number;
	totalBackorderQty: number;
	pricingConfig: MaropostOrderSplitPricingConfig;
	stockBySku: Record<string, ProductStockInfo>;
}

const SUBMITTABLE_ORDER_STATUSES = new Set([
	'Quote Ready',
	'Quote',
	'Quote Sent',
	'Quote Adjustment',
	'Approved',
	'Backorder',
	'Pending',
	'New'
]);

export const MAROPOST_QUOTE_SYNC_STATUSES = [
	'Quote',
	'Quote Sent',
	'Quote Adjustment'
] as const;

const MAROPOST_QUOTE_SYNC_STATUS_SET = new Set<string>(MAROPOST_QUOTE_SYNC_STATUSES);

export function isMaropostQuoteSyncStatus(status: string): boolean {
	return MAROPOST_QUOTE_SYNC_STATUS_SET.has(status.trim());
}

export function canSubmitOrderToMaropost(params: {
	status: string;
	maropostOrderId: string | null | undefined;
}): boolean {
	if (typeof params.maropostOrderId === 'string' && params.maropostOrderId.trim().length > 0) {
		return false;
	}
	return SUBMITTABLE_ORDER_STATUSES.has(params.status.trim());
}

export function canConvertMaropostQuoteToNewOrder(params: {
	status: string;
	maropostOrderId: string | null | undefined;
}): boolean {
	return (
		typeof params.maropostOrderId === 'string' &&
		params.maropostOrderId.trim().length > 0 &&
		isMaropostQuoteSyncStatus(params.status)
	);
}

export const MAROPOST_SOURCE_OF_TRUTH_STATUSES = new Set<OrderStatus>([
	'New',
	'Pending',
	'Pick',
	'Pack',
	'Dispatched',
	'Completed',
	'Cancelled'
]);

export function isOrderMaropostSourceOfTruth(params: {
	status: string;
	maropostOrderId: string | null | undefined;
}): boolean {
	return (
		typeof params.maropostOrderId === 'string' &&
		params.maropostOrderId.trim().length > 0 &&
		MAROPOST_SOURCE_OF_TRUTH_STATUSES.has(params.status.trim() as OrderStatus)
	);
}

const MAROPOST_TO_LOCAL_STATUS_MAP: Record<string, OrderStatus> = {
	new: 'New',
	pick: 'Pick',
	pack: 'Pack',
	dispatched: 'Dispatched',
	completed: 'Completed',
	cancelled: 'Cancelled',
	canceled: 'Cancelled',
	quote: 'Quote',
	'on hold': 'Pending',
	pending: 'Pending',
	'pending pickup': 'Pending',
	'pending dispatch': 'Pending',
	uncommitted: 'Pending',
	'new backorder': 'Pending',
	'backorder approved': 'Pending'
};

export function mapMaropostOrderStatusToLocalStatus(
	remoteStatus: string | null | undefined,
	fallbackStatus: OrderStatus = 'New'
): OrderStatus {
	const normalized = (remoteStatus ?? '').trim().toLowerCase();
	if (!normalized) return fallbackStatus;
	return MAROPOST_TO_LOCAL_STATUS_MAP[normalized] ?? fallbackStatus;
}

export function extractRemoteMaropostStatusFromResponse(maropostResponse: unknown): string | null {
	if (!maropostResponse || typeof maropostResponse !== 'object' || Array.isArray(maropostResponse)) {
		return null;
	}
	const orderField = (maropostResponse as { Order?: unknown }).Order;
	const firstOrder = Array.isArray(orderField) ? orderField[0] : orderField;
	if (!firstOrder || typeof firstOrder !== 'object' || Array.isArray(firstOrder)) {
		return null;
	}
	const rawStatus = (firstOrder as { OrderStatus?: unknown }).OrderStatus;
	if (typeof rawStatus !== 'string') return null;
	const trimmed = rawStatus.trim();
	return trimmed || null;
}

export function isMaropostCustomerNotFoundMessage(text: string): boolean {
	return /customer\s+does\s+not\s+exist|customer\s+not\s+found|username(?:\s+\S+)?\s+does\s+not\s+exist/i.test(
		text
	);
}

export function shouldCreateMaropostOrderOnSave(_params: {
	effectiveStatus: string;
	existingMaropostOrderId: string | null | undefined;
}): boolean {
	// Maropost Quote/Order creation is triggered manually after customer approval
	// (or manually on Quote Ready / Quote) rather than auto-pushed on Quote Ready save.
	void _params;
	return false;
}

export function shouldSyncExistingMaropostQuoteOnSave(params: {
	existingStatus: string;
	effectiveStatus: string;
	existingMaropostOrderId: string | null | undefined;
}): boolean {
	if (
		typeof params.existingMaropostOrderId !== 'string' ||
		params.existingMaropostOrderId.trim().length === 0
	) {
		return false;
	}
	return (
		isMaropostQuoteSyncStatus(params.existingStatus) ||
		isMaropostQuoteSyncStatus(params.effectiveStatus)
	);
}

const LOCAL_TO_MAROPOST_STATUS_MAP: Record<string, string> = {
	Quote: 'Quote',
	'Quote Ready': 'Quote',
	'Quote Sent': 'Quote',
	'Quote Adjustment': 'Quote',
	Cancelled: 'Cancelled',
	New: 'New',
	Approved: 'New',
	Pick: 'Pick',
	Pack: 'Pack',
	Dispatched: 'Dispatched',
	Completed: 'Dispatched',
	Pending: 'On Hold'
};

export function mapLocalStatusToMaropostOrderStatus(localStatus: string): string | null {
	return LOCAL_TO_MAROPOST_STATUS_MAP[localStatus.trim()] ?? null;
}

export function parseMaropostOrderLineNumericId(
	orderLineId: string | number | null | undefined
): number | null {
	if (typeof orderLineId === 'number') {
		return Number.isInteger(orderLineId) && orderLineId >= 0 ? orderLineId : null;
	}
	if (typeof orderLineId !== 'string') return null;
	const trimmed = orderLineId.trim();
	if (!trimmed) return null;
	if (/^\d+$/.test(trimmed)) {
		return Number.parseInt(trimmed, 10);
	}
	const suffixMatch = /-(\d+)$/.exec(trimmed);
	return suffixMatch ? Number.parseInt(suffixMatch[1], 10) : null;
}

export interface RemoteMaropostOrderLineLike {
	OrderLineID?: string;
	SKU?: string;
	ProductName?: string;
	Quantity?: string | number;
	UnitPrice?: string | number;
	CostPrice?: string | number;
	PercentDiscount?: string | number;
	ProductDiscount?: string | number;
	ItemNotes?: string;
}

export interface RemoteMaropostOrderLike {
	OrderStatus?: string;
	ShippingOption?: string;
	ShippingTotal?: string | number;
	TaxInclusive?: string | boolean;
	InternalOrderNotes?: string;
	OrderLine?: RemoteMaropostOrderLineLike[];
}

export interface MatchedQuoteLineUpdate {
	orderLineId: number | null;
	sku: string;
	itemDescription?: string;
	itemNotes?: string;
}

export interface QuoteSyncClassification {
	strategy: 'update_in_place' | 'replace_quote';
	reasons: string[];
	matchedLineUpdates: MatchedQuoteLineUpdate[];
}

function parseMaropostBool(value: unknown): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'string') return value.trim().toLowerCase() === 'true';
	return Boolean(value);
}

/**
 * Classifies whether a synced Quote edit can run via in-place `UpdateOrder`
 * or requires replacing the Maropost Quote (`AddOrder` + cancel old Quote).
 */
export function classifyMaropostQuoteSyncStrategy(params: {
	localLines: readonly SplitSourceOrderLine[];
	localShippingOption: string | null;
	localShippingCost: number;
	localTaxInclusive: boolean;
	localTaxFreeShipping: boolean;
	targetLocalStatus: string;
	remoteOrder: RemoteMaropostOrderLike;
	lastAddOrderPayload?: Record<string, unknown> | null;
}): QuoteSyncClassification {
	if (params.targetLocalStatus.trim() === 'Cancelled') {
		return {
			strategy: 'update_in_place',
			reasons: ['Order cancelled'],
			matchedLineUpdates: []
		};
	}

	const reasons: string[] = [];
	const payload = params.lastAddOrderPayload ?? null;

	const remoteShippingOption = (params.remoteOrder.ShippingOption ?? '').trim().toLowerCase();
	const localShippingOption = (params.localShippingOption ?? '').trim().toLowerCase();
	if (localShippingOption !== remoteShippingOption) {
		reasons.push('Shipping option changed');
	}

	const remoteShippingCost = roundTo(Number(params.remoteOrder.ShippingTotal ?? 0) || 0, 2);
	const localShippingCost = roundTo(Math.max(0, Number(params.localShippingCost) || 0), 2);
	if (localShippingCost !== remoteShippingCost) {
		reasons.push('Shipping cost changed');
	}

	const remoteTaxInclusive = parseMaropostBool(params.remoteOrder.TaxInclusive);
	if (Boolean(params.localTaxInclusive) !== remoteTaxInclusive) {
		reasons.push('Tax inclusive setting changed');
	}

	if (payload && typeof payload.TaxFreeShipping === 'boolean') {
		if (Boolean(params.localTaxFreeShipping) !== payload.TaxFreeShipping) {
			reasons.push('Tax-free shipping setting changed');
		}
	}

	const activeLocalLines = params.localLines.filter((line) => line.qty > 0);
	const remoteLines = params.remoteOrder.OrderLine ?? [];
	const snapshotLines = Array.isArray(payload?.OrderLine)
		? (payload.OrderLine as Array<Record<string, unknown>>)
		: [];

	if (activeLocalLines.length !== remoteLines.length) {
		reasons.push('Order line count changed');
		return {
			strategy: 'replace_quote',
			reasons,
			matchedLineUpdates: []
		};
	}

	const usedRemoteIndices = new Set<number>();
	const usedSnapshotIndices = new Set<number>();
	const matchedLineUpdates: MatchedQuoteLineUpdate[] = [];

	for (const localLine of activeLocalLines) {
		const localSku = localLine.sku.trim().toLowerCase();
		const localQty = Math.max(0, Math.trunc(localLine.qty));
		const localUnitPrice = roundTo(localLine.unit_price, 2);
		const localBuyPrice = roundTo(Math.max(0, localLine.buy_price), 2);
		const localDiscountType = localLine.discount_type === 'amount' ? 'amount' : 'percent';
		const localDiscountVal = roundTo(
			Math.max(
				0,
				localDiscountType === 'percent' ? localLine.discount_percent : localLine.discount_amount
			),
			2
		);

		let matchedRemoteIdx = -1;
		for (let i = 0; i < remoteLines.length; i++) {
			if (usedRemoteIndices.has(i)) continue;
			const r = remoteLines[i];
			const rSku = (r.SKU ?? '').trim().toLowerCase();
			const rQty = Math.trunc(Number(r.Quantity ?? 0) || 0);
			const rUnitPrice = roundTo(Number(r.UnitPrice ?? 0) || 0, 2);
			if (rSku !== localSku || rQty !== localQty || rUnitPrice !== localUnitPrice) {
				continue;
			}

			const rPercentDiscount = roundTo(Number(r.PercentDiscount ?? 0) || 0, 2);
			const rProductDiscount = roundTo(Number(r.ProductDiscount ?? 0) || 0, 2);
			if (localDiscountType === 'percent') {
				if (rPercentDiscount !== localDiscountVal) continue;
				if (localDiscountVal === 0 && rProductDiscount !== 0) continue;
			} else {
				if (rProductDiscount !== localDiscountVal) continue;
				if (localDiscountVal === 0 && rPercentDiscount !== 0) continue;
			}

			const rCostPrice = roundTo(Number(r.CostPrice ?? 0) || 0, 2);
			if (localBuyPrice > 0 && rCostPrice !== localBuyPrice) {
				continue;
			}

			matchedRemoteIdx = i;
			break;
		}

		if (matchedRemoteIdx === -1) {
			reasons.push(`Line ${localLine.sku.trim()} added, removed, or financially modified`);
			continue;
		}
		usedRemoteIndices.add(matchedRemoteIdx);
		const remoteLine = remoteLines[matchedRemoteIdx];

		if (snapshotLines.length > 0) {
			const snapIdx = snapshotLines.findIndex((s, idx) => {
				if (usedSnapshotIndices.has(idx)) return false;
				const sSku = String(s.SKU ?? '').trim().toLowerCase();
				const sQty = Math.trunc(Number(s.Quantity ?? 0) || 0);
				const sUnitPrice = roundTo(Number(s.UnitPrice ?? 0) || 0, 2);
				return sSku === localSku && sQty === localQty && sUnitPrice === localUnitPrice;
			});
			if (snapIdx !== -1) {
				usedSnapshotIndices.add(snapIdx);
				const snapLine = snapshotLines[snapIdx];
				if (typeof snapLine.TaxFree === 'boolean' && Boolean(localLine.tax_free) !== snapLine.TaxFree) {
					reasons.push(`Tax-free flag changed on ${localLine.sku.trim()}`);
				}
				const snapCost = roundTo(Number(snapLine.UnitCost ?? 0) || 0, 2);
				if (localBuyPrice === 0 && snapCost > 0) {
					reasons.push(`Buy price cleared on ${localLine.sku.trim()}`);
				}
			}
		}

		const nextDesc = localLine.name.trim().slice(0, 255);
		const prevDesc = (remoteLine.ProductName ?? '').trim().slice(0, 255);
		const nextNotes = (localLine.line_note ?? '').trim().slice(0, 255);
		const prevNotes = (remoteLine.ItemNotes ?? '').trim().slice(0, 255);

		if (nextDesc !== prevDesc || nextNotes !== prevNotes) {
			const updateEntry: MatchedQuoteLineUpdate = {
				orderLineId: parseMaropostOrderLineNumericId(remoteLine.OrderLineID),
				sku: localLine.sku.trim().slice(0, 25)
			};
			if (nextDesc !== prevDesc && nextDesc) {
				updateEntry.itemDescription = nextDesc;
			}
			if (nextNotes !== prevNotes) {
				// Maropost ignores empty string on UpdateOrder ItemNotes; "\n" clears blank notes.
				updateEntry.itemNotes = nextNotes || '\n';
			}
			if (updateEntry.itemDescription !== undefined || updateEntry.itemNotes !== undefined) {
				matchedLineUpdates.push(updateEntry);
			}
		}
	}

	if (reasons.length > 0) {
		return {
			strategy: 'replace_quote',
			reasons,
			matchedLineUpdates: []
		};
	}

	return {
		strategy: 'update_in_place',
		reasons: [],
		matchedLineUpdates
	};
}

function buildSplitLineVariant(params: {
	source: SplitSourceOrderLine;
	qty: number;
	status: 'New' | 'Backorder';
	discountAmount: number;
	couponDiscount: number;
	sortOrder: number;
}): SplitSourceOrderLine {
	const discountPercent = params.source.discount_type === 'percent' ? params.source.discount_percent : 0;
	const discountAmount = params.source.discount_type === 'amount' ? params.discountAmount : 0;
	const metrics = calculateLineMetrics({
		qty: params.qty,
		unit_price: params.source.unit_price,
		discount_type: params.source.discount_type,
		discount_percent: discountPercent,
		discount_amount: discountAmount,
		coupon_discount: params.couponDiscount,
		tax_free: params.source.tax_free
	});

	return {
		...params.source,
		sort_order: params.sortOrder,
		status: params.status,
		qty: params.qty,
		bko: 0,
		discount_percent: metrics.discountPercent,
		discount_amount: metrics.discountAmount,
		coupon_discount: metrics.couponDiscount,
		line_total: metrics.lineTotal
	};
}

export function computeOrderStockSplit(
	lines: readonly SplitSourceOrderLine[],
	stockBySku: Record<string, ProductStockInfo>
): OrderStockSplitPlan {
	const allocations: SplitLineAllocation[] = [];
	const fulfillLines: SplitSourceOrderLine[] = [];
	const backorderLines: SplitSourceOrderLine[] = [];
	let totalOrderedQty = 0;
	let totalFulfillQty = 0;
	let totalBackorderQty = 0;

	for (const line of lines) {
		const orderedQty = Math.max(0, Math.trunc(Number(line.qty) || 0));
		if (orderedQty <= 0) continue;

		totalOrderedQty += orderedQty;

		const stock = stockBySku[line.sku.trim().toLowerCase()] ?? null;
		const isVirtual = Boolean(stock?.isVirtual);
		const availableQty = stock ? stock.availableQty : null;
		const stockShortageDetected = !isVirtual && (stock === null || orderedQty > stock.availableQty);
		const ignoreBackorder = Boolean(line.ignore_backorder);

		let fulfillQty = 0;
		if (isVirtual || ignoreBackorder) {
			fulfillQty = orderedQty;
		} else if (stock) {
			fulfillQty = Math.max(0, Math.min(orderedQty, stock.availableQty));
		}

		const backorderQty = orderedQty - fulfillQty;
		totalFulfillQty += fulfillQty;
		totalBackorderQty += backorderQty;

		let fulfillDiscountAmount = 0;
		let backorderDiscountAmount = 0;
		if (line.discount_type === 'amount' && line.discount_amount > 0) {
			fulfillDiscountAmount =
				fulfillQty === orderedQty
					? line.discount_amount
					: fulfillQty === 0
						? 0
						: roundTo((line.discount_amount * fulfillQty) / orderedQty, 2);
			backorderDiscountAmount =
				backorderQty === orderedQty
					? line.discount_amount
					: backorderQty === 0
						? 0
						: roundTo(Math.max(0, line.discount_amount - fulfillDiscountAmount), 2);
		}

		let fulfillCoupon = 0;
		let backorderCoupon = 0;
		if (line.coupon_discount > 0) {
			fulfillCoupon =
				fulfillQty === orderedQty
					? line.coupon_discount
					: fulfillQty === 0
						? 0
						: roundTo((line.coupon_discount * fulfillQty) / orderedQty, 2);
			backorderCoupon =
				backorderQty === orderedQty
					? line.coupon_discount
					: backorderQty === 0
						? 0
						: roundTo(Math.max(0, line.coupon_discount - fulfillCoupon), 2);
		}

		const fulfillLine =
			fulfillQty > 0
				? buildSplitLineVariant({
						source: line,
						qty: fulfillQty,
						status: 'New',
						discountAmount: fulfillDiscountAmount,
						couponDiscount: fulfillCoupon,
						sortOrder: fulfillLines.length
					})
				: null;

		const backorderLine =
			backorderQty > 0
				? buildSplitLineVariant({
						source: line,
						qty: backorderQty,
						status: 'Backorder',
						discountAmount: backorderDiscountAmount,
						couponDiscount: backorderCoupon,
						sortOrder: backorderLines.length
					})
				: null;

		if (fulfillLine) fulfillLines.push(fulfillLine);
		if (backorderLine) backorderLines.push(backorderLine);

		allocations.push({
			line,
			orderedQty,
			availableQty,
			isVirtual,
			stockShortageDetected,
			ignoreBackorder,
			fulfillQty,
			backorderQty,
			fulfillLine,
			backorderLine
		});
	}

	const mode: OrderStockSplitMode =
		fulfillLines.length === 0
			? 'backorder_only'
			: backorderLines.length === 0
				? 'full'
				: 'partial';

	return {
		mode,
		allocations,
		fulfillLines,
		backorderLines,
		totalOrderedQty,
		totalFulfillQty,
		totalBackorderQty
	};
}

export function recomputeMaropostSplitPreview(
	preview: MaropostOrderSplitPreview,
	ignoreBackorderLineIds: Iterable<number>
): MaropostOrderSplitPreview {
	const ignoreSet = new Set(ignoreBackorderLineIds);
	const updatedLines = preview.allocations.map((alloc) => ({
		...alloc.line,
		ignore_backorder: ignoreSet.has(alloc.line.id)
	}));

	const split = computeOrderStockSplit(updatedLines, preview.stockBySku);
	const fulfillTotals = calculateOrderTotals(split.fulfillLines, preview.pricingConfig);
	const backorderTotals = calculateOrderTotals(split.backorderLines, {
		taxInclusive: preview.pricingConfig.taxInclusive,
		taxRate: preview.pricingConfig.taxRate,
		shippingCost: 0,
		shippingDiscountAmount: 0,
		taxFreeShipping: true,
		surchargePercent: preview.pricingConfig.surchargePercent,
		amountPaid: 0
	});

	return {
		...preview,
		mode: split.mode,
		hasZeroInStock: split.fulfillLines.length === 0,
		allocations: split.allocations,
		fulfillProductSubtotal: roundTo(fulfillTotals.productSubtotal, 2),
		fulfillShippingCost: roundTo(fulfillTotals.shippingSubtotal, 2),
		fulfillGrandTotal: roundTo(fulfillTotals.grandTotal, 2),
		backorderProductSubtotal: roundTo(backorderTotals.productSubtotal, 2),
		backorderGrandTotal: roundTo(backorderTotals.grandTotal, 2),
		totalOrderedQty: split.totalOrderedQty,
		totalFulfillQty: split.totalFulfillQty,
		totalBackorderQty: split.totalBackorderQty
	};
}

export function buildNextBackorderNumber(
	rootOrderNumber: string,
	existingSiblingNumbers: readonly string[]
): string {
	const rawBase = rootOrderNumber.trim().replace(/-B\d+$/i, '') || 'ORDER';
	let maxIndex = 0;

	for (const candidate of [rootOrderNumber, ...existingSiblingNumbers]) {
		const trimmed = candidate.trim();
		const match = /-B(\d+)$/i.exec(trimmed);
		if (match) {
			const parsed = Number.parseInt(match[1], 10);
			if (Number.isFinite(parsed) && parsed > maxIndex) {
				maxIndex = parsed;
			}
		}
	}

	const suffix = `-B${maxIndex + 1}`;
	const maxBaseLen = Math.max(1, 15 - suffix.length);
	return `${rawBase.slice(0, maxBaseLen)}${suffix}`;
}

function fullContactName(first: string | null | undefined, last: string | null | undefined): string {
	return [first?.trim(), last?.trim()].filter(Boolean).join(' ').trim();
}

export interface MaropostOrderHeaderBuildParams {
	orderNumber: string;
	rootOrderNumber?: string | null;
	email: string | null;
	billingFirstName: string | null;
	billingLastName: string | null;
	billingCompany: string | null;
	billingStreet1: string | null;
	billingStreet2: string | null;
	billingCity: string | null;
	billingState: string | null;
	billingPostCode: string | null;
	billingCountry: string | null;
	billingPhone: string | null;
	shippingFirstName: string | null;
	shippingLastName: string | null;
	shippingCompany: string | null;
	shippingStreet1: string | null;
	shippingStreet2: string | null;
	shippingCity: string | null;
	shippingState: string | null;
	shippingPostCode: string | null;
	shippingCountry: string | null;
	shippingPhone: string | null;
	purchaseOrderNumber: string | null;
	dateRequired: string | null;
	salesChannel: string | null;
	customerInstructions: string | null;
	internalNotes: string | null;
	supersedesMaropostOrderId?: string | null;
}

function buildOrderHeaderContactFields(params: MaropostOrderHeaderBuildParams) {
	const localOrderNumber = params.orderNumber.trim();
	const email = (params.email ?? '').trim().slice(0, 250);
	const billName = fullContactName(params.billingFirstName, params.billingLastName);
	const shipName = fullContactName(params.shippingFirstName, params.shippingLastName);

	const billCompany = (params.billingCompany?.trim() || billName || 'Customer').slice(0, 50);
	const shipCompany = (
		params.shippingCompany?.trim() ||
		shipName ||
		billCompany
	).slice(0, 50);

	const billCountry = countryNameToIso2(params.billingCountry) || 'AU';
	const shipCountry = countryNameToIso2(params.shippingCountry) || billCountry;

	const isChildBackorder = Boolean(
		params.rootOrderNumber &&
			params.rootOrderNumber.trim().toLowerCase() !== localOrderNumber.toLowerCase()
	);
	const rootOrderRef = params.rootOrderNumber?.trim() || localOrderNumber;
	const existingInternalNotes = params.internalNotes?.trim() || '';
	const referenceNote = isChildBackorder
		? `Backorder split from ${rootOrderRef} (${localOrderNumber})`
		: localOrderNumber
			? `Sales App Order: ${localOrderNumber}`
			: '';
	const supersedesId = params.supersedesMaropostOrderId?.trim() || '';
	const supersedesNote = supersedesId ? `Supersedes Maropost Quote: ${supersedesId}` : '';

	const noteParts: string[] = [];
	if (existingInternalNotes) noteParts.push(existingInternalNotes);
	if (referenceNote && !existingInternalNotes.includes(referenceNote)) {
		noteParts.push(referenceNote);
	}
	if (supersedesNote && !existingInternalNotes.includes(supersedesNote)) {
		noteParts.push(supersedesNote);
	}
	const combinedInternalNotes = noteParts.join('\n');

	const optionalFields: Record<string, unknown> = {};
	const setOptionalText = (key: string, value: string | null | undefined, maxLen?: number) => {
		const trimmed = value?.trim() ?? '';
		if (!trimmed) return;
		optionalFields[key] = maxLen ? trimmed.slice(0, maxLen) : trimmed;
	};

	setOptionalText('BillFirstName', params.billingFirstName, 50);
	setOptionalText('BillLastName', params.billingLastName, 50);
	setOptionalText('BillStreet1', params.billingStreet1, 50);
	setOptionalText('BillStreet2', params.billingStreet2, 50);
	setOptionalText('BillCity', params.billingCity, 50);
	setOptionalText('BillState', params.billingState, 50);
	setOptionalText('BillPostCode', params.billingPostCode, 15);
	setOptionalText('BillContactPhone', params.billingPhone, 30);

	setOptionalText('ShipFirstName', params.shippingFirstName, 50);
	setOptionalText('ShipLastName', params.shippingLastName, 50);
	setOptionalText('ShipStreet1', params.shippingStreet1, 50);
	setOptionalText('ShipStreet2', params.shippingStreet2, 50);
	setOptionalText('ShipCity', params.shippingCity, 50);
	setOptionalText('ShipState', params.shippingState, 50);
	setOptionalText('ShipPostCode', params.shippingPostCode, 15);
	setOptionalText('ShipContactPhone', params.shippingPhone, 30);

	setOptionalText('PurchaseOrderNumber', params.purchaseOrderNumber, 50);
	setOptionalText('DateRequired', params.dateRequired);
	setOptionalText('SalesChannel', params.salesChannel, 15);
	setOptionalText('ShipInstructions', params.customerInstructions);
	setOptionalText('InternalOrderNotes', combinedInternalNotes);
	setOptionalText('CustomerRef1', isChildBackorder ? rootOrderRef : localOrderNumber, 50);

	return {
		email,
		billCompany,
		billCountry,
		shipCompany,
		shipCountry,
		optionalFields,
		setOptionalText
	};
}

export function buildMaropostAddOrderPayload(
	params: MaropostOrderHeaderBuildParams & {
		customerUsername?: string | null;
		docTemplate: string | null;
		shippingOption: string | null;
		shippingCost: number;
		taxInclusive: boolean;
		taxFreeShipping: boolean;
		orderStatus?: string;
		lines: readonly SplitSourceOrderLine[];
	}
) {
	const header = buildOrderHeaderContactFields(params);
	header.setOptionalText('Username', params.customerUsername, 25);
	header.setOptionalText('DocumentTemplate', params.docTemplate, 50);
	header.setOptionalText('ShippingMethod', params.shippingOption, 50);

	const orderLines = params.lines.map((line) => {
		const entry: {
			SKU: string;
			Quantity: number;
			UnitPrice: number;
			UnitCost?: number;
			TaxFree: boolean;
			ItemDescription?: string;
			ItemNotes?: string;
			DiscountPercent?: number;
			DiscountAmount?: number;
		} = {
			SKU: line.sku.trim().slice(0, 25),
			Quantity: Math.max(1, Math.trunc(line.qty)),
			UnitPrice: roundTo(line.unit_price, 4),
			TaxFree: Boolean(line.tax_free)
		};

		if (line.buy_price > 0) {
			entry.UnitCost = roundTo(line.buy_price, 4);
		}
		const desc = line.name.trim().slice(0, 255);
		if (desc) {
			entry.ItemDescription = desc;
		}
		const notes = line.line_note?.trim().slice(0, 255);
		if (notes) {
			entry.ItemNotes = notes;
		}
		if (line.discount_type === 'percent' && line.discount_percent > 0) {
			entry.DiscountPercent = roundTo(line.discount_percent, 2);
		} else if (line.discount_type === 'amount' && line.discount_amount > 0) {
			entry.DiscountAmount = roundTo(line.discount_amount, 2);
		}

		return entry;
	});

	return {
		OrderType: 'sales' as const,
		OrderStatus: (params.orderStatus?.trim() || 'New') as string,
		Email: header.email,
		BillCompany: header.billCompany,
		BillCountry: header.billCountry,
		ShipCompany: header.shipCompany,
		ShipCountry: header.shipCountry,
		TaxInclusive: Boolean(params.taxInclusive),
		TaxFreeShipping: Boolean(params.taxFreeShipping),
		ShippingCost: roundTo(Math.max(0, params.shippingCost), 2),
		...header.optionalFields,
		OrderLine: orderLines
	};
}

export interface MaropostQuoteUpdateLinePayload {
	OrderLineID?: number;
	SKU: string;
	ItemDescription?: string;
	ItemNotes?: string;
}

export interface MaropostQuoteUpdatePayload {
	OrderID: string;
	OrderStatus?: string;
	Email?: string;
	BillCompany?: string;
	BillCountry?: string;
	ShipCompany?: string;
	ShipCountry?: string;
	OrderLine?: MaropostQuoteUpdateLinePayload[];
	[key: string]: unknown;
}

export function buildMaropostUpdateOrderPayload(
	params: MaropostOrderHeaderBuildParams & {
		maropostOrderId: string;
		orderStatus?: string | null;
		matchedLineUpdates?: readonly MatchedQuoteLineUpdate[];
	}
): MaropostQuoteUpdatePayload {
	const header = buildOrderHeaderContactFields(params);

	const payload: MaropostQuoteUpdatePayload = {
		OrderID: params.maropostOrderId.trim().slice(0, 15),
		OrderStatus: params.orderStatus?.trim() || 'Quote',
		Email: header.email,
		BillCompany: header.billCompany,
		BillCountry: header.billCountry,
		ShipCompany: header.shipCompany,
		ShipCountry: header.shipCountry,
		...header.optionalFields
	};

	const lineEntries: MaropostQuoteUpdateLinePayload[] = [];
	for (const item of params.matchedLineUpdates ?? []) {
		const entry: MaropostQuoteUpdateLinePayload = {
			SKU: item.sku.trim().slice(0, 25)
		};
		if (item.orderLineId !== null) {
			entry.OrderLineID = item.orderLineId;
		}
		if (item.itemDescription !== undefined) {
			entry.ItemDescription = item.itemDescription.slice(0, 255);
		}
		if (item.itemNotes !== undefined) {
			entry.ItemNotes = item.itemNotes.slice(0, 255);
		}
		lineEntries.push(entry);
	}

	if (lineEntries.length > 0) {
		payload.OrderLine = lineEntries;
	}

	return payload;
}

export function buildMaropostCancelOrderPayload(params: {
	maropostOrderId: string;
	reasonNote: string;
	existingInternalNotes?: string | null;
}): {
	OrderID: string;
	OrderStatus: 'Cancelled';
	InternalOrderNotes?: string;
} {
	const existing = params.existingInternalNotes?.trim() || '';
	const reason = params.reasonNote.trim();
	const combinedNotes = [existing, reason && !existing.includes(reason) ? reason : '']
		.filter(Boolean)
		.join('\n');

	return {
		OrderID: params.maropostOrderId.trim().slice(0, 15),
		OrderStatus: 'Cancelled',
		...(combinedNotes ? { InternalOrderNotes: combinedNotes } : {})
	};
}

export function buildMaropostChangeOrderStatusPayload(params: {
	maropostOrderId: string;
	orderStatus: string;
}): {
	OrderID: string;
	OrderStatus: string;
} {
	return {
		OrderID: params.maropostOrderId.trim().slice(0, 15),
		OrderStatus: params.orderStatus.trim()
	};
}

export interface RemoteMaropostFullOrderLineLike extends RemoteMaropostOrderLineLike {
	BackorderQuantity?: string | number;
	CouponDiscount?: string | number;
	TaxFree?: string | boolean;
	WarehouseName?: string;
}

export interface RemoteMaropostOrderAddressLike {
	BillFirstName?: string;
	BillLastName?: string;
	BillCompany?: string;
	BillStreet1?: string;
	BillStreet2?: string;
	BillStreetLine1?: string;
	BillStreetLine2?: string;
	BillCity?: string;
	BillState?: string;
	BillPostCode?: string;
	BillCountry?: string;
	BillContactPhone?: string;
	BillPhone?: string;
	BillFax?: string;
	ShipFirstName?: string;
	ShipLastName?: string;
	ShipCompany?: string;
	ShipStreet1?: string;
	ShipStreet2?: string;
	ShipStreetLine1?: string;
	ShipStreetLine2?: string;
	ShipCity?: string;
	ShipState?: string;
	ShipPostCode?: string;
	ShipCountry?: string;
	ShipContactPhone?: string;
	ShipPhone?: string;
	ShipFax?: string;
	[key: string]: unknown;
}

export interface RemoteMaropostOrderPaymentLike {
	Amount?: string | number;
	PaymentAmount?: string | number;
	[key: string]: unknown;
}

export interface RemoteMaropostFullOrderLike {
	OrderID?: string;
	OrderType?: string;
	OrderStatus?: string;
	Email?: string;
	PurchaseOrderNumber?: string;
	DateRequired?: string;
	SalesChannel?: string;
	ShippingOption?: string;
	ShippingTotal?: string | number;
	ShippingDiscount?: string | number;
	TaxInclusive?: string | boolean;
	TaxFreeShipping?: string | boolean;
	SurchargeTotal?: string | number;
	GrandTotal?: string | number;
	InternalOrderNotes?: string;
	DeliveryInstruction?: string;
	BillFirstName?: string;
	BillLastName?: string;
	BillCompany?: string;
	BillStreet1?: string;
	BillStreet2?: string;
	BillStreetLine1?: string;
	BillStreetLine2?: string;
	BillCity?: string;
	BillState?: string;
	BillPostCode?: string;
	BillCountry?: string;
	BillContactPhone?: string;
	BillPhone?: string;
	BillFax?: string;
	ShipFirstName?: string;
	ShipLastName?: string;
	ShipCompany?: string;
	ShipStreet1?: string;
	ShipStreet2?: string;
	ShipStreetLine1?: string;
	ShipStreetLine2?: string;
	ShipCity?: string;
	ShipState?: string;
	ShipPostCode?: string;
	ShipCountry?: string;
	ShipContactPhone?: string;
	ShipPhone?: string;
	ShipFax?: string;
	BillAddress?: RemoteMaropostOrderAddressLike | RemoteMaropostOrderAddressLike[];
	ShipAddress?: RemoteMaropostOrderAddressLike | RemoteMaropostOrderAddressLike[];
	OrderPayment?: RemoteMaropostOrderPaymentLike | RemoteMaropostOrderPaymentLike[];
	OrderLine?: RemoteMaropostFullOrderLineLike | RemoteMaropostFullOrderLineLike[];
	[key: string]: unknown;
}

export interface MaropostPullSyncExistingOrder {
	status: string;
	sales_channel: string;
	billing_first_name: string | null;
	billing_last_name: string | null;
	billing_company: string | null;
	billing_street_address: string | null;
	billing_street_address_2: string | null;
	billing_country: string;
	billing_postal_code: string | null;
	billing_suburb_city: string | null;
	billing_state: string | null;
	billing_phone: string | null;
	billing_fax: string | null;
	billing_email: string | null;
	purchase_order_number: string | null;
	date_required: string | null;
	shipping_first_name: string | null;
	shipping_last_name: string | null;
	shipping_company: string | null;
	shipping_street_address: string | null;
	shipping_street_address_2: string | null;
	shipping_country: string;
	shipping_postal_code: string | null;
	shipping_suburb_city: string | null;
	shipping_state: string | null;
	shipping_phone: string | null;
	shipping_fax: string | null;
	customer_instructions: string | null;
	internal_notes: string | null;
	tax_inclusive: boolean;
	tax_rate: number;
	shipping_option: string;
	shipping_discount_amount: number;
	shipping_cost: number;
	tax_free_shipping: boolean;
	surcharge_percent: number;
	amount_paid: number;
}

export interface MaropostPullSyncExistingLine {
	id: number;
	sku: string;
	warehouse: string;
	buy_price: number;
	tax_free: boolean;
	image_url: string | null;
	ignore_backorder: boolean;
}

export interface MaropostSyncedOrderPatch {
	status: OrderStatus;
	sales_channel: string;
	billing_first_name: string | null;
	billing_last_name: string | null;
	billing_company: string | null;
	billing_street_address: string | null;
	billing_street_address_2: string | null;
	billing_country: string;
	billing_postal_code: string | null;
	billing_suburb_city: string | null;
	billing_state: string | null;
	billing_phone: string | null;
	billing_fax: string | null;
	billing_email: string | null;
	purchase_order_number: string | null;
	date_required: string | null;
	shipping_first_name: string | null;
	shipping_last_name: string | null;
	shipping_company: string | null;
	shipping_street_address: string | null;
	shipping_street_address_2: string | null;
	shipping_country: string;
	shipping_postal_code: string | null;
	shipping_suburb_city: string | null;
	shipping_state: string | null;
	shipping_phone: string | null;
	shipping_fax: string | null;
	customer_instructions: string | null;
	internal_notes: string | null;
	tax_inclusive: boolean;
	tax_rate: number;
	shipping_option: string;
	shipping_discount_amount: number;
	shipping_cost: number;
	tax_free_shipping: boolean;
	product_subtotal: number;
	shipping_subtotal: number;
	discount_subtotal: number;
	surcharge_percent: number;
	surcharge_amount: number;
	tax_amount: number;
	grand_total: number;
	amount_paid: number;
	amount_owed: number;
}

export interface MaropostSyncedOrderLine {
	id: number | null;
	sort_order: number;
	status: OrderLineStatus;
	qty: number;
	bko: number;
	sku: string;
	name: string;
	warehouse: string;
	buy_price: number;
	unit_price: number;
	discount_type: 'percent' | 'amount';
	discount_percent: number;
	discount_amount: number;
	coupon_discount: number;
	line_total: number;
	tax_free: boolean;
	line_note: string | null;
	image_url: string | null;
	ignore_backorder: boolean;
}

export interface MaropostOrderPullSyncMapping {
	orderPatch: MaropostSyncedOrderPatch;
	lines: MaropostSyncedOrderLine[];
	rawMaropostStatus: string | null;
	mappedStatus: OrderStatus;
}

function firstAddressBlock(
	raw: RemoteMaropostOrderAddressLike | RemoteMaropostOrderAddressLike[] | undefined
): RemoteMaropostOrderAddressLike | null {
	if (!raw) return null;
	const item = Array.isArray(raw) ? raw[0] : raw;
	return item && typeof item === 'object' ? item : null;
}

function readPresentField(
	sources: Array<Record<string, unknown> | null | undefined>,
	keys: readonly string[]
): { present: boolean; value: string } {
	let sawPresent = false;
	for (const source of sources) {
		if (!source) continue;
		for (const key of keys) {
			if (key in source && source[key] !== undefined && source[key] !== null) {
				sawPresent = true;
				const str = String(source[key]).trim();
				if (str.length > 0) {
					return { present: true, value: str };
				}
			}
		}
	}
	return { present: sawPresent, value: '' };
}

function resolveNullableTextField(
	sources: Array<Record<string, unknown> | null | undefined>,
	keys: readonly string[],
	maxLen: number,
	fallback: string | null
): string | null {
	const found = readPresentField(sources, keys);
	if (!found.present) return fallback;
	if (!found.value) return null;
	return found.value.slice(0, maxLen);
}

function parseMaropostDateRequired(raw: unknown, fallback: string | null): string | null {
	if (raw === undefined || raw === null) return fallback;
	const trimmed = String(raw).trim();
	if (!trimmed || trimmed.startsWith('0000-00-00')) return null;
	const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
	return match ? match[1] : null;
}

function parseOptionalFiniteNumber(raw: unknown): number | null {
	if (raw === undefined || raw === null || raw === '') return null;
	const num = Number(raw);
	return Number.isFinite(num) ? num : null;
}

function lookupCatalogImage(
	catalogImageBySku:
		| ReadonlyMap<string, string | null>
		| Record<string, string | null>
		| undefined,
	sku: string
): string | null {
	if (!catalogImageBySku) return null;
	const key = sku.trim().toLowerCase();
	if (!key) return null;
	if (catalogImageBySku instanceof Map) {
		return catalogImageBySku.get(key) ?? null;
	}
	return (catalogImageBySku as Record<string, string | null>)[key] ?? null;
}

export function mapMaropostOrderToLocalSyncPatch(params: {
	remoteOrder: RemoteMaropostFullOrderLike;
	existingOrder: MaropostPullSyncExistingOrder;
	existingLines: readonly MaropostPullSyncExistingLine[];
	catalogImageBySku?: ReadonlyMap<string, string | null> | Record<string, string | null>;
}): MaropostOrderPullSyncMapping {
	const { remoteOrder, existingOrder, existingLines, catalogImageBySku } = params;

	const rawMaropostStatus =
		typeof remoteOrder.OrderStatus === 'string' ? remoteOrder.OrderStatus.trim() || null : null;
	const fallbackStatus = (existingOrder.status.trim() as OrderStatus) || 'New';
	const mappedStatus = mapMaropostOrderStatusToLocalStatus(rawMaropostStatus, fallbackStatus);

	const billBlock = firstAddressBlock(remoteOrder.BillAddress);
	const shipBlock = firstAddressBlock(remoteOrder.ShipAddress);
	const billSources: Array<Record<string, unknown> | null> = [billBlock, remoteOrder];
	const shipSources: Array<Record<string, unknown> | null> = [shipBlock, remoteOrder];

	const billCountryField = readPresentField(billSources, ['BillCountry']);
	const billingCountry = billCountryField.present
		? iso2ToCountryName(billCountryField.value || 'Australia')
		: existingOrder.billing_country || 'Australia';

	const shipCountryField = readPresentField(shipSources, ['ShipCountry']);
	const shippingCountry = shipCountryField.present
		? iso2ToCountryName(shipCountryField.value || 'Australia')
		: existingOrder.shipping_country || 'Australia';

	const salesChannelField = readPresentField([remoteOrder], ['SalesChannel']);
	const salesChannel = salesChannelField.value || existingOrder.sales_channel;

	const shippingOptionField = readPresentField([remoteOrder], ['ShippingOption']);
	const shippingOption = shippingOptionField.value
		? shippingOptionField.value.slice(0, ORDER_FIELD_LIMITS.shipping_option)
		: existingOrder.shipping_option;

	const parsedShippingCost = parseOptionalFiniteNumber(remoteOrder.ShippingTotal);
	const shippingCost =
		parsedShippingCost !== null
			? roundTo(Math.max(0, parsedShippingCost), 2)
			: roundTo(Math.max(0, Number(existingOrder.shipping_cost ?? 0)), 2);

	const parsedShippingDiscount = parseOptionalFiniteNumber(remoteOrder.ShippingDiscount);
	const shippingDiscountAmount =
		parsedShippingDiscount !== null
			? roundTo(Math.max(0, parsedShippingDiscount), 2)
			: roundTo(Math.max(0, Number(existingOrder.shipping_discount_amount ?? 0)), 2);

	const taxInclusive =
		remoteOrder.TaxInclusive !== undefined && remoteOrder.TaxInclusive !== null
			? parseMaropostBool(remoteOrder.TaxInclusive)
			: Boolean(existingOrder.tax_inclusive);

	const taxFreeShipping =
		remoteOrder.TaxFreeShipping !== undefined && remoteOrder.TaxFreeShipping !== null
			? parseMaropostBool(remoteOrder.TaxFreeShipping)
			: Boolean(existingOrder.tax_free_shipping);

	let amountPaid = roundTo(Math.max(0, Number(existingOrder.amount_paid ?? 0)), 2);
	if (remoteOrder.OrderPayment !== undefined) {
		const paymentList = Array.isArray(remoteOrder.OrderPayment)
			? remoteOrder.OrderPayment
			: remoteOrder.OrderPayment
				? [remoteOrder.OrderPayment]
				: [];
		const sumPaid = paymentList.reduce((sum, payment) => {
			if (!payment || typeof payment !== 'object') return sum;
			const amount = parseOptionalFiniteNumber(payment.Amount ?? payment.PaymentAmount);
			return amount !== null && amount > 0 ? sum + amount : sum;
		}, 0);
		amountPaid = roundTo(Math.max(0, sumPaid), 2);
	}

	const rawLines = Array.isArray(remoteOrder.OrderLine)
		? remoteOrder.OrderLine
		: remoteOrder.OrderLine
			? [remoteOrder.OrderLine]
			: [];

	const usedExistingLineIds = new Set<number>();
	const mappedLines: MaropostSyncedOrderLine[] = [];

	for (const r of rawLines) {
		if (!r || typeof r !== 'object') continue;
		const sku = typeof r.SKU === 'string' ? r.SKU.trim().slice(0, ORDER_FIELD_LIMITS.sku) : '';
		if (!sku) continue;

		const skuLower = sku.toLowerCase();
		const matched = existingLines.find(
			(line) => !usedExistingLineIds.has(line.id) && line.sku.trim().toLowerCase() === skuLower
		);
		if (matched) {
			usedExistingLineIds.add(matched.id);
		}

		const rawName = typeof r.ProductName === 'string' ? r.ProductName.trim() : '';
		const name = (rawName || sku).slice(0, ORDER_FIELD_LIMITS.line_name);
		const qty = Math.max(0, Math.trunc(parseOptionalFiniteNumber(r.Quantity) ?? 0));
		const bko = Math.max(0, Math.trunc(parseOptionalFiniteNumber(r.BackorderQuantity) ?? 0));
		const unitPrice = roundTo(Math.max(0, parseOptionalFiniteNumber(r.UnitPrice) ?? 0), 4);
		const parsedCost = parseOptionalFiniteNumber(r.CostPrice);
		const buyPrice =
			parsedCost !== null && parsedCost > 0
				? roundTo(parsedCost, 4)
				: roundTo(Math.max(0, Number(matched?.buy_price ?? 0)), 4);

		const pctDiscount = roundTo(
			Math.min(100, Math.max(0, parseOptionalFiniteNumber(r.PercentDiscount) ?? 0)),
			2
		);
		const prodDiscount = roundTo(Math.max(0, parseOptionalFiniteNumber(r.ProductDiscount) ?? 0), 2);

		let discountType: 'percent' | 'amount' = 'percent';
		let discountPercent = 0;
		let discountAmount = 0;
		if (pctDiscount > 0) {
			discountType = 'percent';
			discountPercent = pctDiscount;
		} else if (prodDiscount > 0) {
			discountType = 'amount';
			discountAmount = prodDiscount;
		}

		const couponDiscount = roundTo(Math.max(0, parseOptionalFiniteNumber(r.CouponDiscount) ?? 0), 2);
		const taxFree =
			r.TaxFree !== undefined && r.TaxFree !== null
				? parseMaropostBool(r.TaxFree)
				: Boolean(matched?.tax_free ?? false);

		const rawNote = typeof r.ItemNotes === 'string' ? r.ItemNotes.trim() : '';
		const lineNote = rawNote ? rawNote.slice(0, ORDER_FIELD_LIMITS.line_note) : null;

		const warehouse =
			(typeof r.WarehouseName === 'string' ? r.WarehouseName.trim() : '') ||
			matched?.warehouse ||
			'Rapidclean';

		const lineStatus: OrderLineStatus =
			mappedStatus === 'Dispatched' || mappedStatus === 'Completed'
				? 'Dispatched'
				: mappedStatus === 'Cancelled'
					? 'Cancelled'
					: bko > 0 && qty === 0
						? 'Backorder'
						: 'New';

		const metrics = calculateLineMetrics({
			qty,
			unit_price: unitPrice,
			discount_type: discountType,
			discount_percent: discountPercent,
			discount_amount: discountAmount,
			coupon_discount: couponDiscount,
			tax_free: taxFree
		});

		const imageUrl = matched?.image_url ?? lookupCatalogImage(catalogImageBySku, sku) ?? null;

		mappedLines.push({
			id: matched?.id ?? null,
			sort_order: mappedLines.length,
			status: lineStatus,
			qty,
			bko,
			sku,
			name,
			warehouse,
			buy_price: buyPrice,
			unit_price: unitPrice,
			discount_type: discountType,
			discount_percent: metrics.discountPercent,
			discount_amount: metrics.discountAmount,
			coupon_discount: metrics.couponDiscount,
			line_total: metrics.lineTotal,
			tax_free: taxFree,
			line_note: lineNote,
			image_url: imageUrl,
			ignore_backorder: matched?.ignore_backorder ?? false
		});
	}

	const totals = calculateOrderTotals(mappedLines, {
		taxInclusive,
		taxRate: existingOrder.tax_rate,
		shippingCost,
		shippingDiscountAmount,
		taxFreeShipping,
		surchargePercent: existingOrder.surcharge_percent,
		amountPaid
	});

	const parsedSurchargeTotal = parseOptionalFiniteNumber(remoteOrder.SurchargeTotal);
	const surchargeAmount =
		parsedSurchargeTotal !== null && parsedSurchargeTotal >= 0
			? roundTo(parsedSurchargeTotal, 2)
			: totals.surchargeAmount;

	const parsedGrandTotal = parseOptionalFiniteNumber(remoteOrder.GrandTotal);
	const grandTotal =
		parsedGrandTotal !== null && parsedGrandTotal >= 0
			? roundTo(parsedGrandTotal, 2)
			: totals.grandTotal;

	const amountOwed = roundTo(Math.max(0, grandTotal - amountPaid), 2);

	const orderPatch: MaropostSyncedOrderPatch = {
		status: mappedStatus,
		sales_channel: salesChannel,
		billing_first_name: resolveNullableTextField(
			billSources,
			['BillFirstName'],
			ORDER_FIELD_LIMITS.first_name,
			existingOrder.billing_first_name
		),
		billing_last_name: resolveNullableTextField(
			billSources,
			['BillLastName'],
			ORDER_FIELD_LIMITS.last_name,
			existingOrder.billing_last_name
		),
		billing_company: resolveNullableTextField(
			billSources,
			['BillCompany'],
			ORDER_FIELD_LIMITS.company,
			existingOrder.billing_company
		),
		billing_street_address: resolveNullableTextField(
			billSources,
			['BillStreet1', 'BillStreetLine1'],
			ORDER_FIELD_LIMITS.street_address,
			existingOrder.billing_street_address
		),
		billing_street_address_2: resolveNullableTextField(
			billSources,
			['BillStreet2', 'BillStreetLine2'],
			ORDER_FIELD_LIMITS.street_address_2,
			existingOrder.billing_street_address_2
		),
		billing_country: billingCountry,
		billing_postal_code: resolveNullableTextField(
			billSources,
			['BillPostCode'],
			ORDER_FIELD_LIMITS.postal_code,
			existingOrder.billing_postal_code
		),
		billing_suburb_city: resolveNullableTextField(
			billSources,
			['BillCity'],
			ORDER_FIELD_LIMITS.suburb_city,
			existingOrder.billing_suburb_city
		),
		billing_state: resolveNullableTextField(
			billSources,
			['BillState'],
			ORDER_FIELD_LIMITS.state,
			existingOrder.billing_state
		),
		billing_phone: resolveNullableTextField(
			billSources,
			['BillContactPhone', 'BillPhone'],
			ORDER_FIELD_LIMITS.phone,
			existingOrder.billing_phone
		),
		billing_fax: resolveNullableTextField(
			billSources,
			['BillFax'],
			ORDER_FIELD_LIMITS.fax,
			existingOrder.billing_fax
		),
		billing_email: resolveNullableTextField(
			[remoteOrder],
			['Email'],
			ORDER_FIELD_LIMITS.email,
			existingOrder.billing_email
		),
		purchase_order_number: resolveNullableTextField(
			[remoteOrder],
			['PurchaseOrderNumber'],
			ORDER_FIELD_LIMITS.purchase_order_number,
			existingOrder.purchase_order_number
		),
		date_required: parseMaropostDateRequired(remoteOrder.DateRequired, existingOrder.date_required),
		shipping_first_name: resolveNullableTextField(
			shipSources,
			['ShipFirstName'],
			ORDER_FIELD_LIMITS.first_name,
			existingOrder.shipping_first_name
		),
		shipping_last_name: resolveNullableTextField(
			shipSources,
			['ShipLastName'],
			ORDER_FIELD_LIMITS.last_name,
			existingOrder.shipping_last_name
		),
		shipping_company: resolveNullableTextField(
			shipSources,
			['ShipCompany'],
			ORDER_FIELD_LIMITS.company,
			existingOrder.shipping_company
		),
		shipping_street_address: resolveNullableTextField(
			shipSources,
			['ShipStreet1', 'ShipStreetLine1'],
			ORDER_FIELD_LIMITS.street_address,
			existingOrder.shipping_street_address
		),
		shipping_street_address_2: resolveNullableTextField(
			shipSources,
			['ShipStreet2', 'ShipStreetLine2'],
			ORDER_FIELD_LIMITS.street_address_2,
			existingOrder.shipping_street_address_2
		),
		shipping_country: shippingCountry,
		shipping_postal_code: resolveNullableTextField(
			shipSources,
			['ShipPostCode'],
			ORDER_FIELD_LIMITS.postal_code,
			existingOrder.shipping_postal_code
		),
		shipping_suburb_city: resolveNullableTextField(
			shipSources,
			['ShipCity'],
			ORDER_FIELD_LIMITS.suburb_city,
			existingOrder.shipping_suburb_city
		),
		shipping_state: resolveNullableTextField(
			shipSources,
			['ShipState'],
			ORDER_FIELD_LIMITS.state,
			existingOrder.shipping_state
		),
		shipping_phone: resolveNullableTextField(
			shipSources,
			['ShipContactPhone', 'ShipPhone'],
			ORDER_FIELD_LIMITS.phone,
			existingOrder.shipping_phone
		),
		shipping_fax: resolveNullableTextField(
			shipSources,
			['ShipFax'],
			ORDER_FIELD_LIMITS.fax,
			existingOrder.shipping_fax
		),
		customer_instructions: resolveNullableTextField(
			[remoteOrder],
			['DeliveryInstruction'],
			ORDER_FIELD_LIMITS.customer_instructions,
			existingOrder.customer_instructions
		),
		internal_notes: resolveNullableTextField(
			[remoteOrder],
			['InternalOrderNotes'],
			ORDER_FIELD_LIMITS.internal_notes,
			existingOrder.internal_notes
		),
		tax_inclusive: taxInclusive,
		tax_rate: totals.taxRate,
		shipping_option: shippingOption,
		shipping_discount_amount: totals.shippingDiscountAmount,
		shipping_cost: totals.shippingCost,
		tax_free_shipping: taxFreeShipping,
		product_subtotal: totals.productSubtotal,
		shipping_subtotal: totals.shippingSubtotal,
		discount_subtotal: totals.discountSubtotal,
		surcharge_percent: totals.surchargePercent,
		surcharge_amount: surchargeAmount,
		tax_amount: totals.taxAmount,
		grand_total: grandTotal,
		amount_paid: amountPaid,
		amount_owed: amountOwed
	};

	return {
		orderPatch,
		lines: mappedLines,
		rawMaropostStatus,
		mappedStatus
	};
}
