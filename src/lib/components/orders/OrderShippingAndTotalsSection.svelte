<script lang="ts">
	import {
		ORDER_FIELD_LIMITS,
		SHIPPING_OPTION_OPTIONS,
		formatCurrency,
		type OrderTotalsSummary,
		type ShippingOption
	} from '#lib/orders/constants.ts';

	interface Props {
		customerInstructions: string;
		internalNotes: string;
		shippingOption: ShippingOption;
		surchargePercent: string;
		totals: OrderTotalsSummary;
	}

	let {
		customerInstructions = $bindable(),
		internalNotes = $bindable(),
		shippingOption = $bindable(),
		surchargePercent = $bindable(),
		totals
	}: Props = $props();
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
		<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 lg:col-span-6 lg:self-start">
			<h3 class="mb-4 border-b border-slate-100 pb-3 text-sm font-semibold text-slate-900">
				Shipping
			</h3>

			<div class="grid items-center gap-2 text-sm sm:grid-cols-12">
				<label for="shipping-option" class="text-xs font-medium text-slate-700 sm:col-span-4">
					Shipping Option
				</label>
				<div class="sm:col-span-8">
					<select
						id="shipping-option"
						name="shipping_option"
						bind:value={shippingOption}
						class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					>
						{#each SHIPPING_OPTION_OPTIONS as option (option)}
							<option value={option}>{option}</option>
						{/each}
					</select>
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
