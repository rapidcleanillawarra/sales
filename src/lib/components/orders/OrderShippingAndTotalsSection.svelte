<script lang="ts">
	import {
		ORDER_FIELD_LIMITS,
		formatCurrency,
		type OrderTotalsSummary,
		type ShippingOption
	} from '#lib/orders/constants.ts';
	import {
		formatShippingAmount,
		formatTierRangeLabel,
		type ShippingOptionItem,
		type ShippingOptionTier
	} from '#lib/shipping/constants.ts';

	interface Props {
		customerInstructions: string;
		internalNotes: string;
		shippingOption: ShippingOption;
		shippingCost: string;
		surchargePercent: string;
		shippingOptions: ShippingOptionItem[];
		selectedShippingOption: ShippingOptionItem | null;
		matchedTier: ShippingOptionTier | null;
		rawShippingCost?: number;
		effectiveShippingCost: number;
		effectiveTaxFreeShipping: boolean;
		shippingPriceTaxInclusive?: boolean;
		shippingOptionError?: string | null;
		shippingCostError?: string | null;
		canManageShipping?: boolean;
		onShippingOptionChange?: (nextOptionName: string) => void;
		totals: OrderTotalsSummary;
	}

	let {
		customerInstructions = $bindable(),
		internalNotes = $bindable(),
		shippingOption = $bindable(),
		shippingCost = $bindable(),
		surchargePercent = $bindable(),
		shippingOptions,
		selectedShippingOption,
		matchedTier,
		rawShippingCost,
		effectiveShippingCost,
		effectiveTaxFreeShipping,
		shippingPriceTaxInclusive = false,
		shippingOptionError = null,
		shippingCostError = null,
		canManageShipping = false,
		onShippingOptionChange,
		totals
	}: Props = $props();

	const isManualPricing = $derived(selectedShippingOption?.pricing_mode === 'manual');
	const sortedTiers = $derived(
		selectedShippingOption?.pricing_mode === 'subtotal_tiers'
			? [...selectedShippingOption.tiers].sort(
					(a, b) => a.min_subtotal - b.min_subtotal || a.sort_order - b.sort_order
				)
			: []
	);
</script>

<div class="space-y-6">
	<!-- Notes Section -->
	<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="grid gap-5 md:grid-cols-2">
			<div>
				<label for="customer-instructions" class="block text-sm font-medium text-slate-800">
					Customer Instructions (printed on labels)
				</label>
				<textarea
					id="customer-instructions"
					name="customer_instructions"
					rows="4"
					maxlength={ORDER_FIELD_LIMITS.customer_instructions}
					bind:value={customerInstructions}
					class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				></textarea>
			</div>

			<div>
				<label for="system-internal-notes" class="block text-sm font-medium text-slate-800">
					System Internal Notes
				</label>
				<textarea
					id="system-internal-notes"
					name="internal_notes"
					rows="4"
					maxlength={ORDER_FIELD_LIMITS.internal_notes}
					bind:value={internalNotes}
					class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				></textarea>
			</div>
		</div>
	</section>

	<!-- Shipping & Totals Section -->
	<div class="grid gap-6 lg:grid-cols-12">
		<!-- Shipping Card -->
		<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 lg:col-span-6 lg:self-start">
			<div class="mb-4 flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
				<h3 class="text-sm font-semibold text-slate-900">Shipping</h3>
				{#if canManageShipping}
					<a
						href="/admin/shipping"
						class="text-xs font-medium text-indigo-600 transition-colors hover:text-indigo-700"
					>
						Manage shipping
					</a>
				{/if}
			</div>

			<div class="space-y-4 text-sm">
				<div class="grid items-center gap-2 sm:grid-cols-12">
					<label for="shipping-option" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Shipping Option
					</label>
					<div class="sm:col-span-8">
						<select
							id="shipping-option"
							name="shipping_option"
							bind:value={shippingOption}
							onchange={(e) => onShippingOptionChange?.(e.currentTarget.value)}
							class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 focus:ring-2 focus:outline-none {shippingOptionError
								? 'border-red-300 focus:border-red-500 focus:ring-red-500/15'
								: 'border-slate-300 focus:border-slate-900 focus:ring-slate-900/10'}"
						>
							{#each shippingOptions as option (option.name)}
								<option value={option.name}>
									{option.name}{option.is_active ? '' : ' (Inactive)'}
								</option>
							{/each}
						</select>
						{#if shippingOptionError}
							<p class="mt-1 text-xs text-red-600">{shippingOptionError}</p>
						{/if}
					</div>
				</div>

				{#if isManualPricing}
					<div class="grid items-center gap-2 sm:grid-cols-12">
						<label for="shipping-cost-input" class="text-xs font-medium text-slate-700 sm:col-span-4">
							Shipping Cost ($)
						</label>
						<div class="sm:col-span-8">
							<input
								id="shipping-cost-input"
								name="shipping_cost"
								type="number"
								min="0"
								step="0.01"
								bind:value={shippingCost}
								class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm tabular-nums text-slate-900 focus:ring-2 focus:outline-none {shippingCostError
									? 'border-red-300 focus:border-red-500 focus:ring-red-500/15'
									: 'border-slate-300 focus:border-slate-900 focus:ring-slate-900/10'}"
							/>
							{#if shippingCostError}
								<p class="mt-1 text-xs text-red-600">{shippingCostError}</p>
							{:else if shippingPriceTaxInclusive && !totals.taxInclusive && !effectiveTaxFreeShipping}
								<p class="mt-1 text-[11px] text-slate-500">
									Includes tax — ex-tax portion shown in Shipping Subtotal.
								</p>
							{/if}
						</div>
					</div>
				{:else}
					<input type="hidden" name="shipping_cost" value={effectiveShippingCost.toFixed(2)} />
				{/if}

				{#if selectedShippingOption}
					<div class="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-xs text-slate-700">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<span class="font-medium text-slate-800">
								{isManualPricing ? 'Manual shipping rate' : 'Calculated shipping rate'}
							</span>
							<div class="flex items-center gap-2">
								{#if effectiveTaxFreeShipping}
									<span class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset">
										Tax-free
									</span>
								{:else if shippingPriceTaxInclusive}
									<span class="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-600/20 ring-inset">
										Inc. tax
									</span>
								{/if}
								<span class="font-semibold tabular-nums text-slate-900">
									{formatShippingAmount(effectiveShippingCost)}
								</span>
							</div>
						</div>

						{#if rawShippingCost !== undefined && Math.abs(rawShippingCost - effectiveShippingCost) >= 0.005}
							<p class="mt-1 text-[11px] text-slate-500 tabular-nums">
								Configured: {formatCurrency(rawShippingCost)} {shippingPriceTaxInclusive ? 'inc. tax' : 'ex. tax'}
								&rarr; {formatCurrency(effectiveShippingCost)} {totals.taxInclusive ? 'inc. tax' : 'ex. tax'} on order
							</p>
						{/if}

						{#if sortedTiers.length > 0}
							<div class="mt-2 flex flex-wrap gap-1.5">
								{#each sortedTiers as tier (tier.id ?? `${tier.min_subtotal}-${tier.sort_order}`)}
									{@const isMatched =
										matchedTier !== null &&
										matchedTier.min_subtotal === tier.min_subtotal &&
										matchedTier.max_subtotal === tier.max_subtotal}
									<span
										class="inline-flex items-center rounded px-2 py-0.5 text-[11px] tabular-nums {isMatched
											? 'bg-slate-900 font-semibold text-white'
											: 'bg-white text-slate-600 ring-1 ring-slate-200 ring-inset'}"
									>
										{formatTierRangeLabel(tier)}: {formatShippingAmount(tier.shipping_cost)}{!effectiveTaxFreeShipping &&
										tier.tax_inclusive
											? ' (inc. tax)'
											: ''}
									</span>
								{/each}
							</div>
						{/if}

						{#if selectedShippingOption.description}
							<p class="mt-1.5 text-slate-500">{selectedShippingOption.description}</p>
						{/if}
					</div>
				{/if}
			</div>
		</section>

		<!-- Order Totals Summary -->
		<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 lg:col-span-6">
			<h3 class="mb-2 text-sm font-semibold text-slate-900">Order Totals</h3>

			<dl class="divide-y divide-slate-200 text-sm">
				<div class="flex items-center justify-between py-3">
					<dt class="text-slate-700">Product Subtotal</dt>
					<dd class="font-medium tabular-nums text-slate-900">
						{formatCurrency(totals.productSubtotal)}
					</dd>
				</div>

				<div class="flex items-center justify-between py-3">
					<dt class="text-slate-700">Shipping Subtotal</dt>
					<dd class="font-medium tabular-nums text-slate-900">
						{formatCurrency(totals.shippingSubtotal)}
					</dd>
				</div>

				<div class="flex items-center justify-between py-3">
					<dt class="text-slate-700">Discount Subtotal</dt>
					<dd class="font-medium tabular-nums text-slate-900">
						-${totals.discountSubtotal.toFixed(2)}
					</dd>
				</div>

				<div class="flex items-center justify-between gap-4 py-3">
					<dt class="space-y-1 text-slate-700">
						<span class="block">Surcharge</span>
						<span class="inline-flex items-center gap-1 text-xs text-slate-500">
							<span>(</span>
							<input
								id="surcharge-percent"
								name="surcharge_percent"
								type="number"
								min="0"
								max="100"
								step="0.01"
								bind:value={surchargePercent}
								aria-label="Surcharge percentage"
								class="w-16 rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-xs tabular-nums text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
							/>
							<span>%)</span>
						</span>
					</dt>
					<dd class="font-medium tabular-nums text-slate-900">
						{formatCurrency(totals.surchargeAmount)}
					</dd>
				</div>

				<div class="py-3">
					<div class="flex items-center justify-between">
						<dt class="text-slate-700">
							<span class="block">Tax Amount</span>
							<span class="block text-xs text-slate-500">
								({totals.taxRate.toFixed(3)} % · {totals.taxInclusive ? 'Inc. tax' : 'Ex. tax'})
							</span>
						</dt>
						<dd class="font-medium tabular-nums text-slate-900">
							{formatCurrency(totals.taxAmount)}
						</dd>
					</div>

					<div class="mt-2.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-xs text-slate-600">
						<div class="space-y-1">
							<div class="flex items-center justify-between gap-2">
								<span>
									Products ({formatCurrency(totals.taxableProductSubtotal)} taxable)
								</span>
								<span class="font-medium tabular-nums text-slate-800">
									{formatCurrency(totals.productTaxAmount)}
								</span>
							</div>

							<div class="flex items-center justify-between gap-2">
								<span>
									Shipping ({effectiveTaxFreeShipping
										? 'Tax-free'
										: `${formatCurrency(totals.taxableShippingSubtotal)} taxable`})
								</span>
								<span class="font-medium tabular-nums text-slate-800">
									{formatCurrency(totals.shippingTaxAmount)}
								</span>
							</div>

							{#if totals.surchargeAmount > 0}
								<div class="flex items-center justify-between gap-2">
									<span>
										Surcharge ({formatCurrency(totals.surchargeAmount)} taxable)
									</span>
									<span class="font-medium tabular-nums text-slate-800">
										{formatCurrency(totals.surchargeTaxAmount)}
									</span>
								</div>
							{/if}
						</div>

						<div class="mt-1.5 border-t border-slate-200/80 pt-1.5 text-[11px] text-slate-500 tabular-nums">
							{#if totals.taxInclusive}
								Included in {formatCurrency(totals.taxableBase)} taxable total
							{:else}
								{formatCurrency(totals.taxableBase)} taxable &times; {totals.taxRate}% = {formatCurrency(
									totals.taxAmount
								)}
							{/if}
						</div>
					</div>
				</div>

				<div class="flex items-center justify-between py-3.5 text-base font-bold text-slate-900">
					<dt>Grand Total</dt>
					<dd class="tabular-nums">{formatCurrency(totals.grandTotal)}</dd>
				</div>

				<div class="flex items-center justify-between pt-3 pb-1 text-slate-900">
					<dt class="font-medium">Amount Owed</dt>
					<dd class="font-semibold tabular-nums">{formatCurrency(totals.amountOwed)}</dd>
				</div>
			</dl>
		</section>
	</div>
</div>
