import { countryNameToIso2 } from '#lib/customers/constants.ts';
import type { OrderLineDraft } from './constants.ts';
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
	'Approved',
	'Backorder',
	'Pending',
	'New'
]);

export function canSubmitOrderToMaropost(params: {
	status: string;
	maropostOrderId: string | null | undefined;
}): boolean {
	if (typeof params.maropostOrderId === 'string' && params.maropostOrderId.trim().length > 0) {
		return false;
	}
	return SUBMITTABLE_ORDER_STATUSES.has(params.status.trim());
}

export function isMaropostCustomerNotFoundMessage(text: string): boolean {
	return /customer\s+does\s+not\s+exist|customer\s+not\s+found|username(?:\s+\S+)?\s+does\s+not\s+exist/i.test(
		text
	);
}

export function shouldCreateMaropostOrderOnSave(params: {
	effectiveStatus: string;
	existingMaropostOrderId: string | null | undefined;
}): boolean {
	if (
		typeof params.existingMaropostOrderId === 'string' &&
		params.existingMaropostOrderId.trim().length > 0
	) {
		return false;
	}
	const normalizedStatus = params.effectiveStatus.trim();
	return normalizedStatus === 'Quote Ready' || normalizedStatus === 'Quote';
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

export function buildMaropostAddOrderPayload(params: {
	orderNumber: string;
	rootOrderNumber?: string | null;
	customerUsername?: string | null;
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
	docTemplate: string | null;
	customerInstructions: string | null;
	internalNotes: string | null;
	shippingOption: string | null;
	shippingCost: number;
	taxInclusive: boolean;
	taxFreeShipping: boolean;
	lines: readonly SplitSourceOrderLine[];
}) {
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
	const combinedInternalNotes = [existingInternalNotes, referenceNote].filter(Boolean).join('\n');

	const optionalFields: Record<string, unknown> = {};
	const setOptionalText = (key: string, value: string | null | undefined, maxLen?: number) => {
		const trimmed = value?.trim() ?? '';
		if (!trimmed) return;
		optionalFields[key] = maxLen ? trimmed.slice(0, maxLen) : trimmed;
	};

	setOptionalText('Username', params.customerUsername, 25);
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
	setOptionalText('DocumentTemplate', params.docTemplate, 50);
	setOptionalText('ShipInstructions', params.customerInstructions);
	setOptionalText('InternalOrderNotes', combinedInternalNotes);
	setOptionalText('CustomerRef1', isChildBackorder ? rootOrderRef : localOrderNumber, 50);
	setOptionalText('ShippingMethod', params.shippingOption, 50);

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
		OrderStatus: 'Quote' as const,
		Email: email,
		BillCompany: billCompany,
		BillCountry: billCountry,
		ShipCompany: shipCompany,
		ShipCountry: shipCountry,
		TaxInclusive: Boolean(params.taxInclusive),
		TaxFreeShipping: Boolean(params.taxFreeShipping),
		ShippingCost: roundTo(Math.max(0, params.shippingCost), 2),
		...optionalFields,
		OrderLine: orderLines
	};
}
