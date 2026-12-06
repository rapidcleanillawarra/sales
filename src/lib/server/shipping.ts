import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import {
	normalizeShippingPricingMode,
	type ShippingOptionAdminRow,
	type ShippingOptionItem,
	type ShippingOptionTier
} from '#lib/shipping/constants.ts';

type ShippingOptionRow = Database['public']['Tables']['shipping_options']['Row'];
type ShippingOptionTierRow = Database['public']['Tables']['shipping_option_tiers']['Row'];

type ShippingOptionWithTiersRow = ShippingOptionRow & {
	shipping_option_tiers: ShippingOptionTierRow[] | null;
};

function mapTierRow(row: ShippingOptionTierRow): ShippingOptionTier {
	return {
		id: row.id,
		min_subtotal: Number(row.min_subtotal ?? 0),
		max_subtotal: row.max_subtotal === null ? null : Number(row.max_subtotal),
		shipping_cost: Number(row.shipping_cost ?? 0),
		tax_inclusive: row.tax_inclusive,
		sort_order: row.sort_order
	};
}

export function mapShippingOptionRow(row: ShippingOptionWithTiersRow): ShippingOptionItem {
	const tiers = (row.shipping_option_tiers ?? [])
		.map(mapTierRow)
		.sort((a, b) => a.min_subtotal - b.min_subtotal || a.sort_order - b.sort_order || (a.id ?? 0) - (b.id ?? 0));

	return {
		id: row.id,
		name: row.name,
		description: row.description,
		pricing_mode: normalizeShippingPricingMode(row.pricing_mode),
		default_cost: Number(row.default_cost ?? 0),
		tax_free: row.tax_free,
		tax_inclusive: row.tax_inclusive,
		is_active: row.is_active,
		is_default: row.is_default,
		sort_order: row.sort_order,
		tiers
	};
}

export async function loadActiveShippingOptions(
	supabase: SupabaseClient<Database>
): Promise<ShippingOptionItem[]> {
	const { data, error } = await supabase
		.from('shipping_options')
		.select('*, shipping_option_tiers(*)')
		.eq('is_active', true)
		.order('sort_order', { ascending: true })
		.order('id', { ascending: true });

	if (error || !data) {
		return [];
	}

	return (data as ShippingOptionWithTiersRow[]).map(mapShippingOptionRow);
}

export async function loadAllShippingOptionNames(
	supabase: SupabaseClient<Database>
): Promise<string[]> {
	const { data, error } = await supabase
		.from('shipping_options')
		.select('name')
		.order('sort_order', { ascending: true })
		.order('id', { ascending: true });

	if (error || !data) {
		return [];
	}

	return data.map((row) => row.name);
}

export async function loadAllShippingOptionsWithCounts(
	supabase: SupabaseClient<Database>
): Promise<{ options: ShippingOptionAdminRow[]; loadError: string | null }> {
	const [optionsRes, countsRes] = await Promise.all([
		supabase
			.from('shipping_options')
			.select('*, shipping_option_tiers(*)')
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true }),
		supabase.rpc('get_shipping_option_order_counts')
	]);

	if (optionsRes.error) {
		return {
			options: [],
			loadError: optionsRes.error.message
		};
	}

	const countByOption = new Map<string, number>();
	for (const row of countsRes.data ?? []) {
		const rawName = (row.shipping_option ?? '').trim();
		const normalized = rawName.startsWith('Special Shipping |') ? 'Special Shipping' : rawName;
		const key = normalized.toLowerCase();
		countByOption.set(key, (countByOption.get(key) ?? 0) + Number(row.order_count ?? 0));
	}

	const options: ShippingOptionAdminRow[] = ((optionsRes.data ?? []) as ShippingOptionWithTiersRow[]).map(
		(row) => ({
			...mapShippingOptionRow(row),
			order_count: countByOption.get(row.name.trim().toLowerCase()) ?? 0,
			created_at: row.created_at,
			updated_at: row.updated_at
		})
	);

	return {
		options,
		loadError: countsRes.error ? `Order counts unavailable: ${countsRes.error.message}` : null
	};
}
