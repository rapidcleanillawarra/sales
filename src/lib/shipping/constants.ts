export const SHIPPING_PRICING_MODES = ['subtotal_tiers', 'flat', 'manual'] as const;

export type ShippingPricingMode = (typeof SHIPPING_PRICING_MODES)[number];

export const SHIPPING_PRICING_MODE_LABELS: Record<ShippingPricingMode, string> = {
	subtotal_tiers: 'Subtotal Tiers',
	flat: 'Flat Rate',
	manual: 'Manual'
};

export const SHIPPING_OPTION_FIELD_LIMITS = {
	name: 100,
	description: 300
} as const;

export interface ShippingOptionTier {
	id?: number;
	min_subtotal: number;
	max_subtotal: number | null;
	shipping_cost: number;
	tax_inclusive: boolean;
	sort_order: number;
}

export interface ShippingOptionItem {
	id: number;
	name: string;
	description: string | null;
	pricing_mode: ShippingPricingMode;
	default_cost: number;
	tax_free: boolean;
	tax_inclusive: boolean;
	is_active: boolean;
	is_default: boolean;
	sort_order: number;
	tiers: ShippingOptionTier[];
}

export interface ShippingOptionAdminRow extends ShippingOptionItem {
	order_count: number;
	created_at: string;
	updated_at: string;
}

export interface ShippingOptionTierDraft {
	clientKey: string;
	min_subtotal: string;
	max_subtotal: string;
	shipping_cost: string;
	tax_inclusive: boolean;
}

export interface ShippingOptionFormValues {
	name: string;
	description: string;
	pricing_mode: ShippingPricingMode;
	default_cost: string;
	tax_free: boolean;
	tax_inclusive: boolean;
	is_active: boolean;
	is_default: boolean;
	sort_order: string;
	tiers: ShippingOptionTierDraft[];
}

function roundCurrency(value: number): number {
	if (!Number.isFinite(value)) return 0;
	const sign = value < 0 ? -1 : 1;
	return (sign * Math.round((Math.abs(value) + Number.EPSILON) * 100)) / 100;
}

export function createTierDraft(
	index = 0,
	overrides: Partial<Omit<ShippingOptionTierDraft, 'clientKey'>> = {}
): ShippingOptionTierDraft {
	return {
		clientKey: `tier-${index + 1}-${Math.random().toString(36).slice(2, 7)}`,
		min_subtotal: overrides.min_subtotal ?? '0.00',
		max_subtotal: overrides.max_subtotal ?? '',
		shipping_cost: overrides.shipping_cost ?? '0.00',
		tax_inclusive: overrides.tax_inclusive ?? false
	};
}

export function createEmptyShippingOptionFormValues(nextSortOrder = 10): ShippingOptionFormValues {
	return {
		name: '',
		description: '',
		pricing_mode: 'flat',
		default_cost: '0.00',
		tax_free: false,
		tax_inclusive: false,
		is_active: true,
		is_default: false,
		sort_order: String(nextSortOrder),
		tiers: [createTierDraft(0, { min_subtotal: '0.00', max_subtotal: '', shipping_cost: '0.00' })]
	};
}

export function normalizeShippingPricingMode(raw: string | null | undefined): ShippingPricingMode {
	if (raw === 'subtotal_tiers' || raw === 'flat' || raw === 'manual') {
		return raw;
	}
	return 'flat';
}

export function findShippingOptionByName(
	options: readonly ShippingOptionItem[],
	name: string | null | undefined
): ShippingOptionItem | null {
	const target = (name ?? '').trim().toLowerCase();
	if (!target) return null;
	return options.find((opt) => opt.name.trim().toLowerCase() === target) ?? null;
}

export function getDefaultShippingOption(
	options: readonly ShippingOptionItem[]
): ShippingOptionItem | null {
	return (
		options.find((opt) => opt.is_default && opt.is_active) ??
		options.find((opt) => opt.is_active) ??
		options[0] ??
		null
	);
}

export function normalizeShippingCostForOrderTaxMode(
	rawCost: number,
	options: {
		shippingTaxFree: boolean;
		shippingTaxInclusive: boolean;
		orderTaxInclusive: boolean;
		taxRate: number;
	}
): number {
	const cost = roundCurrency(Math.max(0, Number.isFinite(rawCost) ? rawCost : 0));
	const rate = Number.isFinite(options.taxRate) && options.taxRate > 0 ? options.taxRate : 0;

	if (
		cost === 0 ||
		options.shippingTaxFree ||
		rate === 0 ||
		options.shippingTaxInclusive === options.orderTaxInclusive
	) {
		return cost;
	}

	if (options.shippingTaxInclusive && !options.orderTaxInclusive) {
		return roundCurrency(cost / (1 + rate / 100));
	}

	return roundCurrency(cost * (1 + rate / 100));
}

export function resolveShippingRateForOption(
	option: ShippingOptionItem | null,
	productSubtotal: number,
	manualCost?: number | string | null,
	orderTax?: { taxInclusive: boolean; taxRate: number }
): {
	rawCost: number;
	cost: number;
	taxFree: boolean;
	taxInclusive: boolean;
	matchedTier: ShippingOptionTier | null;
} {
	if (!option) {
		return { rawCost: 0, cost: 0, taxFree: false, taxInclusive: false, matchedTier: null };
	}

	let rawCost = 0;
	let matchedTier: ShippingOptionTier | null = null;

	if (option.pricing_mode === 'manual') {
		let parsed = option.default_cost;
		if (typeof manualCost === 'number' && Number.isFinite(manualCost) && manualCost >= 0) {
			parsed = manualCost;
		} else if (typeof manualCost === 'string' && manualCost.trim() !== '') {
			const candidate = Number(manualCost.trim());
			if (Number.isFinite(candidate) && candidate >= 0) {
				parsed = candidate;
			}
		}
		rawCost = roundCurrency(Math.max(0, parsed));
	} else if (option.pricing_mode === 'flat') {
		rawCost = roundCurrency(Math.max(0, option.default_cost));
	} else {
		const subtotal = roundCurrency(
			Math.max(0, Number.isFinite(productSubtotal) ? productSubtotal : 0)
		);
		const sortedTiers = [...option.tiers].sort(
			(a, b) => a.min_subtotal - b.min_subtotal || a.sort_order - b.sort_order
		);

		matchedTier =
			sortedTiers.find(
				(tier) =>
					subtotal >= tier.min_subtotal &&
					(tier.max_subtotal === null || subtotal <= tier.max_subtotal)
			) ?? (sortedTiers.length > 0 ? sortedTiers[sortedTiers.length - 1] : null);

		rawCost = roundCurrency(
			Math.max(0, matchedTier ? matchedTier.shipping_cost : option.default_cost)
		);
	}

	const effectiveTaxInclusive = option.tax_free
		? false
		: option.pricing_mode === 'subtotal_tiers' && matchedTier
			? matchedTier.tax_inclusive
			: option.tax_inclusive;

	const cost = orderTax
		? normalizeShippingCostForOrderTaxMode(rawCost, {
				shippingTaxFree: option.tax_free,
				shippingTaxInclusive: effectiveTaxInclusive,
				orderTaxInclusive: orderTax.taxInclusive,
				taxRate: orderTax.taxRate
			})
		: rawCost;

	return {
		rawCost,
		cost,
		taxFree: option.tax_free,
		taxInclusive: effectiveTaxInclusive,
		matchedTier
	};
}

export function formatShippingAmount(amount: number): string {
	const safe = Number.isFinite(amount) && amount >= 0 ? roundCurrency(amount) : 0;
	return safe === 0 ? 'Free' : `$${safe.toFixed(2)}`;
}

export function formatTierRangeLabel(tier: Pick<ShippingOptionTier, 'min_subtotal' | 'max_subtotal'>): string {
	const minStr = `$${tier.min_subtotal.toFixed(2)}`;
	if (tier.max_subtotal === null) {
		return `${minStr}+`;
	}
	return `${minStr} – $${tier.max_subtotal.toFixed(2)}`;
}

export function formatShippingRateSummary(option: ShippingOptionItem): string {
	if (option.pricing_mode === 'manual') {
		return option.default_cost > 0
			? `Manual (default $${option.default_cost.toFixed(2)})`
			: 'Manual on order';
	}
	if (option.pricing_mode === 'flat') {
		return formatShippingAmount(option.default_cost);
	}
	if (option.tiers.length === 0) {
		return formatShippingAmount(option.default_cost);
	}
	return [...option.tiers]
		.sort((a, b) => a.min_subtotal - b.min_subtotal || a.sort_order - b.sort_order)
		.map(
			(tier) =>
				`${formatTierRangeLabel(tier)}: ${formatShippingAmount(tier.shipping_cost)}${!option.tax_free && tier.tax_inclusive ? ' (inc. tax)' : ''}`
		)
		.join(' · ');
}
