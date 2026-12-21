<script lang="ts">
	import {
		formatCurrency,
		type ProductSuggestionScope,
		type SuggestedProductOption
	} from '#lib/orders/constants.ts';
	import { resolveDisplayProductImageUrl } from '#lib/orders/product-image-proxy.ts';

	type SuggestionTab = 'recent' | 'top';

	interface SuggestionPayload {
		mode: SuggestionTab;
		scope: ProductSuggestionScope;
		customerHasHistory: boolean;
		hasAnyHistory: boolean;
		products: SuggestedProductOption[];
	}

	interface Props {
		open: boolean;
		initialTab?: SuggestionTab;
		customerId?: number | null;
		customerUsername?: string | null;
		customerLabel?: string | null;
		existingQtyBySku: Record<string, number>;
		onAddProduct: (product: SuggestedProductOption) => void;
		onClose: () => void;
	}

	let {
		open,
		initialTab = 'recent',
		customerId = null,
		customerUsername = null,
		customerLabel = null,
		existingQtyBySku,
		onAddProduct,
		onClose
	}: Props = $props();

	let activeTab = $state<SuggestionTab>('recent');
	let loading = $state(false);
	let errorMessage = $state<string | null>(null);
	let failedImageUrls = $state<Record<string, boolean>>({});
	let addedCount = $state(0);
	let cache = $state<Record<string, SuggestionPayload>>({});
	let requestSeq = 0;
	let wasOpen = false;
	let lastCustomerKey = '';

	const hasSelectedCustomer = $derived(
		Boolean(
			(typeof customerId === 'number' && customerId > 0) ||
				(typeof customerUsername === 'string' && customerUsername.trim().length > 0)
		)
	);

	const customerDisplayName = $derived(
		(customerLabel ?? '').trim() || (customerUsername ?? '').trim() || 'Selected Customer'
	);

	const currentCustomerKey = $derived(
		`${customerId ?? ''}|${(customerUsername ?? '').trim().toLowerCase()}`
	);

	const activeCacheKey = $derived(`${currentCustomerKey}:${activeTab}`);
	const activePayload = $derived(cache[activeCacheKey] ?? null);

	async function loadTab(tab: SuggestionTab, force = false) {
		const cacheKey = `${currentCustomerKey}:${tab}`;
		if (!force && cache[cacheKey]) {
			errorMessage = null;
			return;
		}

		const seq = ++requestSeq;
		loading = true;
		errorMessage = null;

		try {
			const params = new URLSearchParams({
				mode: tab,
				limit: '15'
			});
			if (typeof customerId === 'number' && customerId > 0) {
				params.set('customerId', String(customerId));
			}
			if (typeof customerUsername === 'string' && customerUsername.trim().length > 0) {
				params.set('customerUsername', customerUsername.trim());
			}

			const res = await fetch(`/admin/orders/api/products/suggestions?${params.toString()}`);
			const payload = (await res.json().catch(() => ({}))) as Partial<SuggestionPayload> & {
				error?: string;
			};

			if (!res.ok) {
				throw new Error(
					payload.error || `Failed to load product suggestions (HTTP ${res.status}).`
				);
			}

			if (seq !== requestSeq) return;

			const normalized: SuggestionPayload = {
				mode: payload.mode === 'recent' ? 'recent' : 'top',
				scope: payload.scope ?? 'store',
				customerHasHistory: Boolean(payload.customerHasHistory),
				hasAnyHistory: Boolean(payload.hasAnyHistory),
				products: Array.isArray(payload.products) ? payload.products : []
			};

			cache = {
				...cache,
				[cacheKey]: normalized
			};
		} catch (err) {
			if (seq !== requestSeq) return;
			errorMessage =
				err instanceof Error ? err.message : 'Unable to load suggested products.';
		} finally {
			if (seq === requestSeq) {
				loading = false;
			}
		}
	}

	$effect(() => {
		const custKey = currentCustomerKey;
		if (custKey !== lastCustomerKey) {
			lastCustomerKey = custKey;
			cache = {};
			if (open) {
				void loadTab(activeTab, true);
			}
		}
	});

	$effect(() => {
		if (open && !wasOpen) {
			wasOpen = true;
			activeTab = initialTab;
			addedCount = 0;
			cache = {};
			errorMessage = null;
			void loadTab(initialTab, true);
		} else if (!open && wasOpen) {
			wasOpen = false;
		}
	});

	function switchTab(tab: SuggestionTab) {
		if (activeTab === tab) return;
		activeTab = tab;
		void loadTab(tab);
	}

	function handleAdd(product: SuggestedProductOption) {
		onAddProduct(product);
		addedCount += 1;
	}

	function formatShortDate(iso: string | null): string {
		if (!iso) return '—';
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return iso;
		return date.toLocaleDateString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric'
		});
	}

	function formatQty(value: number | null): string {
		if (value === null || !Number.isFinite(value)) return '0';
		return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (open && e.key === 'Escape') {
			e.stopPropagation();
			onClose();
		}
	}}
/>

{#if open}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close suggested products modal"
			onclick={onClose}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="suggested-products-modal-title"
			class="relative z-10 flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
		>
			<div class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
				<div class="min-w-0">
					<div class="flex flex-wrap items-center gap-2">
						<h3
							id="suggested-products-modal-title"
							class="text-base font-semibold text-slate-900"
						>
							Suggested Products
						</h3>
						{#if activePayload?.scope === 'customer'}
							<span class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-600/20 ring-inset">
								{customerDisplayName}
							</span>
						{:else}
							<span class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-500/20 ring-inset">
								Store-wide
							</span>
						{/if}
					</div>
					<p class="mt-0.5 text-xs text-slate-500">
						Up to 15 active catalog products from Dispatched Maropost order history.
					</p>
				</div>

				<button
					type="button"
					onclick={onClose}
					aria-label="Close"
					class="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
					</svg>
				</button>
			</div>

			<div class="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
				<div class="flex items-center gap-1.5" role="tablist" aria-label="Suggestion mode">
					<button
						type="button"
						role="tab"
						aria-selected={activeTab === 'recent'}
						onclick={() => switchTab('recent')}
						class="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors {activeTab === 'recent'
							? 'bg-green-700 text-white shadow-xs'
							: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'}"
					>
						Recent Products
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={activeTab === 'top'}
						onclick={() => switchTab('top')}
						class="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors {activeTab === 'top'
							? 'bg-green-700 text-white shadow-xs'
							: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'}"
					>
						Top Products
					</button>
				</div>

				{#if activePayload}
					<span class="text-xs text-slate-500 tabular-nums">
						{activePayload.products.length} {activePayload.products.length === 1 ? 'product' : 'products'}
					</span>
				{/if}
			</div>

			{#if hasSelectedCustomer && activePayload && !activePayload.customerHasHistory && activePayload.hasAnyHistory}
				<div class="border-b border-amber-200 bg-amber-50/80 px-5 py-2 text-xs text-amber-900">
					No dispatched order history found for <span class="font-semibold">{customerDisplayName}</span> yet &mdash; showing store-wide {activeTab === 'recent' ? 'recent' : 'top'} products instead.
				</div>
			{/if}

			<div class="flex-1 overflow-y-auto">
				{#if loading && !activePayload}
					<div class="flex items-center justify-center gap-2.5 py-12 text-sm text-slate-500">
						<svg class="h-4 w-4 animate-spin text-green-700" viewBox="0 0 24 24" fill="none" aria-hidden="true">
							<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
							<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
						</svg>
						<span>Loading {activeTab === 'recent' ? 'recent' : 'top'} products...</span>
					</div>
				{:else if errorMessage}
					<div class="m-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
						{errorMessage}
					</div>
				{:else if !activePayload || activePayload.products.length === 0}
					<div class="px-6 py-12 text-center">
						<p class="text-sm font-semibold text-slate-900">No suggested products available yet</p>
						<p class="mt-1 text-xs text-slate-500">
							{#if !activePayload?.hasAnyHistory}
								Dispatched order history hasn&apos;t been synced from Maropost yet. Ask a superadmin to run Fetch Orders under Orders &rarr; Fetch Orders.
							{:else}
								No active catalog products matched the synced dispatched orders.
							{/if}
						</p>
					</div>
				{:else}
					<div class="divide-y divide-slate-100">
						{#each activePayload.products as product (product.id)}
							{@const inOrderQty = existingQtyBySku[product.sku.trim().toLowerCase()] ?? 0}
							{@const showLastPrice =
								product.last_unit_price !== null &&
								Math.abs(product.last_unit_price - product.default_price) >= 0.01}
							{@const thumbUrl =
								product.image_url && !failedImageUrls[product.image_url]
									? resolveDisplayProductImageUrl(product.image_url)
									: null}
							<div class="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-slate-50/70">
								{#if thumbUrl}
									<img
										src={thumbUrl}
										alt={product.model || product.sku}
										onerror={() => {
											if (product.image_url) failedImageUrls[product.image_url] = true;
										}}
										class="h-11 w-11 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
									/>
								{:else}
									<div
										class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400"
										aria-hidden="true"
									>
										<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
											<path
												stroke-linecap="round"
												stroke-linejoin="round"
												d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
											/>
										</svg>
									</div>
								{/if}

								<div class="min-w-0 flex-1">
									<div class="flex flex-wrap items-center gap-1.5">
										<span class="font-mono text-xs font-bold text-slate-900">{product.sku}</span>
										{#if product.tax_free}
											<span class="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-600/20 ring-inset">
												Tax Free
											</span>
										{/if}
										{#if inOrderQty > 0}
											<span class="rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-800 ring-1 ring-green-600/20 ring-inset">
												In order (Qty {formatQty(inOrderQty)})
											</span>
										{/if}
									</div>
									<p class="mt-0.5 truncate text-sm font-medium text-slate-800">
										{product.model || product.sku}
									</p>
									<p class="mt-0.5 text-[11px] text-slate-500">
										{#if activeTab === 'recent'}
											Last ordered {formatShortDate(product.last_ordered_at)}
											{#if product.last_qty !== null}
												(Qty {formatQty(product.last_qty)})
											{/if}
											&middot; {product.order_count} {product.order_count === 1 ? 'order' : 'orders'} total
										{:else}
											Ordered in {product.order_count} {product.order_count === 1 ? 'order' : 'orders'}
											&middot; Total qty {formatQty(product.total_qty)}
											&middot; Last {formatShortDate(product.last_ordered_at)}
										{/if}
									</p>
								</div>

								<div class="shrink-0 text-right">
									<div class="text-sm font-semibold tabular-nums text-slate-900">
										{formatCurrency(product.default_price, 2)}
									</div>
									{#if showLastPrice && product.last_unit_price !== null}
										<div class="text-[11px] text-slate-500 tabular-nums">
											Last paid {formatCurrency(product.last_unit_price, 2)}
										</div>
									{/if}
								</div>

								<button
									type="button"
									onclick={() => handleAdd(product)}
									class="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors {inOrderQty > 0
										? 'border border-green-300 bg-green-50 text-green-800 hover:bg-green-100'
										: 'bg-green-700 text-white hover:bg-green-800'}"
								>
									{inOrderQty > 0 ? '+1' : '+ Add'}
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<div class="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
				<span class="text-xs text-slate-500">
					{#if addedCount > 0}
						<span class="font-semibold text-green-700">{addedCount}</span>
						{addedCount === 1 ? 'action' : 'actions'} applied to this order
					{:else}
						Adding uses current catalog pricing.
					{/if}
				</span>

				<button
					type="button"
					onclick={onClose}
					class="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
				>
					Done
				</button>
			</div>
		</div>
	</div>
{/if}
