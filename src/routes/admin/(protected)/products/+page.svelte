<script lang="ts">
	import { navigating } from '$app/state';
	import { formatCurrency } from '#lib/orders/constants.ts';
	import { resolveDisplayProductImageUrl } from '#lib/orders/product-image-proxy.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let failedImages = $state<Record<string, boolean>>({});

	const totalPages = $derived(Math.max(1, Math.ceil(data.totalCount / data.pageSize)));
	const hasActiveFilters = $derived(Boolean(data.filters.q || data.filters.status !== 'all'));
	const isSearching = $derived(navigating.to?.url.pathname === '/admin/products');

	function buildPageHref(targetPage: number): string {
		const params = new URLSearchParams();
		if (data.filters.q) params.set('q', data.filters.q);
		if (data.filters.status !== 'all') params.set('status', data.filters.status);
		if (targetPage > 1) params.set('page', String(targetPage));
		const qs = params.toString();
		return qs ? `/admin/products?${qs}` : '/admin/products';
	}

	function formatDate(iso: string): string {
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return iso;
		return date.toLocaleDateString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric'
		});
	}
</script>

<svelte:head>
	<title>All Products — Products — Sales Admin</title>
</svelte:head>

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<div class="flex items-center gap-2.5">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Products</h1>
				<span
					class="inline-flex items-center rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-700"
				>
					{data.stats.activeCount.toLocaleString()} active
				</span>
			</div>
			<p class="mt-1 text-sm text-slate-600">
				Synced Maropost catalog used for product search in Orders &amp; Quotes.
			</p>
		</div>

		<a
			href="/admin/products/fetch"
			class="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 sm:min-h-10"
		>
			<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
				/>
			</svg>
			<span>Fetch Products</span>
		</a>
	</div>

	{#if data.loadError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{data.loadError}
		</div>
	{/if}

	<form
		method="GET"
		action="/admin/products"
		class="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-end"
	>
		<div class="min-w-0 flex-1">
			<label for="products-search-q" class="block text-xs font-medium text-slate-600">
				Search by SKU or Model
			</label>
			<input
				id="products-search-q"
				type="search"
				name="q"
				value={data.filters.q}
				placeholder="e.g. 140420 or Tutti Fruitti"
				class="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
			/>
		</div>

		<div class="w-full sm:w-44">
			<label for="products-status-filter" class="block text-xs font-medium text-slate-600">
				Status
			</label>
			<select
				id="products-status-filter"
				name="status"
				value={data.filters.status}
				class="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
			>
				<option value="all">All ({data.stats.totalCount.toLocaleString()})</option>
				<option value="active">Active ({data.stats.activeCount.toLocaleString()})</option>
				<option value="inactive">Inactive ({data.stats.inactiveCount.toLocaleString()})</option>
			</select>
		</div>

		<div class="flex items-center gap-2">
			<button
				type="submit"
				disabled={isSearching}
				class="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-70 sm:flex-none"
			>
				{#if isSearching}
					<svg class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
					</svg>
					<span>Searching...</span>
				{:else}
					<span>Search</span>
				{/if}
			</button>
			{#if hasActiveFilters}
				<a
					href="/admin/products"
					class="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
				>
					Clear
				</a>
			{/if}
		</div>
	</form>

	{#if isSearching}
		<div
			role="status"
			class="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 shadow-xs"
		>
			<svg class="h-4 w-4 shrink-0 animate-spin text-slate-900" viewBox="0 0 24 24" fill="none" aria-hidden="true">
				<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
				<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
			</svg>
			<span>Searching products...</span>
		</div>
	{/if}

	{#if data.products.length === 0}
		<div class="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
			<p class="text-sm font-medium text-slate-900">
				{hasActiveFilters ? 'No matching products found.' : 'No products have been synced yet.'}
			</p>
			<p class="mt-1 text-xs text-slate-500">
				{hasActiveFilters
					? 'Try a different SKU, model name, or status filter.'
					: 'Run Fetch Products to import active products from Maropost.'}
			</p>
			{#if !hasActiveFilters}
				<a
					href="/admin/products/fetch"
					class="mt-4 inline-flex min-h-10 items-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
				>
					Go to Fetch Products
				</a>
			{/if}
		</div>
	{:else}
		<!-- Mobile Card List -->
		<div class="space-y-3 md:hidden {isSearching ? 'pointer-events-none opacity-60 transition-opacity' : ''}">
			{#each data.products as product (product.id)}
				{@const mobileThumbUrl =
					product.image_url && !failedImages[product.image_url]
						? resolveDisplayProductImageUrl(product.image_url)
						: null}
				<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
					<div class="flex items-start gap-3">
						{#if mobileThumbUrl}
							<img
								src={mobileThumbUrl}
								alt={product.model || product.sku}
								loading="lazy"
								onerror={() => {
									if (product.image_url) failedImages[product.image_url] = true;
								}}
								class="h-12 w-12 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
							/>
						{:else}
							<div
								class="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400"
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
							<div class="flex items-start justify-between gap-2">
								<span class="font-mono text-xs font-semibold text-slate-900">{product.sku}</span>
								<span
									class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset {product.is_active
										? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
										: 'bg-slate-100 text-slate-600 ring-slate-500/20'}"
								>
									{product.is_active ? 'Active' : 'Inactive'}
								</span>
							</div>
							<p class="mt-0.5 text-sm font-medium text-slate-900">{product.model || '—'}</p>
							<div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
								<span class="font-semibold tabular-nums text-slate-900">
									{formatCurrency(Number(product.default_price ?? 0), 2)}
								</span>
								<span class="tabular-nums text-slate-500">
									Cost {formatCurrency(Number(product.default_purchase_price ?? 0), 2)}
								</span>
								{#if product.tax_free}
									<span class="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset">
										Tax Free
									</span>
								{/if}
								<span class="ml-auto text-slate-400">Synced {formatDate(product.synced_at)}</span>
							</div>
						</div>
					</div>
				</div>
			{/each}
		</div>

		<!-- Desktop Table -->
		<div class="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:block {isSearching ? 'pointer-events-none opacity-60 transition-opacity' : ''}">
			<div class="overflow-x-auto">
				<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
					<thead class="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
						<tr>
							<th class="w-16 px-4 py-3.5 text-center">Image</th>
							<th class="px-4 py-3.5">SKU</th>
							<th class="px-4 py-3.5">Model</th>
							<th class="px-4 py-3.5 text-right">Default Price</th>
							<th class="px-4 py-3.5 text-right">Purchase Price</th>
							<th class="px-4 py-3.5 text-center">Tax Free</th>
							<th class="px-4 py-3.5">Status</th>
							<th class="px-4 py-3.5">Last Synced</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-200">
						{#each data.products as product (product.id)}
							{@const desktopThumbUrl =
								product.image_url && !failedImages[product.image_url]
									? resolveDisplayProductImageUrl(product.image_url)
									: null}
							<tr class="hover:bg-slate-50/60">
								<td class="px-4 py-3 text-center">
									{#if desktopThumbUrl}
										<img
											src={desktopThumbUrl}
											alt={product.model || product.sku}
											loading="lazy"
											onerror={() => {
												if (product.image_url) failedImages[product.image_url] = true;
											}}
											class="mx-auto h-10 w-10 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
										/>
									{:else}
										<div
											class="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400"
											aria-hidden="true"
										>
											<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
												<path
													stroke-linecap="round"
													stroke-linejoin="round"
													d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
												/>
											</svg>
										</div>
									{/if}
								</td>
								<td class="px-4 py-3 font-mono text-xs font-semibold whitespace-nowrap text-slate-900">
									{product.sku}
								</td>
								<td class="px-4 py-3 text-slate-800">{product.model || '—'}</td>
								<td class="px-4 py-3 text-right font-medium tabular-nums text-slate-900">
									{formatCurrency(Number(product.default_price ?? 0), 2)}
								</td>
								<td class="px-4 py-3 text-right tabular-nums text-slate-600">
									{formatCurrency(Number(product.default_purchase_price ?? 0), 2)}
								</td>
								<td class="px-4 py-3 text-center">
									{#if product.tax_free}
										<span
											class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset"
										>
											Tax Free
										</span>
									{:else}
										<span class="text-xs text-slate-400">No</span>
									{/if}
								</td>
								<td class="px-4 py-3 whitespace-nowrap">
									<span
										class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {product.is_active
											? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
											: 'bg-slate-100 text-slate-600 ring-slate-500/20'}"
									>
										{product.is_active ? 'Active' : 'Inactive'}
									</span>
								</td>
								<td class="px-4 py-3 whitespace-nowrap text-xs text-slate-500">
									{formatDate(product.synced_at)}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>

		<div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-xs">
			<p class="text-slate-600">
				Showing page <span class="font-semibold text-slate-900">{data.page}</span> of{' '}
				<span class="font-semibold text-slate-900">{totalPages}</span>
				<span class="text-slate-400">
					({data.totalCount.toLocaleString()} matching product{data.totalCount === 1 ? '' : 's'})
				</span>
			</p>

			<div class="flex items-center gap-2">
				{#if data.page > 1}
					<a
						href={buildPageHref(data.page - 1)}
						class="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
					>
						Previous
					</a>
				{:else}
					<span class="inline-flex min-h-9 cursor-not-allowed items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-400">
						Previous
					</span>
				{/if}

				{#if data.page < totalPages}
					<a
						href={buildPageHref(data.page + 1)}
						class="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
					>
						Next
					</a>
				{:else}
					<span class="inline-flex min-h-9 cursor-not-allowed items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-400">
						Next
					</span>
				{/if}
			</div>
		</div>
	{/if}
</div>
