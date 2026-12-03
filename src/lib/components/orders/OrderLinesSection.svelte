<script lang="ts">
	import { calculateLineMetrics } from '#lib/orders/calculations.ts';
	import {
		ORDER_FIELD_LIMITS,
		ORDER_LINE_STATUS_OPTIONS,
		WAREHOUSE_OPTIONS,
		createEmptyOrderLine,
		formatCurrency,
		type OrderLineDraft
	} from '#lib/orders/constants.ts';

	interface Props {
		mode: 'create' | 'edit';
		lines: OrderLineDraft[];
		taxInclusive: boolean;
		lineError?: string | null;
	}

	let {
		mode,
		lines = $bindable(),
		taxInclusive = $bindable(),
		lineError = null
	}: Props = $props();

	let openNotes = $state<Record<string, boolean>>({});

	function addLineAfter(index?: number) {
		const newLine = createEmptyOrderLine();
		if (index === undefined || index < 0 || index >= lines.length) {
			lines = [...lines, newLine];
		} else {
			lines = [...lines.slice(0, index + 1), newLine, ...lines.slice(index + 1)];
		}
	}

	function removeLine(clientKey: string) {
		if (lines.length <= 1) {
			lines = [createEmptyOrderLine()];
			return;
		}
		lines = lines.filter((item) => item.clientKey !== clientKey);
	}

	function toggleNote(clientKey: string) {
		openNotes = {
			...openNotes,
			[clientKey]: !openNotes[clientKey]
		};
	}

	function warehouseOptionsFor(value: string): string[] {
		return WAREHOUSE_OPTIONS.includes(value as (typeof WAREHOUSE_OPTIONS)[number])
			? [...WAREHOUSE_OPTIONS]
			: [value, ...WAREHOUSE_OPTIONS];
	}
</script>

<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
	<div class="mb-4 flex flex-wrap items-start justify-between gap-3">
		<div>
			<h2 class="text-base font-semibold text-slate-900">Order Lines</h2>
			<p class="mt-0.5 text-xs text-slate-500">
				Search for products to add to an order by SKU or Name. To backorder an order line enter a
				qty in the "BKO" column. To remove an order line enter "0" in the qty column and save.
			</p>
		</div>

		<label class="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700 select-none">
			<input
				name="tax_inclusive"
				type="checkbox"
				bind:checked={taxInclusive}
				class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
			/>
			<span>Tax Inclusive</span>
		</label>
	</div>

	{#if lineError}
		<div class="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700" role="alert">
			{lineError}
		</div>
	{/if}

	<!-- Desktop Table -->
	<div class="hidden overflow-x-auto md:block">
		<table class="min-w-full border-collapse text-left text-sm">
			<thead>
				<tr class="border-y border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-700">
					<th class="w-9 px-2 py-2.5 text-center">
						<button
							type="button"
							onclick={() => addLineAfter()}
							title="Add order line"
							aria-label="Add order line"
							class="inline-flex h-6 w-6 items-center justify-center rounded font-bold text-sky-600 transition-colors hover:bg-sky-50 hover:text-sky-700"
						>
							+
						</button>
					</th>
					<th class="w-24 px-2 py-2.5">Status</th>
					<th class="w-20 px-2 py-2.5">Qty</th>
					<th class="w-20 px-2 py-2.5">BKO</th>
					<th class="min-w-[140px] px-2 py-2.5">SKU</th>
					<th class="min-w-[200px] px-2 py-2.5">Name</th>
					<th class="w-36 px-2 py-2.5">Warehouse</th>
					<th class="w-32 px-2 py-2.5">Price</th>
					<th class="w-24 px-2 py-2.5">Disc%</th>
					<th class="w-28 px-2 py-2.5">Coupon</th>
					<th class="w-24 px-2 py-2.5 text-right">Total</th>
					<th class="w-16 px-2 py-2.5 text-center" title="Tax Free">TF</th>
				</tr>
			</thead>
			<tbody class="divide-y divide-slate-200">
				{#each lines as line, idx (line.clientKey)}
					{@const metrics = calculateLineMetrics(line)}
					{@const markedForRemoval = line.id !== null && line.qty.trim() === '0' && (line.bko.trim() === '' || line.bko.trim() === '0')}
					<tr class="align-middle {markedForRemoval ? 'bg-red-50/50' : 'hover:bg-slate-50/50'}">
						<td class="px-2 py-2.5 text-center">
							<div class="inline-flex items-center gap-0.5">
								<button
									type="button"
									onclick={() => addLineAfter(idx)}
									title="Insert line below"
									aria-label="Insert line below"
									class="inline-flex h-6 w-6 items-center justify-center rounded font-bold text-sky-600 transition-colors hover:bg-sky-50 hover:text-sky-700"
								>
									+
								</button>
								{#if lines.length > 1}
									<button
										type="button"
										onclick={() => removeLine(line.clientKey)}
										title="Remove line"
										aria-label="Remove line"
										class="inline-flex h-6 w-5 items-center justify-center rounded text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
									>
										&times;
									</button>
								{/if}
							</div>
						</td>

						<td class="px-2 py-2.5">
							{#if mode === 'edit'}
								<select
									bind:value={line.status}
									aria-label="Line status"
									class="block w-full rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-800 focus:border-slate-900 focus:outline-none"
								>
									{#each ORDER_LINE_STATUS_OPTIONS as statusOption (statusOption)}
										<option value={statusOption}>{statusOption}</option>
									{/each}
								</select>
							{:else}
								<span class="text-xs font-medium text-slate-700">
									{Number(line.bko) > 0 ? 'Backorder' : line.status}
								</span>
							{/if}
						</td>

						<td class="px-2 py-2.5">
							<input
								type="number"
								min="0"
								step="1"
								bind:value={line.qty}
								aria-label="Quantity"
								class="block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
							{#if markedForRemoval}
								<span class="mt-0.5 block text-[10px] font-medium text-red-600">Remove on save</span>
							{/if}
						</td>

						<td class="px-2 py-2.5">
							<input
								type="number"
								min="0"
								step="1"
								bind:value={line.bko}
								aria-label="Backorder quantity"
								class="block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
						</td>

						<td class="px-2 py-2.5">
							<input
								type="text"
								maxlength={ORDER_FIELD_LIMITS.sku}
								bind:value={line.sku}
								aria-label="SKU"
								placeholder="SKU"
								class="block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
						</td>

						<td class="px-2 py-2.5">
							<input
								type="text"
								maxlength={ORDER_FIELD_LIMITS.line_name}
								bind:value={line.name}
								aria-label="Product name"
								placeholder="Product name"
								class="block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
						</td>

						<td class="px-2 py-2.5">
							<select
								bind:value={line.warehouse}
								aria-label="Warehouse"
								class="block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							>
								{#each warehouseOptionsFor(line.warehouse) as wh (wh)}
									<option value={wh}>{wh}</option>
								{/each}
							</select>
						</td>

						<td class="px-2 py-2.5">
							<div class="flex items-center gap-1">
								<span class="text-xs text-slate-500">$</span>
								<input
									type="number"
									min="0"
									step="0.01"
									bind:value={line.unit_price}
									aria-label="Unit price"
									class="block min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
								/>
								<button
									type="button"
									onclick={() => toggleNote(line.clientKey)}
									title={openNotes[line.clientKey] || line.line_note ? 'Edit line note' : 'Add line note'}
									aria-label="Toggle line note"
									class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors {line.line_note ||
									openNotes[line.clientKey]
										? 'bg-sky-50 text-sky-700'
										: 'text-sky-600 hover:bg-slate-100'}"
								>
									<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
										<path stroke-linecap="round" stroke-linejoin="round" d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
										<path stroke-linecap="round" stroke-linejoin="round" d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
									</svg>
								</button>
							</div>
						</td>

						<td class="px-2 py-2.5">
							<div class="flex items-center gap-1">
								<input
									type="number"
									min="0"
									max="100"
									step="0.01"
									bind:value={line.discount_percent}
									aria-label="Discount percentage"
									class="block min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
								/>
								<span class="text-xs text-slate-500">%</span>
							</div>
						</td>

						<td class="px-2 py-2.5">
							<div class="flex items-center gap-1">
								<span class="text-xs text-slate-500">$</span>
								<input
									type="number"
									min="0"
									step="0.01"
									bind:value={line.coupon_discount}
									aria-label="Coupon discount"
									class="block min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
								/>
							</div>
						</td>

						<td class="px-2 py-2.5 text-right font-medium tabular-nums text-slate-900">
							{formatCurrency(metrics.lineTotal, 3)}
						</td>

						<td class="px-2 py-2.5 text-center">
							<input
								type="checkbox"
								bind:checked={line.tax_free}
								aria-label="Tax Free line"
								class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
							/>
						</td>
					</tr>

					{#if openNotes[line.clientKey] || line.line_note}
						<tr class="bg-slate-50/60">
							<td></td>
							<td colspan="11" class="px-2 py-2">
								<div class="flex items-center gap-2">
									<label for={`note-${line.clientKey}`} class="text-xs font-medium text-slate-500">
										Line Note:
									</label>
									<input
										id={`note-${line.clientKey}`}
										type="text"
										maxlength={ORDER_FIELD_LIMITS.line_note}
										bind:value={line.line_note}
										placeholder="Optional note or price override reason..."
										class="block flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
									/>
								</div>
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>

	<!-- Mobile Card Editor -->
	<div class="space-y-3 md:hidden">
		{#each lines as line, idx (line.clientKey)}
			{@const metrics = calculateLineMetrics(line)}
			<div class="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-3">
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-slate-700">
						Line #{idx + 1} · {line.status}
					</span>
					<div class="flex items-center gap-2">
						<span class="text-sm font-semibold tabular-nums text-slate-900">
							{formatCurrency(metrics.lineTotal, 3)}
						</span>
						{#if lines.length > 1}
							<button
								type="button"
								onclick={() => removeLine(line.clientKey)}
								class="rounded border border-red-200 bg-white px-2 py-0.5 text-xs font-medium text-red-600"
							>
								Remove
							</button>
						{/if}
					</div>
				</div>

				<div class="grid grid-cols-2 gap-2.5">
					<div>
						<label class="block text-xs font-medium text-slate-600">
							SKU
							<input
								type="text"
								maxlength={ORDER_FIELD_LIMITS.sku}
								bind:value={line.sku}
								class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
							/>
						</label>
					</div>
					<div>
						<label class="block text-xs font-medium text-slate-600">
							Warehouse
							<select
								bind:value={line.warehouse}
								class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"
							>
								{#each warehouseOptionsFor(line.warehouse) as wh (wh)}
									<option value={wh}>{wh}</option>
								{/each}
							</select>
						</label>
					</div>
				</div>

				<div>
					<label class="block text-xs font-medium text-slate-600">
						Name
						<input
							type="text"
							maxlength={ORDER_FIELD_LIMITS.line_name}
							bind:value={line.name}
							class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
						/>
					</label>
				</div>

				<div class="grid grid-cols-3 gap-2">
					<label class="block text-xs font-medium text-slate-600">
						Qty
						<input
							type="number"
							min="0"
							step="1"
							bind:value={line.qty}
							class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums"
						/>
					</label>
					<label class="block text-xs font-medium text-slate-600">
						BKO
						<input
							type="number"
							min="0"
							step="1"
							bind:value={line.bko}
							class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums"
						/>
					</label>
					<label class="block text-xs font-medium text-slate-600">
						Price ($)
						<input
							type="number"
							min="0"
							step="0.01"
							bind:value={line.unit_price}
							class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums"
						/>
					</label>
				</div>

				<div class="grid grid-cols-3 items-end gap-2">
					<label class="block text-xs font-medium text-slate-600">
						Disc%
						<input
							type="number"
							min="0"
							max="100"
							step="0.01"
							bind:value={line.discount_percent}
							class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums"
						/>
					</label>
					<label class="block text-xs font-medium text-slate-600">
						Coupon ($)
						<input
							type="number"
							min="0"
							step="0.01"
							bind:value={line.coupon_discount}
							class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums"
						/>
					</label>
					<label class="inline-flex min-h-9 items-center gap-2 text-xs font-medium text-slate-700">
						<input
							type="checkbox"
							bind:checked={line.tax_free}
							class="h-4 w-4 rounded border-slate-300 text-slate-900"
						/>
						<span>Tax Free</span>
					</label>
				</div>
			</div>
		{/each}

		<button
			type="button"
			onclick={() => addLineAfter()}
			class="flex min-h-10 w-full items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white text-sm font-medium text-sky-700 hover:bg-slate-50"
		>
			+ Add Order Line
		</button>
	</div>
</section>
