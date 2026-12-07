<script lang="ts">
	import { untrack } from 'svelte';
	import {
		calculateLineGrossProfit,
		calculateLineMetrics,
		roundTo
	} from '#lib/orders/calculations.ts';
	import {
		formatCurrency,
		getOrderDisplayNumber,
		type OrderLineDiscountType,
		type OrderLineDraft
	} from '#lib/orders/constants.ts';
	import {
		computeDraftBackorderItems,
		type LinkedBackorderSummary
	} from '#lib/orders/maropost-order.ts';
	import type { ProductStockInfo } from '#lib/orders/product-stock.ts';

	interface BackorderDisplayRow {
		key: string;
		index: number;
		sku: string;
		name: string;
		imageUrl: string | null;
		lineNote: string;
		qty: number;
		splitContext: string | null;
		unitPrice: number;
		buyPrice: number | null;
		discountType: OrderLineDiscountType;
		discountPercent: number;
		discountAmount: number;
		appliedDiscount: number;
		couponDiscount: number;
		lineTotal: number;
		lineProfit: number | null;
		marginPercent: number | null;
		taxFree: boolean;
		actionClientKey: string | null;
	}

	interface Props {
		lines: OrderLineDraft[];
		stockBySku: Record<string, ProductStockInfo>;
		taxInclusive: boolean;
		taxRate: string | number;
		childBackorders: LinkedBackorderSummary[];
		readOnly?: boolean;
		onRemoveFromBackorder?: (clientKey: string) => void;
	}

	let {
		lines,
		stockBySku,
		taxInclusive,
		taxRate,
		childBackorders,
		readOnly = false,
		onRemoveFromBackorder
	}: Props = $props();

	let linkedStockBySku = $state<Record<string, ProductStockInfo>>({});
	let loadingLinkedSkus = $state<Record<string, boolean>>({});
	let fetchedLinkedSkus = $state<Record<string, boolean>>({});
	let failedImages = $state<Record<string, boolean>>({});

	const effectiveStockBySku = $derived<Record<string, ProductStockInfo>>({
		...linkedStockBySku,
		...stockBySku
	});

	const draftBackorder = $derived(
		computeDraftBackorderItems(lines, stockBySku, { taxInclusive, taxRate })
	);

	const pendingDisplayRows = $derived<BackorderDisplayRow[]>(
		draftBackorder.items.map((item, idx) => ({
			key: item.clientKey,
			index: idx + 1,
			sku: item.sku,
			name: item.name,
			imageUrl: item.imageUrl,
			lineNote: item.lineNote,
			qty: item.backorderQty,
			splitContext: `${item.orderedQty} ordered · ${item.fulfillQty} fulfill`,
			unitPrice: item.unitPrice,
			buyPrice: item.buyPrice,
			discountType: item.discountType,
			discountPercent: item.discountPercent,
			discountAmount: item.discountAmount,
			appliedDiscount: item.appliedDiscount,
			couponDiscount: 0,
			lineTotal: item.lineTotal,
			lineProfit: item.lineProfit,
			marginPercent: item.marginPercent,
			taxFree: item.taxFree,
			actionClientKey: !readOnly && onRemoveFromBackorder ? item.clientKey : null
		}))
	);

	function buildLinkedDisplayRows(backorder: LinkedBackorderSummary): BackorderDisplayRow[] {
		return backorder.lines.map((line, idx) => {
			const metrics = calculateLineMetrics({
				qty: line.qty,
				unit_price: line.unitPrice,
				discount_type: line.discountType,
				discount_percent: line.discountPercent,
				discount_amount: line.discountAmount,
				coupon_discount: line.couponDiscount,
				tax_free: line.taxFree
			});
			const profitMetrics = calculateLineGrossProfit({
				qty: line.qty,
				unit_price: line.unitPrice,
				discount_type: line.discountType,
				discount_percent: metrics.discountPercent,
				discount_amount: metrics.discountAmount,
				buy_price: line.buyPrice
			});

			return {
				key: `linked-${backorder.id}-${line.id}`,
				index: idx + 1,
				sku: line.sku,
				name: line.name,
				imageUrl: line.imageUrl,
				lineNote: line.lineNote?.trim() ?? '',
				qty: line.qty,
				splitContext: null,
				unitPrice: line.unitPrice,
				buyPrice: line.buyPrice,
				discountType: line.discountType,
				discountPercent: metrics.discountPercent,
				discountAmount: metrics.discountAmount,
				appliedDiscount: metrics.appliedDiscount,
				couponDiscount: metrics.couponDiscount,
				lineTotal: line.lineTotal,
				lineProfit: profitMetrics.lineProfit,
				marginPercent: profitMetrics.marginPercent,
				taxFree: line.taxFree,
				actionClientKey: null
			};
		});
	}

	async function fetchMissingLinkedStock(skus: string[]) {
		if (skus.length === 0) return;

		const nextLoading = { ...loadingLinkedSkus };
		const nextFetched = { ...fetchedLinkedSkus };
		for (const sku of skus) {
			const normalized = sku.toLowerCase();
			nextLoading[normalized] = true;
			nextFetched[normalized] = true;
		}
		loadingLinkedSkus = nextLoading;
		fetchedLinkedSkus = nextFetched;

		try {
			const response = await fetch('/admin/orders/api/products/stock', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ skus })
			});
			if (response.ok) {
				const payload = (await response.json()) as {
					stock?: Record<string, ProductStockInfo>;
				};
				if (payload.stock) {
					linkedStockBySku = { ...linkedStockBySku, ...payload.stock };
				}
			}
		} catch {
			// Best-effort lookup only; rows render cleanly without stock badge if offline.
		} finally {
			const clearedLoading = { ...loadingLinkedSkus };
			for (const sku of skus) {
				delete clearedLoading[sku.toLowerCase()];
			}
			loadingLinkedSkus = clearedLoading;
		}
	}

	$effect(() => {
		const childSkus = childBackorders.flatMap((bo) =>
			bo.lines.map((line) => line.sku.trim()).filter(Boolean)
		);
		const knownStock = stockBySku;

		untrack(() => {
			const missing = [
				...new Set(
					childSkus.filter((sku) => {
						const key = sku.toLowerCase();
						return (
							!(key in knownStock) &&
							!(key in linkedStockBySku) &&
							!(key in fetchedLinkedSkus)
						);
					})
				)
			];
			if (missing.length > 0) {
				void fetchMissingLinkedStock(missing);
			}
		});
	});

	function getRowStock(sku: string): { info: ProductStockInfo | null; loading: boolean } {
		const normalized = sku.trim().toLowerCase();
		if (!normalized) return { info: null, loading: false };
		return {
			info: effectiveStockBySku[normalized] ?? null,
			loading: Boolean(loadingLinkedSkus[normalized])
		};
	}

	function handleImageError(rowKey: string) {
		if (!failedImages[rowKey]) {
			failedImages = { ...failedImages, [rowKey]: true };
		}
	}

	function formatDiscountLabel(row: BackorderDisplayRow): string {
		if (row.discountType === 'percent') {
			return `${roundTo(row.discountPercent, 2)}%`;
		}
		return formatCurrency(row.discountAmount, 2);
	}

	const totalLinkedBackorderQty = $derived(
		childBackorders.reduce(
			(sum, bo) => sum + bo.lines.reduce((lineSum, line) => lineSum + line.qty, 0),
			0
		)
	);

	const totalBadgeQty = $derived(draftBackorder.totalBackorderQty + totalLinkedBackorderQty);
	const hasAnyContent = $derived(draftBackorder.items.length > 0 || childBackorders.length > 0);
</script>

{#snippet thumbnail(row: BackorderDisplayRow, sizeClass: string)}
	{#if row.imageUrl && !failedImages[row.key]}
		<img
			src={row.imageUrl}
			alt={row.name || row.sku || 'Product'}
			loading="lazy"
			onerror={() => handleImageError(row.key)}
			class={`mx-auto ${sizeClass} rounded-lg border border-slate-200 bg-white object-contain p-1`}
		/>
	{:else}
		<div
			class={`mx-auto flex ${sizeClass} items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400`}
		>
			<svg
				class="h-7 w-7"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.6"
				aria-hidden="true"
			>
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
				/>
			</svg>
		</div>
	{/if}
{/snippet}

{#snippet availBadge(row: BackorderDisplayRow)}
	{@const stock = getRowStock(row.sku)}
	{#if stock.loading}
		<div class="mt-0.5 text-[11px] font-medium text-slate-400">Avail: ...</div>
	{:else if stock.info}
		{#if stock.info.isVirtual}
			<div class="mt-0.5 text-[11px] font-medium text-slate-500">Avail: Virtual</div>
		{:else}
			<div
				class={`mt-0.5 text-[11px] font-medium tabular-nums ${
					stock.info.availableQty < row.qty ? 'text-red-600' : 'text-emerald-700'
				}`}
			>
				Avail: {stock.info.availableQty}
			</div>
		{/if}
	{/if}
{/snippet}

{#snippet desktopRowTable(rows: BackorderDisplayRow[], showActionCol: boolean)}
	<div class="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white md:block">
		<table class="min-w-full divide-y divide-slate-200 text-left text-xs">
			<thead class="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
				<tr>
					<th class="w-12 px-3 py-2.5 text-center">#</th>
					<th class="w-20 px-2 py-2.5 text-center">Image</th>
					<th class="min-w-[240px] px-3 py-2.5">SKU / Product</th>
					<th class="w-28 px-3 py-2.5 text-center">Qty</th>
					<th class="w-36 px-3 py-2.5 text-right">List Price</th>
					<th class="w-28 px-3 py-2.5 text-right">Discount</th>
					<th class="w-24 px-3 py-2.5 text-right">Gross Profit</th>
					<th class="w-24 px-3 py-2.5 text-right">Total</th>
					<th class="w-10 px-2 py-2.5 text-center" title="Tax Free">TF</th>
					{#if showActionCol}
						<th class="w-20 px-2 py-2.5 text-right">Action</th>
					{/if}
				</tr>
			</thead>
			<tbody class="divide-y divide-slate-200 bg-white">
				{#each rows as row (row.key)}
					<tr class="align-middle transition hover:bg-slate-50/70">
						<td class="px-3 py-3 text-center font-medium text-slate-500 tabular-nums">
							{row.index}
						</td>
						<td class="px-2 py-2.5 text-center">
							{@render thumbnail(row, 'h-16 w-16')}
						</td>
						<td class="px-3 py-3">
							<div class="font-mono text-xs font-medium text-slate-600">
								{row.sku || '—'}
							</div>
							<div class="mt-0.5 text-sm font-semibold text-slate-900">
								{row.name}
							</div>
							{#if row.lineNote}
								<div class="mt-0.5 text-xs text-slate-500">
									{row.lineNote}
								</div>
							{/if}
							{#if row.splitContext}
								<div class="mt-1 inline-flex items-center rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-800">
									{row.splitContext}
								</div>
							{/if}
						</td>
						<td class="px-3 py-3 text-center">
							<div class="inline-flex min-w-[2.25rem] items-center justify-center rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1 text-sm font-bold text-orange-800 tabular-nums">
								{row.qty}
							</div>
							{@render availBadge(row)}
						</td>
						<td class="px-3 py-3 text-right">
							<div class="text-sm font-medium text-slate-900 tabular-nums">
								{formatCurrency(row.unitPrice, 2)}
							</div>
							<div class="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] text-slate-400">
								<span>Buy</span>
								<span class="tabular-nums">
									{row.buyPrice !== null ? formatCurrency(row.buyPrice, 2) : '—'}
								</span>
							</div>
						</td>
						<td class="px-3 py-3 text-right">
							<div
								class={`text-sm font-medium tabular-nums ${
									row.appliedDiscount > 0 ? 'text-slate-900' : 'text-slate-400'
								}`}
							>
								{formatDiscountLabel(row)}
							</div>
							{#if row.appliedDiscount > 0}
								<div class="mt-0.5 text-[11px] text-slate-400 tabular-nums">
									-{formatCurrency(row.appliedDiscount, 2)} disc
								</div>
							{/if}
						</td>
						<td class="px-3 py-3 text-right">
							{#if row.marginPercent !== null && row.lineProfit !== null}
								<div
									class={`text-sm font-semibold tabular-nums ${
										row.marginPercent < 20 ? 'text-red-600' : 'text-emerald-700'
									}`}
								>
									{row.marginPercent.toFixed(2)}%
								</div>
								<div class="mt-0.5 text-[11px] text-slate-400 tabular-nums">
									{formatCurrency(row.lineProfit, 2)}
								</div>
							{:else}
								<span class="text-sm text-slate-400">&mdash;</span>
							{/if}
						</td>
						<td class="px-3 py-3 text-right">
							<div class="text-sm font-semibold text-slate-900 tabular-nums">
								{formatCurrency(row.lineTotal, 2)}
							</div>
							{#if row.couponDiscount > 0}
								<div class="mt-0.5 text-[11px] text-slate-400 tabular-nums">
									-{formatCurrency(row.couponDiscount, 2)} coupon
								</div>
							{/if}
						</td>
						<td class="px-2 py-3 text-center">
							<input
								type="checkbox"
								checked={row.taxFree}
								disabled
								aria-label="Tax Free"
								class="h-4 w-4 cursor-default rounded border-slate-300 text-green-600 accent-green-600"
							/>
						</td>
						{#if showActionCol}
							<td class="px-2 py-3 text-right">
								{#if row.actionClientKey && onRemoveFromBackorder}
									<button
										type="button"
										onclick={() => onRemoveFromBackorder(row.actionClientKey!)}
										title="Do not treat this line as a backorder"
										class="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
									>
										Ignore
									</button>
								{/if}
							</td>
						{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/snippet}

{#snippet mobileRowCards(rows: BackorderDisplayRow[])}
	<div class="space-y-3 md:hidden">
		{#each rows as row (row.key)}
			<div class="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
				<div class="flex items-start gap-3">
					<div class="shrink-0">
						{@render thumbnail(row, 'h-14 w-14')}
					</div>
					<div class="min-w-0 flex-1">
						<div class="flex items-start justify-between gap-2">
							<div class="min-w-0">
								<div class="flex items-center gap-1.5">
									<span class="text-[11px] font-semibold text-slate-400">#{row.index}</span>
									<span class="truncate font-mono text-xs font-medium text-slate-600">
										{row.sku || '—'}
									</span>
									{#if row.taxFree}
										<span class="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
											TF
										</span>
									{/if}
								</div>
								<div class="mt-0.5 text-sm font-semibold text-slate-900">
									{row.name}
								</div>
								{#if row.lineNote}
									<div class="mt-0.5 text-xs text-slate-500">
										{row.lineNote}
									</div>
								{/if}
								{#if row.splitContext}
									<div class="mt-1 inline-flex items-center rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-800">
										{row.splitContext}
									</div>
								{/if}
							</div>
							{#if row.actionClientKey && onRemoveFromBackorder}
								<button
									type="button"
									onclick={() => onRemoveFromBackorder(row.actionClientKey!)}
									class="shrink-0 cursor-pointer rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
								>
									Ignore
								</button>
							{/if}
						</div>
					</div>
				</div>

				<div class="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5 text-xs sm:grid-cols-4">
					<div>
						<div class="text-[11px] font-medium text-slate-400">Qty</div>
						<div class="mt-0.5 font-bold text-orange-700 tabular-nums">{row.qty}</div>
						{@render availBadge(row)}
					</div>
					<div>
						<div class="text-[11px] font-medium text-slate-400">List / Buy</div>
						<div class="mt-0.5 font-medium text-slate-900 tabular-nums">
							{formatCurrency(row.unitPrice, 2)}
						</div>
						<div class="text-[11px] text-slate-400 tabular-nums">
							Buy {row.buyPrice !== null ? formatCurrency(row.buyPrice, 2) : '—'}
						</div>
					</div>
					<div>
						<div class="text-[11px] font-medium text-slate-400">Discount / GP</div>
						<div class="mt-0.5 text-slate-700 tabular-nums">
							{formatDiscountLabel(row)}
							{#if row.appliedDiscount > 0}
								<span class="text-[11px] text-slate-400">
									(-{formatCurrency(row.appliedDiscount, 2)})
								</span>
							{/if}
						</div>
						{#if row.marginPercent !== null && row.lineProfit !== null}
							<div
								class={`text-[11px] font-semibold tabular-nums ${
									row.marginPercent < 20 ? 'text-red-600' : 'text-emerald-700'
								}`}
							>
								{row.marginPercent.toFixed(2)}% ({formatCurrency(row.lineProfit, 2)})
							</div>
						{/if}
					</div>
					<div class="text-left sm:text-right">
						<div class="text-[11px] font-medium text-slate-400">Total</div>
						<div class="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
							{formatCurrency(row.lineTotal, 2)}
						</div>
						{#if row.couponDiscount > 0}
							<div class="text-[11px] text-slate-400 tabular-nums">
								-{formatCurrency(row.couponDiscount, 2)} coupon
							</div>
						{/if}
					</div>
				</div>
			</div>
		{/each}
	</div>
{/snippet}

{#snippet totalsFooterBar(exGst: number, taxAmount: number, ratePercent: number, grandTotal: number)}
	<div class="mt-3 flex flex-wrap items-center justify-end gap-3">
		<div class="inline-flex items-stretch divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-xs">
			<div class="px-3.5 py-2 text-right">
				<div class="text-[11px] font-medium text-slate-500">Backorder Total (ex GST)</div>
				<div class="text-sm font-bold text-slate-900 tabular-nums">
					{formatCurrency(exGst, 2)}
				</div>
			</div>
			<div class="px-3.5 py-2 text-right">
				<div class="text-[11px] font-medium text-slate-500">GST ({ratePercent}%)</div>
				<div class="text-sm font-bold text-slate-900 tabular-nums">
					{formatCurrency(taxAmount, 2)}
				</div>
			</div>
		</div>
		<div class="inline-flex items-center gap-3 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 px-4 py-2.5 text-white shadow-sm">
			<span class="text-xs font-medium text-orange-100">Backorder Total (inc GST)</span>
			<span class="text-base font-bold tabular-nums">{formatCurrency(grandTotal, 2)}</span>
		</div>
	</div>
{/snippet}

<section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
	<div
		class="relative overflow-hidden px-6 py-4"
		style="background: linear-gradient(135deg, #9a3412 0%, #c2410c 55%, #ea580c 100%);"
	>
		<svg
			class="pointer-events-none absolute right-0 top-0 h-full w-48 opacity-15"
			viewBox="0 0 200 100"
			preserveAspectRatio="none"
		>
			<polygon points="80,0 200,0 200,100 130,100" fill="white" />
			<polygon points="120,0 200,0 200,65" fill="white" />
		</svg>
		<div class="relative flex flex-wrap items-center justify-between gap-2">
			<div class="flex items-center gap-3">
				<div class="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 text-white backdrop-blur-xs">
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
						/>
					</svg>
				</div>
				<div>
					<div class="flex items-center gap-2">
						<h2 class="text-base font-bold text-white">Backorder Order Items</h2>
						{#if hasAnyContent}
							<span class="inline-flex items-center rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold text-white">
								{totalBadgeQty} {totalBadgeQty === 1 ? 'unit' : 'units'}
							</span>
						{/if}
					</div>
					<p class="text-xs text-orange-100/90">
						Items with insufficient Maropost stock are tracked locally as Backorder ($0.00 shipping) and are not sent as backorders to Maropost.
					</p>
				</div>
			</div>
		</div>
	</div>

	<div class="space-y-6 p-4 sm:p-6">
		{#if !hasAnyContent}
			<div class="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center text-sm text-slate-500">
				No backorder items detected for this order. Any order line whose quantity exceeds Maropost available stock (when not marked as ignored) will appear here.
			</div>
		{:else}
			{#if pendingDisplayRows.length > 0}
				<div>
					<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
						<div>
							<h3 class="text-sm font-semibold text-slate-900">
								Pending Backorder Split
							</h3>
							<p class="text-xs text-slate-500">
								These units exceed Maropost available stock and will be created in a linked Backorder record ($0.00 shipping) when submitting to Maropost.
							</p>
						</div>
						<span class="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-orange-800">
							{draftBackorder.totalBackorderQty} pending {draftBackorder.totalBackorderQty === 1 ? 'unit' : 'units'}
						</span>
					</div>

					{@render desktopRowTable(pendingDisplayRows, Boolean(!readOnly && onRemoveFromBackorder))}
					{@render mobileRowCards(pendingDisplayRows)}
					{@render totalsFooterBar(
						draftBackorder.productSubtotal,
						draftBackorder.taxAmount,
						draftBackorder.taxRate,
						draftBackorder.grandTotal
					)}
				</div>
			{/if}

			{#if childBackorders.length > 0}
				<div class="space-y-4">
					<div>
						<h3 class="text-sm font-semibold text-slate-900">
							Saved Linked Backorder{childBackorders.length > 1 ? 's' : ''}
						</h3>
						<p class="text-xs text-slate-500">
							Backorder records created from this order and held locally ($0.00 shipping).
						</p>
					</div>

					{#each childBackorders as backorder (backorder.id)}
						{@const displayNumber = getOrderDisplayNumber({
							orderNumber: backorder.orderNumber,
							maropostOrderId: backorder.maropostOrderId
						})}
						{@const linkedRows = buildLinkedDisplayRows(backorder)}
						{@const exGst = roundTo(backorder.grandTotal - backorder.taxAmount, 2)}
						<div class="rounded-2xl border border-orange-200 bg-orange-50/35 p-4">
							<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
								<div class="flex flex-wrap items-center gap-2">
									<span class="font-mono text-sm font-bold text-slate-900">
										{displayNumber}
									</span>
									{#if backorder.maropostOrderId}
										<span class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600">
											Local {backorder.orderNumber}
										</span>
									{/if}
									<span class="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-orange-800">
										{backorder.status}
									</span>
									<span class="inline-flex items-center rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
										$0.00 shipping
									</span>
								</div>
								<a
									href={`/admin/orders/${backorder.id}`}
									class="inline-flex items-center gap-1 rounded-lg border border-orange-300 bg-white px-3 py-1.5 text-xs font-semibold text-orange-800 transition hover:bg-orange-50"
								>
									Open Backorder →
								</a>
							</div>

							{#if linkedRows.length > 0}
								{@render desktopRowTable(linkedRows, false)}
								{@render mobileRowCards(linkedRows)}
							{:else}
								<div class="rounded-xl border border-dashed border-orange-200 bg-white px-4 py-4 text-center text-xs text-slate-500">
									No line items found on this backorder record.
								</div>
							{/if}

							{@render totalsFooterBar(
								exGst,
								backorder.taxAmount,
								backorder.taxRate,
								backorder.grandTotal
							)}
						</div>
					{/each}
				</div>
			{/if}
		{/if}
	</div>
</section>
