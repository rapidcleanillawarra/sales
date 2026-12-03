<script lang="ts">
	import {
		ORDER_FIELD_LIMITS,
		SHIPPING_OPTION_OPTIONS,
		formatCurrency,
		type OrderTotalsSummary
	} from '#lib/orders/constants.ts';

	interface Props {
		customerInstructions: string;
		internalNotes: string;
		shippingWeight: string;
		shippingOption: string;
		shippingDiscountAmount: string;
		shippingDiscountPercent: string;
		shippingCost: string;
		taxFreeShipping: boolean;
		signatureRequired: boolean;
		surchargePercent: string;
		totals: OrderTotalsSummary;
		fieldErrors?: Record<string, string>;
	}

	let {
		customerInstructions = $bindable(),
		internalNotes = $bindable(),
		shippingWeight = $bindable(),
		shippingOption = $bindable(),
		shippingDiscountAmount = $bindable(),
		shippingDiscountPercent = $bindable(),
		shippingCost = $bindable(),
		taxFreeShipping = $bindable(),
		signatureRequired = $bindable(),
		surchargePercent = $bindable(),
		totals,
		fieldErrors = {}
	}: Props = $props();

	const shippingOptions = $derived(
		SHIPPING_OPTION_OPTIONS.includes(shippingOption as (typeof SHIPPING_OPTION_OPTIONS)[number])
			? [...SHIPPING_OPTION_OPTIONS]
			: [shippingOption, ...SHIPPING_OPTION_OPTIONS]
	);

	function handleDiscountAmountInput(e: Event) {
		const raw = (e.currentTarget as HTMLInputElement).value;
		shippingDiscountAmount = raw;
		const cost = Number(shippingCost);
		const amt = Number(raw);
		if (Number.isFinite(cost) && cost > 0 && Number.isFinite(amt) && amt >= 0) {
			const pct = Math.min(100, (amt / cost) * 100);
			shippingDiscountPercent = pct.toFixed(2).replace(/\.00$/, '');
		} else if (!raw.trim() || amt === 0) {
			shippingDiscountPercent = '0';
		}
	}

	function handleDiscountPercentInput(e: Event) {
		const raw = (e.currentTarget as HTMLInputElement).value;
		shippingDiscountPercent = raw;
		const cost = Number(shippingCost);
		const pct = Number(raw);
		if (Number.isFinite(cost) && cost >= 0 && Number.isFinite(pct) && pct >= 0) {
			const clampedPct = Math.min(100, pct);
			shippingDiscountAmount = ((cost * clampedPct) / 100).toFixed(2);
		}
	}

	function handleShippingCostInput(e: Event) {
		const raw = (e.currentTarget as HTMLInputElement).value;
		shippingCost = raw;
		const cost = Number(raw);
		const pct = Number(shippingDiscountPercent);
		if (Number.isFinite(cost) && cost >= 0 && Number.isFinite(pct) && pct > 0) {
			shippingDiscountAmount = ((cost * Math.min(100, pct)) / 100).toFixed(2);
		}
	}
</script>

<div class="space-y-6">
	<!-- Notes Section (Screenshot 4) -->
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

	<!-- Shipping & Totals Section (Screenshot 5) -->
	<div class="grid gap-6 lg:grid-cols-12">
		<!-- Shipping Card -->
		<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 lg:col-span-6">
			<h3 class="mb-4 border-b border-slate-100 pb-3 text-sm font-semibold text-slate-900">
				Shipping
			</h3>

			<div class="space-y-4 text-sm">
				<div class="grid items-center gap-2 sm:grid-cols-12">
					<label for="shipping-weight" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Shipping Weight
					</label>
					<div class="flex items-center gap-1.5 sm:col-span-8">
						<input
							id="shipping-weight"
							name="shipping_weight"
							type="number"
							min="0"
							step="0.0001"
							bind:value={shippingWeight}
							class="block w-32 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<span class="text-sm text-slate-700">kg</span>
					</div>
				</div>

				<div class="space-y-1.5">
					<div class="flex flex-col gap-2 sm:flex-row sm:items-center">
						<label for="shipping-option" class="sr-only">Shipping Option</label>
						<select
							id="shipping-option"
							name="shipping_option"
							bind:value={shippingOption}
							class="block min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each shippingOptions as option (option)}
								<option value={option}>{option}</option>
							{/each}
						</select>

						<button
							type="button"
							disabled
							title="Shipping calculation will be implemented in a later phase"
							class="inline-flex min-h-9 shrink-0 cursor-not-allowed items-center justify-center rounded-lg border border-slate-300 bg-slate-100 px-3.5 py-1.5 text-sm font-medium text-slate-500"
						>
							Calculate shipping
						</button>
					</div>
					<p class="text-[11px] text-slate-500">
						Automated shipping calculation is deferred for a later phase; enter shipping cost
						manually below.
					</p>
				</div>

				<div class="grid items-center gap-2 sm:grid-cols-12">
					<label for="shipping-discount-amount" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Shipping Discount
					</label>
					<div class="flex flex-wrap items-center gap-2 sm:col-span-8">
						<div class="flex items-center gap-1">
							<span class="text-sm text-slate-600">-$</span>
							<input
								id="shipping-discount-amount"
								name="shipping_discount_amount"
								type="number"
								min="0"
								step="0.01"
								value={shippingDiscountAmount}
								oninput={handleDiscountAmountInput}
								class="block w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
						</div>
						<div class="flex items-center gap-1">
							<span class="text-sm text-slate-600">(</span>
							<input
								id="shipping-discount-percent"
								name="shipping_discount_percent"
								type="number"
								min="0"
								max="100"
								step="0.01"
								value={shippingDiscountPercent}
								oninput={handleDiscountPercentInput}
								aria-label="Shipping discount percentage"
								class="block w-18 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
							<span class="text-sm text-slate-600">%)</span>
						</div>
					</div>
				</div>

				<div class="grid items-start gap-2 sm:grid-cols-12">
					<label for="shipping-cost" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
						Shipping Cost
					</label>
					<div class="sm:col-span-8">
						<div class="flex items-center gap-1">
							<span class="text-sm text-slate-600">$</span>
							<input
								id="shipping-cost"
								name="shipping_cost"
								type="number"
								min="0"
								step="0.01"
								value={shippingCost}
								oninput={handleShippingCostInput}
								class="block w-32 rounded-lg border bg-white px-2.5 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.shipping_cost
									? 'border-red-400'
									: 'border-slate-300'}"
							/>
						</div>
						{#if fieldErrors.shipping_cost}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.shipping_cost}</p>
						{/if}
					</div>
				</div>

				<div class="grid items-center gap-2 sm:grid-cols-12">
					<div class="sm:col-span-4"></div>
					<div class="space-y-2 sm:col-span-8">
						<label class="flex cursor-pointer items-center gap-2 text-sm text-slate-700 select-none">
							<input
								name="tax_free_shipping"
								type="checkbox"
								bind:checked={taxFreeShipping}
								class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
							/>
							<span>Tax Free shipping?</span>
						</label>

						<label class="flex cursor-pointer items-center gap-2 text-sm text-slate-700 select-none">
							<input
								name="signature_required"
								type="checkbox"
								bind:checked={signatureRequired}
								class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
							/>
							<span>Signature Required?</span>
						</label>
					</div>
				</div>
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

				<div class="flex items-center justify-between py-3">
					<dt class="text-slate-700">
						<span class="block">Tax Amount</span>
						<span class="block text-xs text-slate-500">({totals.taxRate.toFixed(3)} %)</span>
					</dt>
					<dd class="font-medium tabular-nums text-slate-900">
						{formatCurrency(totals.taxAmount)}
					</dd>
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
