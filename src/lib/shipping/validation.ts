import {
	SHIPPING_OPTION_FIELD_LIMITS,
	SHIPPING_PRICING_MODES,
	createTierDraft,
	normalizeShippingPricingMode,
	type ShippingOptionFormValues,
	type ShippingOptionTier,
	type ShippingOptionTierDraft,
	type ShippingPricingMode
} from './constants.ts';

export interface ValidatedShippingOptionPayload {
	name: string;
	description: string | null;
	pricing_mode: ShippingPricingMode;
	default_cost: number;
	tax_free: boolean;
	tax_inclusive: boolean;
	is_active: boolean;
	is_default: boolean;
	sort_order: number;
	tiers: Array<Omit<ShippingOptionTier, 'id'>>;
}

export type ShippingOptionValidationResult =
	| {
			ok: true;
			data: ValidatedShippingOptionPayload;
			values: ShippingOptionFormValues;
	  }
	| {
			ok: false;
			error: string;
			fieldErrors: Record<string, string>;
			values: ShippingOptionFormValues;
	  };

function readString(formData: FormData, key: string): string {
	const raw = formData.get(key);
	return typeof raw === 'string' ? raw.trim() : '';
}

function readCheckbox(formData: FormData, key: string): boolean {
	const raw = formData.get(key);
	return raw === 'on' || raw === 'true' || raw === '1';
}

function roundTo2(value: number): number {
	return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function parseAndValidateShippingOptionForm(
	formData: FormData
): ShippingOptionValidationResult {
	const fieldErrors: Record<string, string> = {};

	const name = readString(formData, 'name');
	const description = readString(formData, 'description');
	const rawMode = readString(formData, 'pricing_mode');
	const pricing_mode: ShippingPricingMode = SHIPPING_PRICING_MODES.includes(
		rawMode as ShippingPricingMode
	)
		? (rawMode as ShippingPricingMode)
		: normalizeShippingPricingMode(rawMode);

	const defaultCostRaw = readString(formData, 'default_cost') || '0.00';
	const sortOrderRaw = readString(formData, 'sort_order') || '0';
	const tax_free = readCheckbox(formData, 'tax_free');
	const tax_inclusive = pricing_mode === 'subtotal_tiers' ? false : readCheckbox(formData, 'tax_inclusive');
	const is_active = readCheckbox(formData, 'is_active');
	const is_default = readCheckbox(formData, 'is_default');

	const tiersJsonRaw = formData.get('tiersJson');
	let draftTiers: ShippingOptionTierDraft[] = [];

	if (typeof tiersJsonRaw === 'string' && tiersJsonRaw.trim().length > 0) {
		try {
			const parsed = JSON.parse(tiersJsonRaw);
			if (!Array.isArray(parsed)) {
				fieldErrors.tiers = 'Subtotal tier bands must be a list.';
			} else {
				draftTiers = parsed.map((item, idx) => {
					const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
					return {
						clientKey:
							typeof obj.clientKey === 'string' && obj.clientKey.trim()
								? obj.clientKey.trim()
								: `tier-${idx + 1}`,
						min_subtotal:
							obj.min_subtotal === undefined || obj.min_subtotal === null
								? ''
								: String(obj.min_subtotal).trim(),
						max_subtotal:
							obj.max_subtotal === undefined || obj.max_subtotal === null
								? ''
								: String(obj.max_subtotal).trim(),
						shipping_cost:
							obj.shipping_cost === undefined || obj.shipping_cost === null
								? ''
								: String(obj.shipping_cost).trim(),
						tax_inclusive: Boolean(obj.tax_inclusive)
					};
				});
			}
		} catch {
			fieldErrors.tiers = 'Invalid subtotal tier data submitted.';
		}
	}

	const values: ShippingOptionFormValues = {
		name,
		description,
		pricing_mode,
		default_cost: defaultCostRaw,
		tax_free,
		tax_inclusive,
		is_active,
		is_default,
		sort_order: sortOrderRaw,
		tiers:
			draftTiers.length > 0
				? draftTiers
				: [createTierDraft(0, { min_subtotal: '0.00', max_subtotal: '', shipping_cost: '0.00' })]
	};

	if (!name) {
		fieldErrors.name = 'Shipping option name is required.';
	} else if (name.length > SHIPPING_OPTION_FIELD_LIMITS.name) {
		fieldErrors.name = `Name must be ${SHIPPING_OPTION_FIELD_LIMITS.name} characters or fewer.`;
	}

	if (description.length > SHIPPING_OPTION_FIELD_LIMITS.description) {
		fieldErrors.description = `Description must be ${SHIPPING_OPTION_FIELD_LIMITS.description} characters or fewer.`;
	}

	const parsedDefaultCost = Number(defaultCostRaw);
	if (!Number.isFinite(parsedDefaultCost) || parsedDefaultCost < 0) {
		fieldErrors.default_cost = 'Default cost must be 0 or greater.';
	}

	if (!/^\d+$/.test(sortOrderRaw)) {
		fieldErrors.sort_order = 'Sort order must be a whole number (0 or greater).';
	}

	if (is_default && !is_active) {
		fieldErrors.is_default = 'Only an active shipping option can be set as default.';
	}

	if (pricing_mode !== 'subtotal_tiers' && tax_free && tax_inclusive) {
		fieldErrors.tax_inclusive = 'A shipping option cannot be both tax-free and tax-inclusive.';
	}

	let validatedTiers: Array<Omit<ShippingOptionTier, 'id'>> = [];

	if (pricing_mode === 'subtotal_tiers' && !fieldErrors.tiers) {
		if (draftTiers.length === 0) {
			fieldErrors.tiers = 'Add at least one subtotal rate band.';
		} else {
			for (let i = 0; i < draftTiers.length; i++) {
				const draft = draftTiers[i];
				const minVal = draft.min_subtotal === '' ? NaN : Number(draft.min_subtotal);
				const maxVal = draft.max_subtotal === '' ? null : Number(draft.max_subtotal);
				const costVal = draft.shipping_cost === '' ? NaN : Number(draft.shipping_cost);

				if (!Number.isFinite(minVal) || minVal < 0) {
					fieldErrors.tiers = `Band #${i + 1}: Minimum subtotal must be 0 or greater.`;
					break;
				}
				if (maxVal !== null && (!Number.isFinite(maxVal) || maxVal < 0)) {
					fieldErrors.tiers = `Band #${i + 1}: Maximum subtotal must be blank or 0 or greater.`;
					break;
				}
				const roundedMin = roundTo2(minVal);
				const roundedMax = maxVal === null ? null : roundTo2(maxVal);
				if (roundedMax !== null && roundedMax < roundedMin) {
					fieldErrors.tiers = `Band #${i + 1}: Maximum subtotal must be greater than or equal to minimum subtotal.`;
					break;
				}
				if (!Number.isFinite(costVal) || costVal < 0) {
					fieldErrors.tiers = `Band #${i + 1}: Shipping cost must be 0 or greater.`;
					break;
				}

				validatedTiers.push({
					min_subtotal: roundedMin,
					max_subtotal: roundedMax,
					shipping_cost: roundTo2(costVal),
					tax_inclusive: tax_free ? false : draft.tax_inclusive,
					sort_order: i
				});
			}

			if (!fieldErrors.tiers) {
				validatedTiers.sort((a, b) => a.min_subtotal - b.min_subtotal);
				validatedTiers = validatedTiers.map((tier, idx) => ({ ...tier, sort_order: idx }));

				for (let i = 1; i < validatedTiers.length; i++) {
					const prev = validatedTiers[i - 1];
					const curr = validatedTiers[i];
					if (prev.max_subtotal === null || curr.min_subtotal <= prev.max_subtotal) {
						fieldErrors.tiers =
							'Subtotal rate bands cannot overlap. Leave "Max Subtotal" blank only on the highest band.';
						break;
					}
				}
			}
		}
	}

	if (Object.keys(fieldErrors).length > 0) {
		return {
			ok: false,
			error: Object.values(fieldErrors)[0] ?? 'Please check the highlighted fields.',
			fieldErrors,
			values
		};
	}

	return {
		ok: true,
		values,
		data: {
			name,
			description: description.length > 0 ? description : null,
			pricing_mode,
			default_cost: roundTo2(parsedDefaultCost),
			tax_free,
			tax_inclusive,
			is_active,
			is_default,
			sort_order: Number.parseInt(sortOrderRaw, 10),
			tiers: validatedTiers
		}
	};
}
