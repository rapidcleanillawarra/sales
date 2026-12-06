import {
	DEFAULT_TAX_RATE,
	type OrderLineDiscountType,
	type OrderTotalsSummary
} from './constants.ts';

export interface CalculableOrderLine {
	qty: number | string;
	unit_price: number | string;
	discount_type?: OrderLineDiscountType;
	discount_percent: number | string;
	discount_amount?: number | string;
	coupon_discount: number | string;
	tax_free: boolean;
}

export interface LineMetrics {
	qty: number;
	unitPrice: number;
	discountPercent: number;
	discountAmount: number;
	couponDiscount: number;
	gross: number;
	appliedDiscount: number;
	lineTotal: number;
}

export interface LineGrossProfitMetrics {
	effectiveUnitPrice: number;
	unitProfit: number | null;
	lineProfit: number | null;
	marginPercent: number | null;
}

export interface OrderTotalsOptions {
	taxInclusive: boolean;
	taxRate?: number | string;
	shippingCost: number | string;
	shippingDiscountAmount: number | string;
	taxFreeShipping: boolean;
	surchargePercent: number | string;
	amountPaid?: number | string;
}

export function roundTo(value: number, decimals: number): number {
	if (!Number.isFinite(value)) return 0;
	const factor = 10 ** decimals;
	const sign = value < 0 ? -1 : 1;
	return (sign * Math.round((Math.abs(value) + Number.EPSILON) * factor)) / factor;
}

export function parseOptionalNonNegativeNumber(
	value: number | string | null | undefined
): number | null {
	if (value === null || value === undefined) return null;
	if (typeof value === 'number') {
		return Number.isFinite(value) && value >= 0 ? value : null;
	}
	if (typeof value === 'string') {
		const trimmed = value.trim();
		if (!trimmed) return null;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
	}
	return null;
}

export function toNonNegativeNumber(value: number | string | null | undefined): number {
	if (typeof value === 'number') {
		return Number.isFinite(value) && value > 0 ? value : 0;
	}
	if (typeof value === 'string') {
		const trimmed = value.trim();
		if (!trimmed) return 0;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
	}
	return 0;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

export function calculateLineMetrics(line: CalculableOrderLine): LineMetrics {
	const qty = Math.floor(toNonNegativeNumber(line.qty));
	const unitPrice = toNonNegativeNumber(line.unit_price);
	const discountType: OrderLineDiscountType = line.discount_type === 'amount' ? 'amount' : 'percent';
	const discountPercent = clamp(toNonNegativeNumber(line.discount_percent), 0, 100);
	const discountAmount = toNonNegativeNumber(line.discount_amount);
	const couponDiscount = toNonNegativeNumber(line.coupon_discount);

	if (qty <= 0 || unitPrice <= 0) {
		return {
			qty,
			unitPrice,
			discountPercent,
			discountAmount,
			couponDiscount,
			gross: 0,
			appliedDiscount: 0,
			lineTotal: 0
		};
	}

	const gross = qty * unitPrice;
	const primaryDiscount =
		discountType === 'amount' ? discountAmount : gross * (discountPercent / 100);
	const appliedDiscount = Math.min(gross, Math.max(0, primaryDiscount + couponDiscount));
	const lineTotal = roundTo(Math.max(0, gross - appliedDiscount), 3);

	return {
		qty,
		unitPrice,
		discountPercent,
		discountAmount,
		couponDiscount,
		gross,
		appliedDiscount,
		lineTotal
	};
}

export function calculateLineGrossProfit(line: {
	qty: number | string;
	unit_price: number | string;
	discount_type?: OrderLineDiscountType;
	discount_percent: number | string;
	discount_amount?: number | string;
	buy_price: number | string | null | undefined;
}): LineGrossProfitMetrics {
	const qty = Math.floor(toNonNegativeNumber(line.qty));
	const listPrice = toNonNegativeNumber(line.unit_price);
	const discountType: OrderLineDiscountType = line.discount_type === 'amount' ? 'amount' : 'percent';
	const discountPercent = clamp(toNonNegativeNumber(line.discount_percent), 0, 100);
	const discountAmount = toNonNegativeNumber(line.discount_amount);
	const effectiveUnitPrice =
		discountType === 'amount'
			? roundTo(Math.max(0, listPrice - discountAmount / (qty > 0 ? qty : 1)), 4)
			: roundTo(listPrice * (1 - discountPercent / 100), 4);

	const buyPrice = parseOptionalNonNegativeNumber(line.buy_price);
	if (buyPrice === null || effectiveUnitPrice <= 0) {
		return {
			effectiveUnitPrice,
			unitProfit: null,
			lineProfit: null,
			marginPercent: null
		};
	}

	const unitProfit = roundTo(effectiveUnitPrice - buyPrice, 4);
	const lineProfit = roundTo(unitProfit * qty, 2);
	const marginPercent = roundTo(((effectiveUnitPrice - buyPrice) / effectiveUnitPrice) * 100, 2);

	return {
		effectiveUnitPrice,
		unitProfit,
		lineProfit,
		marginPercent
	};
}

export function calculateOrderTotals(
	lines: CalculableOrderLine[],
	options: OrderTotalsOptions
): OrderTotalsSummary {
	let grossSum = 0;
	let lineDiscountSum = 0;
	let netProductsSum = 0;
	let taxableProductsSum = 0;

	for (const line of lines) {
		const metrics = calculateLineMetrics(line);
		grossSum += metrics.gross;
		lineDiscountSum += metrics.appliedDiscount;
		netProductsSum += metrics.lineTotal;
		if (!line.tax_free) {
			taxableProductsSum += metrics.lineTotal;
		}
	}

	const productSubtotal = roundTo(grossSum, 2);
	const lineDiscountTotal = roundTo(lineDiscountSum, 2);
	const shippingCost = roundTo(toNonNegativeNumber(options.shippingCost), 2);
	const rawShippingDiscount = toNonNegativeNumber(options.shippingDiscountAmount);
	const shippingDiscountAmount = roundTo(Math.min(shippingCost, rawShippingDiscount), 2);
	const shippingSubtotal = roundTo(Math.max(0, shippingCost - shippingDiscountAmount), 2);
	const discountSubtotal = roundTo(lineDiscountTotal + shippingDiscountAmount, 2);

	const netProducts = roundTo(netProductsSum, 2);
	const surchargePercent = roundTo(clamp(toNonNegativeNumber(options.surchargePercent), 0, 100), 2);
	const surchargeAmount = roundTo((netProducts + shippingSubtotal) * (surchargePercent / 100), 2);

	const taxRateInput =
		options.taxRate === undefined || options.taxRate === ''
			? DEFAULT_TAX_RATE
			: toNonNegativeNumber(options.taxRate);
	const taxRate = roundTo(clamp(taxRateInput, 0, 100), 3);

	const taxableShipping = options.taxFreeShipping ? 0 : shippingSubtotal;
	const taxableBase = taxableProductsSum + taxableShipping + surchargeAmount;
	const taxMultiplier = options.taxInclusive
		? taxRate > 0
			? taxRate / (100 + taxRate)
			: 0
		: taxRate / 100;

	const productTaxAmount = roundTo(taxableProductsSum * taxMultiplier, 2);
	const shippingTaxAmount = roundTo(taxableShipping * taxMultiplier, 2);
	const surchargeTaxAmount = roundTo(surchargeAmount * taxMultiplier, 2);

	let taxAmount = 0;
	let grandTotal = 0;

	if (options.taxInclusive) {
		taxAmount = taxRate > 0 ? roundTo(taxableBase * (taxRate / (100 + taxRate)), 2) : 0;
		grandTotal = roundTo(netProducts + shippingSubtotal + surchargeAmount, 2);
	} else {
		taxAmount = roundTo(taxableBase * (taxRate / 100), 2);
		grandTotal = roundTo(netProducts + shippingSubtotal + surchargeAmount + taxAmount, 2);
	}

	const amountPaid = roundTo(toNonNegativeNumber(options.amountPaid), 2);
	const amountOwed = roundTo(Math.max(0, grandTotal - amountPaid), 2);

	return {
		productSubtotal,
		lineDiscountTotal,
		shippingCost,
		shippingDiscountAmount,
		shippingSubtotal,
		discountSubtotal,
		surchargePercent,
		surchargeAmount,
		taxInclusive: options.taxInclusive,
		taxRate,
		taxableProductSubtotal: roundTo(taxableProductsSum, 2),
		taxableShippingSubtotal: taxableShipping,
		taxableBase: roundTo(taxableBase, 2),
		productTaxAmount,
		shippingTaxAmount,
		surchargeTaxAmount,
		taxAmount,
		grandTotal,
		amountPaid,
		amountOwed
	};
}
