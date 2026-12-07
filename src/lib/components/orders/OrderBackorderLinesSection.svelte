<script lang="ts">
	import {
		DEFAULT_TAX_RATE,
		formatCurrency,
		getOrderDisplayNumber,
		type OrderLineDraft
	} from '#lib/orders/constants.ts';
	import {
		computeDraftBackorderItems,
		type LinkedBackorderSummary
	} from '#lib/orders/maropost-order.ts';
	import type { ProductStockInfo } from '#lib/orders/product-stock.ts';

	interface Props {
		lines: OrderLineDraft[];
		stockBySku: Record<string, ProductStockInfo>;
		taxInclusive: boolean;
		taxRate?: number | string;
		childBackorders?: LinkedBackorderSummary[];
		readOnly?: boolean;
		onRemoveFromBackorder?: (clientKey: string) => void;
	}

	let {
		lines,
		stockBySku,
		taxInclusive,
		taxRate = DEFAULT_TAX_RATE,
		childBackorders = [],
		readOnly = false,
		onRemoveFromBackorder
	}: Props = $props();

	let failedImageUrls = $state<Record<string, boolean>>({});

	const draftBackorder = $derived(
		computeDraftBackorderItems(lines, stockBySku, { taxInclusive, taxRate })
	);

	const totalLinkedBackorderUnits = $derived(
		childBackorders.reduce(
			(sum, bo) => sum + bo.lines.reduce((lineSum, item) => lineSum + item.qty, 0),
			0
		)
	);

	const totalBackorderUnits = $derived(
		draftBackorder.totalBackorderQty + totalLinkedBackorderUnits
	);

	const hasBackorderContent = $derived(
		draftBackorder.items.length > 0 || childBackorders.length > 0
	);

	function linkedStatusBadgeClass(status: string): string {
		switch (status) {
			case 'Completed':
			case 'Dispatched':
				return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
			case 'Cancelled':
				return 'bg-red-50 text-red-700 ring-red-600/20';
			case 'Quote':
				return 'bg-cyan-50 text-cyan-700 ring-cyan-600/20';
			case 'Backorder':
				return 'bg-orange-100 text-orange-800 ring-orange-600/25';
			default:
				return 'bg-slate-100 text-slate-700 ring-slate-500/20';
		}
	}
</script>

{#if hasBackorderContent}
	<section
		aria-label="Backorder Order Items"
		class="rounded-2xl border border-orange-200 bg-white shadow-xs"
	>
		<!-- Orange Banner Header -->
		<div class="relative overflow-hidden rounded-t-2xl bg-gradient-to-r from-orange-800 via-amber-700 to-orange-600 px-5 py-4 text-white sm:px-6">
			<svg
				class="pointer-events-none absolute top-0 right-0 h-full w-64 text-amber-300/25"
				viewBox="0 0 260 80"
				preserveAspectRatio="none"
				fill="currentColor"
				aria-hidden="true"
			>
				<path d="M90 80C140 52 175 18 260 0v80H90z" />
				<path d="M145 80C188 55 215 34 260 22v58H145z" class="text-orange-400/25" />
			</svg>

			<div class="relative flex flex-wrap items-start justify-between gap-3">
				<div class="flex items-start gap-3.5">
					<div
						class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/20"
						aria-hidden="true"
					>
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z"
							/>
						</svg>
					</div>

					<div>
						<div class="flex flex-wrap items-center gap-2">
							<h2 class="text-lg font-bold tracking-tight text-white">Backorder Order Items</h2>
							{#if totalBackorderUnits > 0}
								<span class="inline-flex items-center rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-white ring-1 ring-white/25">
									{totalBackorderUnits} unit{totalBackorderUnits === 1 ? '' : 's'}
								</span>
							{/if}
						</div>
						<p class="mt-0.5 text-xs text-orange-100">
							Items with insufficient Maropost stock are tracked locally as Backorder ($0.00 shipping) and are not sent as backorders to Maropost.
						</p>
					</div>
				</div>
			</div>
		</div>

		<div class="space-y-6 p-5 sm:p-6">
			{#if draftBackorder.items.length > 0}
				<div class="space-y-3">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div>
							<h3 class="text-sm font-semibold text-slate-900">
								Pending Backorder Split ({draftBackorder.items.length} line{draftBackorder.items.length === 1 ? '' : 's'})
							</h3>
							<p class="text-xs text-slate-500">
								Out-of-stock quantities from Order Lines above that will be held locally when pushing to Maropost.
							</p>
						</div>
						<span class="inline-flex items-center rounded-full bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-800 ring-1 ring-orange-600/20 ring-inset">
							Local Backorder ($0.00 shipping)
						</span>
					</div>

					<!-- Desktop Table -->
					<div class="hidden overflow-x-auto md:block">
						<table class="min-w-full border-collapse text-left text-sm">
							<thead>
								<tr class="bg-orange-50/80 text-xs font-semibold text-orange-950">
									<th class="w-12 rounded-l-lg px-2 py-2.5 text-center">#</th>
									<th class="min-w-[240px] px-3 py-2.5">SKU / Product</th>
									<th class="w-24 px-2 py-2.5 text-right">Ordered</th>
									<th class="w-24 px-2 py-2.5 text-right">Avail</th>
									<th class="w-24 px-2 py-2.5 text-right">In Stock</th>
									<th class="w-28 px-2 py-2.5 text-right">Backorder Qty</th>
									<th class="w-28 px-3 py-2.5 text-right">Unit Price</th>
									<th class="w-28 px-3 py-2.5 text-right">Backorder Total</th>
									{#if !readOnly && onRemoveFromBackorder}
										<th class="w-24 rounded-r-lg px-2 py-2.5 text-right"></th>
									{/if}
								</tr>
							</thead>
							<tbody class="divide-y divide-orange-100">
								{#each draftBackorder.items as item, idx (item.clientKey)}
									{@const hasValidImage = Boolean(item.imageUrl && !failedImageUrls[item.imageUrl])}
									<tr class="hover:bg-orange-50/30">
										<td class="px-2 py-3 text-center text-xs font-semibold tabular-nums text-slate-500">
											{idx + 1}
										</td>
										<td class="px-3 py-3">
											<div class="flex items-center gap-2.5">
												{#if hasValidImage && item.imageUrl}
													<img
														src={item.imageUrl}
														alt={item.name}
														onerror={() => {
															if (item.imageUrl) {
																failedImageUrls = { ...failedImageUrls, [item.imageUrl]: true };
															}
														}}
														class="h-10 w-10 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
													/>
												{/if}
												<div class="min-w-0">
													<div class="font-mono text-xs font-semibold text-slate-900">{item.sku}</div>
													<div class="truncate text-sm text-slate-700">{item.name}</div>
													{#if item.lineNote}
														<div class="truncate text-xs text-slate-500">Note: {item.lineNote}</div>
													{/if}
												</div>
											</div>
										</td>
										<td class="px-2 py-3 text-right font-medium tabular-nums text-slate-700">
											{item.orderedQty}
										</td>
										<td class="px-2 py-3 text-right font-medium tabular-nums text-amber-700">
											{item.availableQty}
										</td>
										<td class="px-2 py-3 text-right font-medium tabular-nums text-emerald-700">
											{item.fulfillQty}
										</td>
										<td class="px-2 py-3 text-right">
											<span class="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-bold tabular-nums text-orange-800 ring-1 ring-orange-600/25 ring-inset">
												{item.backorderQty}
											</span>
										</td>
										<td class="px-3 py-3 text-right tabular-nums text-slate-700">
											{formatCurrency(item.unitPrice, 2)}
										</td>
										<td class="px-3 py-3 text-right font-semibold tabular-nums text-slate-900">
											{formatCurrency(item.lineTotal, 2)}
										</td>
										{#if !readOnly && onRemoveFromBackorder}
											<td class="px-2 py-3 text-right">
												<button
													type="button"
													onclick={() => onRemoveFromBackorder(item.clientKey)}
													title="Untick Backorder on this line (ignore Maropost stock shortage)"
													class="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
												>
													Ignore
												</button>
											</td>
										{/if}
									</tr>
								{/each}
							</tbody>
						</table>
					</div>

					<!-- Mobile Cards -->
					<div class="space-y-2.5 md:hidden">
						{#each draftBackorder.items as item (item.clientKey)}
							<div class="rounded-xl border border-orange-200/80 bg-orange-50/30 p-3.5 text-xs">
								<div class="flex items-start justify-between gap-2">
									<div class="min-w-0">
										<div class="font-mono font-semibold text-slate-900">{item.sku}</div>
										<div class="text-sm font-medium text-slate-800">{item.name}</div>
									</div>
									<span class="inline-flex shrink-0 items-center rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold tabular-nums text-orange-800 ring-1 ring-orange-600/25 ring-inset">
										BKO: {item.backorderQty}
									</span>
								</div>
								<div class="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-white px-2.5 py-2 text-[11px] ring-1 ring-orange-100">
									<div>
										<span class="block text-slate-400">Ordered</span>
										<span class="font-semibold tabular-nums text-slate-800">{item.orderedQty}</span>
									</div>
									<div>
										<span class="block text-slate-400">Avail / In Stock</span>
										<span class="font-semibold tabular-nums text-slate-800">
											{item.availableQty} / {item.fulfillQty}
										</span>
									</div>
									<div class="text-right">
										<span class="block text-slate-400">Backorder Total</span>
										<span class="font-semibold tabular-nums text-slate-900">
											{formatCurrency(item.lineTotal, 2)}
										</span>
									</div>
								</div>
								{#if !readOnly && onRemoveFromBackorder}
									<div class="mt-2.5 flex justify-end">
										<button
											type="button"
											onclick={() => onRemoveFromBackorder(item.clientKey)}
											class="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
										>
											Remove from Backorder
										</button>
									</div>
								{/if}
							</div>
						{/each}
					</div>

					<div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orange-200/80 bg-orange-50/60 px-4 py-3 text-xs">
						<div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-orange-950">
							<span>
								Backorder Qty: <strong class="tabular-nums">{draftBackorder.totalBackorderQty}</strong>
							</span>
							<span>
								Sending Now Qty: <strong class="tabular-nums">{draftBackorder.totalFulfillQty}</strong>
							</span>
							<span>Shipping: <strong>$0.00</strong></span>
						</div>
						<div class="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
							<span class="text-slate-600">
								Subtotal: <strong class="text-slate-900">{formatCurrency(draftBackorder.productSubtotal, 2)}</strong>
							</span>
							{#if !taxInclusive}
								<span class="text-slate-600">
									GST: <strong class="text-slate-900">{formatCurrency(draftBackorder.taxAmount, 2)}</strong>
								</span>
							{/if}
							<span class="text-sm font-bold text-orange-950">
								Backorder Total: {formatCurrency(draftBackorder.grandTotal, 2)}
							</span>
						</div>
					</div>
				</div>
			{/if}

			{#if childBackorders.length > 0}
				<div class="space-y-4 {draftBackorder.items.length > 0 ? 'border-t border-slate-200 pt-5' : ''}">
					<div class="flex items-center justify-between gap-2">
						<div>
							<h3 class="text-sm font-semibold text-slate-900">
								Saved Linked Backorder{childBackorders.length === 1 ? '' : 's'}
							</h3>
							<p class="text-xs text-slate-500">
								Backorder records created from this order and held locally ($0.00 shipping).
							</p>
						</div>
					</div>

					{#each childBackorders as backorder (backorder.id)}
						{@const backorderDisplayId = getOrderDisplayNumber(backorder)}
						{@const showBackorderRef =
							backorder.maropostOrderId &&
							backorder.maropostOrderId.trim().toLowerCase() !==
								backorder.orderNumber.trim().toLowerCase()}
						<div class="overflow-hidden rounded-xl border border-orange-200 bg-orange-50/20">
							<div class="flex flex-wrap items-center justify-between gap-2 border-b border-orange-200 bg-orange-50/80 px-4 py-2.5">
								<div class="flex flex-wrap items-center gap-2 text-xs">
									<span class="font-mono font-bold text-slate-900">{backorderDisplayId}</span>
									{#if showBackorderRef}
										<span class="font-mono text-[11px] text-slate-500">
											Ref: {backorder.orderNumber}
										</span>
									{/if}
									<span class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset {linkedStatusBadgeClass(backorder.status)}">
										{backorder.status}
									</span>
									{#if backorder.maropostOrderId}
										<span class="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
											Maropost
										</span>
									{/if}
								</div>

								<div class="flex items-center gap-3 text-xs">
									<span class="font-semibold tabular-nums text-slate-900">
										Total: {formatCurrency(backorder.grandTotal, 2)} ($0.00 shipping)
									</span>
									<a
										href={`/admin/orders/${backorder.id}`}
										class="inline-flex items-center rounded-lg border border-orange-300 bg-white px-2.5 py-1 font-semibold text-orange-900 transition-colors hover:bg-orange-100/60"
									>
										Open Backorder &rarr;
									</a>
								</div>
							</div>

							{#if backorder.lines.length === 0}
								<p class="px-4 py-3 text-xs text-slate-500">No line items recorded on this backorder.</p>
							{:else}
								<div class="overflow-x-auto">
									<table class="min-w-full divide-y divide-orange-100 text-left text-xs">
										<thead class="bg-white/70 text-[11px] font-semibold text-slate-500">
											<tr>
												<th class="w-10 px-3 py-2 text-center">#</th>
												<th class="px-3 py-2">SKU / Product</th>
												<th class="px-3 py-2 text-right">Qty</th>
												<th class="px-3 py-2 text-right">Unit Price</th>
												<th class="px-3 py-2 text-right">Line Total</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-orange-100 bg-white">
											{#each backorder.lines as line, lineIdx (line.id)}
												<tr>
													<td class="px-3 py-2 text-center tabular-nums text-slate-400">
														{lineIdx + 1}
													</td>
													<td class="px-3 py-2">
														<div class="font-mono font-semibold text-slate-900">{line.sku}</div>
														<div class="text-slate-600">{line.name}</div>
														{#if line.lineNote}
															<div class="text-[11px] text-slate-400">Note: {line.lineNote}</div>
														{/if}
													</td>
													<td class="px-3 py-2 text-right font-semibold tabular-nums text-orange-800">
														{line.qty}
													</td>
													<td class="px-3 py-2 text-right tabular-nums text-slate-600">
														{formatCurrency(line.unitPrice, 2)}
													</td>
													<td class="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
														{formatCurrency(line.lineTotal, 2)}
													</td>
												</tr>
											{/each}
										</tbody>
									</table>
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</div>
	</section>
{/if}
