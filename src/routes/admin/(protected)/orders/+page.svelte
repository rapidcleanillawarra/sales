<script lang="ts">
	import { enhance } from '$app/forms';
	import { afterNavigate, goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import {
		ORDER_STATUS_OPTIONS,
		buildOrderCustomerDisplayName,
		formatCurrency,
		isOrderLockedForRole
	} from '#lib/orders/constants.ts';
	import {
		buildOrderDraftStorageKey,
		clearOrderDraft,
		countDraftNonBlankLines,
		loadOrderDraft,
		type SavedOrderDraft
	} from '#lib/orders/draft-storage.ts';
	import {
		buildOrderListFiltersStorageKey,
		buildOrderListHref,
		clearOrderListFilters,
		hasActiveOrderListFilters,
		hasExplicitOrderListFilterParams,
		loadOrderListFilters,
		normalizeOrderListFilters,
		saveOrderListFilters,
		type OrderListFilters
	} from '#lib/orders/list-filters-storage.ts';
	import { clearLocalLineImagesForScope } from '#lib/orders/local-image-storage.ts';
	import { isOrderMaropostSourceOfTruth } from '#lib/orders/maropost-order.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import type { PageProps } from './$types';

	type OrderRow = PageProps['data']['orders'][number];

	let { data, form }: PageProps = $props();

	let orderPendingDelete = $state<OrderRow | null>(null);
	let deleting = $state(false);
	let savedDraft = $state<SavedOrderDraft | null>(null);
	let confirmDiscardDraft = $state(false);
	let toastedDeletedRedirect = false;
	let collapsedParents = $state<Record<number, boolean>>({});

	const draftStorageKey = $derived(buildOrderDraftStorageKey(data.user?.id));
	const parentIdsWithBackorders = $derived(
		data.orders.filter((order) => order.backorders.length > 0).map((order) => order.id)
	);
	const allBackordersHidden = $derived(
		parentIdsWithBackorders.length > 0 &&
			parentIdsWithBackorders.every((id) => Boolean(collapsedParents[id]))
	);

	function isParentCollapsed(orderId: number): boolean {
		return Boolean(collapsedParents[orderId]);
	}

	function toggleParentBackorders(orderId: number) {
		collapsedParents[orderId] = !collapsedParents[orderId];
	}

	function toggleAllBackorders() {
		if (allBackordersHidden) {
			collapsedParents = {};
		} else {
			const next: Record<number, boolean> = {};
			for (const id of parentIdsWithBackorders) {
				next[id] = true;
			}
			collapsedParents = next;
		}
	}

	$effect(() => {
		if (data.deleted && !toastedDeletedRedirect) {
			toastedDeletedRedirect = true;
			toast.success('Order deleted', {
				message: 'Order deleted successfully.'
			});
		}
	});

	$effect(() => {
		if (typeof window === 'undefined') return;
		const key = draftStorageKey;
		savedDraft = loadOrderDraft(key);
		confirmDiscardDraft = false;

		function handleStorage(event: StorageEvent) {
			if (event.key !== key && event.key !== null) return;
			savedDraft = loadOrderDraft(key);
			confirmDiscardDraft = false;
		}

		window.addEventListener('storage', handleStorage);
		return () => {
			window.removeEventListener('storage', handleStorage);
		};
	});

	function handleDiscardDraft() {
		clearOrderDraft(draftStorageKey);
		void clearLocalLineImagesForScope(draftStorageKey);
		savedDraft = null;
		confirmDiscardDraft = false;
	}

	function formatDraftDateTime(iso: string): string {
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return '';
		return date.toLocaleString('en-AU', {
			day: '2-digit',
			month: 'short',
			hour: 'numeric',
			minute: '2-digit'
		});
	}

	let filterQ = $state('');
	let filterStatus = $state('');
	let filterCreator = $state('all');
	let filterShipping = $state('');
	let restoringSavedFilters = $state(false);

	const totalPages = $derived(Math.max(1, Math.ceil(data.totalCount / data.pageSize)));
	const filterStorageKey = $derived(buildOrderListFiltersStorageKey(data.user?.id));
	const hasActiveFilters = $derived(hasActiveOrderListFilters(data.filters));
	const isMyOrdersFilterActive = $derived(
		Boolean(data.user?.id && data.filters.creator === data.user.id)
	);
	const isFiltering = $derived(
		restoringSavedFilters || navigating.to?.url.pathname === '/admin/orders'
	);

	$effect(() => {
		filterQ = data.filters.q;
		filterStatus = data.filters.status;
		filterCreator = data.filters.creator;
		filterShipping = data.filters.shipping;
	});

	afterNavigate(({ type, to }) => {
		if (type === 'popstate') return;

		const searchParams = to?.url.searchParams ?? page.url.searchParams;
		if (hasExplicitOrderListFilterParams(searchParams)) {
			restoringSavedFilters = false;
			return;
		}

		const saved = loadOrderListFilters(filterStorageKey, {
			validShippingOptions: data.shippingOptions,
			validCreatorIds: data.creatorOptions.map((opt) => opt.id)
		});
		if (!saved) {
			restoringSavedFilters = false;
			return;
		}

		const targetHref = buildOrderListHref(saved, {
			deleted: searchParams.get('deleted') === '1'
		});
		const currentHref = `${page.url.pathname}${page.url.search}`;
		if (targetHref === currentHref) {
			restoringSavedFilters = false;
			return;
		}

		restoringSavedFilters = true;
		void goto(targetHref, { replace: true, reset: false }).finally(() => {
			restoringSavedFilters = false;
		});
	});

	function buildStatusTabFilters(quickStatus: string): OrderListFilters {
		return normalizeOrderListFilters({
			q: '',
			status: quickStatus,
			shipping: '',
			creator: data.filters.creator
		});
	}

	function buildStatusTabHref(quickStatus: string): string {
		return buildOrderListHref(buildStatusTabFilters(quickStatus));
	}

	function handleStatusTabClick(event: MouseEvent, quickStatus: string) {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
			return;
		}
		saveOrderListFilters(filterStorageKey, buildStatusTabFilters(quickStatus));
	}

	function toggleMyOrdersFilter() {
		if (!data.user?.id) return;
		const nextCreator = isMyOrdersFilterActive ? 'all' : data.user.id;
		const nextFilters = normalizeOrderListFilters({
			...data.filters,
			creator: nextCreator
		});
		saveOrderListFilters(filterStorageKey, nextFilters);
		void goto(buildOrderListHref(nextFilters));
	}

	function handleFilterSubmit(event: SubmitEvent) {
		event.preventDefault();
		const nextFilters = normalizeOrderListFilters({
			q: filterQ,
			status: filterStatus,
			shipping: filterShipping,
			creator: filterCreator
		});
		saveOrderListFilters(filterStorageKey, nextFilters);
		void goto(buildOrderListHref(nextFilters));
	}

	function handleClearFilters() {
		clearOrderListFilters(filterStorageKey);
		filterQ = '';
		filterStatus = '';
		filterCreator = 'all';
		filterShipping = '';
		void goto('/admin/orders');
	}

	function buildPageHref(targetPage: number): string {
		return buildOrderListHref(data.filters, { page: targetPage });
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

	function formatTime(iso: string): string {
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return '';
		return date.toLocaleTimeString('en-AU', {
			hour: 'numeric',
			minute: '2-digit'
		});
	}

	function formatDateTime(iso: string): string {
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return iso;
		return date.toLocaleString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			hour: 'numeric',
			minute: '2-digit'
		});
	}

	function getCreatorPrimaryLabel(order: OrderRow): string {
		if (!order.creator) return '—';
		return order.creator.name || order.creator.email || '—';
	}

	function statusBadgeClass(status: string): string {
		switch (status) {
			case 'Completed':
			case 'Dispatched':
				return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
			case 'Cancelled':
				return 'bg-red-50 text-red-700 ring-red-600/20';
			case 'Approved':
			case 'Pick':
			case 'Pack':
				return 'bg-indigo-50 text-indigo-700 ring-indigo-600/20';
			case 'Under Review':
				return 'bg-sky-50 text-sky-700 ring-sky-600/20';
			case 'Quote Ready':
				return 'bg-teal-50 text-teal-700 ring-teal-600/20';
			case 'Quote':
				return 'bg-cyan-50 text-cyan-700 ring-cyan-600/20';
			case 'Quote Sent':
				return 'bg-violet-50 text-violet-700 ring-violet-600/20';
			case 'Quote Adjustment':
				return 'bg-rose-50 text-rose-700 ring-rose-600/20';
			case 'Backorder':
				return 'bg-orange-50 text-orange-700 ring-orange-600/20';
			case 'For Review':
			case 'Pending':
				return 'bg-amber-50 text-amber-800 ring-amber-600/20';
			default:
				return 'bg-slate-100 text-slate-700 ring-slate-500/20';
		}
	}
</script>

<svelte:head>
	<title>Orders &amp; Quotes — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && orderPendingDelete && !deleting) {
			orderPendingDelete = null;
		}
	}}
/>

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<div class="flex items-center gap-2.5">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
					Orders &amp; Quotes
				</h1>
				<span class="inline-flex items-center rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-700">
					{data.totalCount}
				</span>
			</div>
			<p class="mt-1 text-sm text-slate-600">
				Create and manage sales orders, customer quotes, line items, and delivery instructions.
			</p>
		</div>

		<a
			href="/admin/orders/new"
			class="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 sm:min-h-10"
		>
			<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
				<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
			</svg>
			<span>Add Order / Quote</span>
		</a>
	</div>

	{#if data.loadError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{data.loadError}
		</div>
	{/if}

	{#if form?.error}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{form.error}
		</div>
	{:else if form?.deleted || data.deleted}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Order deleted successfully.
		</div>
	{/if}

	{#if savedDraft}
		{@const draftCustomer = buildOrderCustomerDisplayName(savedDraft.values)}
		{@const draftLinesCount = countDraftNonBlankLines(savedDraft.values)}
		{@const draftSavedTime = formatDraftDateTime(savedDraft.updatedAt)}
		<div
			role="status"
			class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-950 shadow-xs"
		>
			<div class="space-y-0.5">
				<p class="font-semibold">
					Unsaved {savedDraft.values.order_type} draft in progress
				</p>
				<p class="text-xs text-amber-900">
					{draftCustomer} · {draftLinesCount} line{draftLinesCount === 1 ? '' : 's'}
					{#if draftSavedTime}
						· Saved {draftSavedTime}
					{/if}
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<a
					href="/admin/orders/new"
					class="inline-flex min-h-9 items-center justify-center rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
				>
					Resume Draft
				</a>

				{#if confirmDiscardDraft}
					<button
						type="button"
						onclick={handleDiscardDraft}
						class="inline-flex min-h-9 items-center justify-center rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700"
					>
						Confirm discard
					</button>
					<button
						type="button"
						onclick={() => (confirmDiscardDraft = false)}
						class="inline-flex min-h-9 items-center justify-center rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 transition-colors hover:bg-amber-100"
					>
						Cancel
					</button>
				{:else}
					<button
						type="button"
						onclick={() => (confirmDiscardDraft = true)}
						class="inline-flex min-h-9 items-center justify-center rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 transition-colors hover:bg-amber-100"
					>
						Discard
					</button>
				{/if}
			</div>
		</div>
	{/if}

	<!-- Quick Status Queue Tabs -->
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div class="flex flex-wrap items-center gap-2">
			{#each ['', 'For Review', 'Under Review', 'Quote Ready', 'Quote', 'Quote Sent', 'Quote Adjustment', 'Backorder'] as quickStatus (quickStatus || 'ALL')}
				{@const isSelected = data.filters.status === quickStatus}
				<a
					href={buildStatusTabHref(quickStatus)}
					onclick={(event) => handleStatusTabClick(event, quickStatus)}
					class="inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold transition-colors {isSelected
						? quickStatus === 'Backorder'
							? 'bg-orange-600 text-white'
							: 'bg-slate-900 text-white'
						: 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}"
				>
					{quickStatus || 'All Orders'}
				</a>
			{/each}
		</div>

		<div class="flex flex-wrap items-center gap-2">
			{#if data.user?.id}
				<button
					type="button"
					onclick={toggleMyOrdersFilter}
					aria-pressed={isMyOrdersFilterActive}
					class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors {isMyOrdersFilterActive
						? 'bg-indigo-600 text-white hover:bg-indigo-700'
						: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}"
				>
					<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
						<path d="M10 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.465 14.493a1.23 1.23 0 0 0 .41 1.412A9.957 9.957 0 0 0 10 18c2.31 0 4.438-.784 6.131-2.1.43-.333.604-.903.408-1.41a7.002 7.002 0 0 0-13.074.003Z" />
					</svg>
					<span>My Orders</span>
				</button>
			{/if}

			{#if parentIdsWithBackorders.length > 0}
				<button
					type="button"
					onclick={toggleAllBackorders}
					aria-expanded={!allBackordersHidden}
					class="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50/80 px-3 py-1 text-xs font-semibold text-orange-800 transition-colors hover:bg-orange-100"
				>
					<svg
						class="h-3.5 w-3.5 transition-transform duration-150 {allBackordersHidden ? '-rotate-90' : ''}"
						viewBox="0 0 20 20"
						fill="currentColor"
						aria-hidden="true"
					>
						<path
							fill-rule="evenodd"
							d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
							clip-rule="evenodd"
						/>
					</svg>
					<span>{allBackordersHidden ? 'Show Backorders' : 'Hide Backorders'}</span>
				</button>
			{/if}
		</div>
	</div>

	<!-- Search & Filters -->
	<form
		method="GET"
		action="/admin/orders"
		onsubmit={handleFilterSubmit}
		class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
	>
		<div class="grid gap-3 md:grid-cols-12">
			<div class="md:col-span-4">
				<label for="order-search" class="sr-only">Search orders</label>
				<input
					id="order-search"
					name="q"
					type="search"
					bind:value={filterQ}
					placeholder="Search order #, Maropost ID, customer, company, email, PO #..."
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				/>
			</div>

			<div class="md:col-span-2">
				<label for="filter-order-status" class="sr-only">Filter by Status</label>
				<select
					id="filter-order-status"
					name="status"
					bind:value={filterStatus}
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				>
					<option value="">All Statuses</option>
					{#each ORDER_STATUS_OPTIONS as statusOption (statusOption)}
						<option value={statusOption}>{statusOption}</option>
					{/each}
				</select>
			</div>

			<div class="md:col-span-2">
				<label for="filter-order-creator" class="sr-only">Filter by Created By</label>
				<select
					id="filter-order-creator"
					name="creator"
					bind:value={filterCreator}
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				>
					<option value="all">All Creators</option>
					{#each data.creatorOptions as creatorOption (creatorOption.id)}
						<option value={creatorOption.id}>
							{creatorOption.id === data.user?.id
								? `${creatorOption.label} (Me)`
								: creatorOption.label}
						</option>
					{/each}
				</select>
			</div>

			<div class="md:col-span-2">
				<label for="filter-order-shipping" class="sr-only">Filter by Shipping Option</label>
				<select
					id="filter-order-shipping"
					name="shipping"
					bind:value={filterShipping}
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				>
					<option value="">All Shipping</option>
					{#each data.shippingOptions as shippingOpt (shippingOpt)}
						<option value={shippingOpt}>{shippingOpt}</option>
					{/each}
				</select>
			</div>

			<div class="flex items-center gap-2 md:col-span-2 md:justify-end">
				<button
					type="submit"
					class="min-h-10 flex-1 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 md:flex-none"
				>
					Filter
				</button>
				{#if hasActiveFilters}
					<button
						type="button"
						onclick={handleClearFilters}
						class="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
					>
						Clear
					</button>
				{/if}
			</div>
		</div>
	</form>

	<!-- Mobile Cards -->
	<div class="space-y-3 md:hidden {isFiltering ? 'pointer-events-none opacity-60 transition-opacity' : ''}">
		{#if data.orders.length === 0}
			<div class="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 shadow-xs">
				{hasActiveFilters
					? 'No orders match your filters.'
					: 'No orders or quotes yet. Create your first order to get started.'}
			</div>
		{:else}
			{#each data.orders as order (order.id)}
				{@const customerName = buildOrderCustomerDisplayName(order)}
				{@const lockedForSales =
					isOrderLockedForRole(order.status, data.role) ||
					isOrderMaropostSourceOfTruth({
						status: order.status,
						maropostOrderId: order.maropost_order_id
					})}
				{@const collapsed = isParentCollapsed(order.id)}
				<div class="space-y-2">
					<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
						<div class="flex items-start justify-between gap-3">
							<div class="min-w-0">
								<div class="flex flex-wrap items-center gap-1.5">
									<a
										href={`/admin/orders/${order.id}`}
										class="truncate text-base font-semibold text-slate-900 hover:text-indigo-600"
									>
										{order.order_number}
									</a>
									{#if order.maropost_order_id}
										<span class="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
											Maropost
										</span>
									{/if}
									{#if order.parent_order_id}
										<span class="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-orange-700 ring-1 ring-orange-600/20 ring-inset">
											Backorder
										</span>
									{/if}
									{#if order.backorders.length > 0}
										<button
											type="button"
											onclick={() => toggleParentBackorders(order.id)}
											aria-expanded={!collapsed}
											aria-label={`${collapsed ? 'Show' : 'Hide'} ${order.backorders.length} backorder${order.backorders.length === 1 ? '' : 's'} for ${order.order_number}`}
											class="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[11px] font-semibold text-orange-700 transition-colors hover:bg-orange-100"
										>
											<svg
												class="h-3 w-3 transition-transform duration-150 {collapsed ? '-rotate-90' : ''}"
												viewBox="0 0 20 20"
												fill="currentColor"
												aria-hidden="true"
											>
												<path
													fill-rule="evenodd"
													d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
													clip-rule="evenodd"
												/>
											</svg>
											<span>{order.backorders.length} Backorder{order.backorders.length === 1 ? '' : 's'}</span>
										</button>
									{/if}
								</div>
								{#if order.maropost_order_id && order.maropost_order_id.trim().toLowerCase() !== order.order_number.trim().toLowerCase()}
									<p class="text-[11px] font-mono text-slate-400">Ref: {order.maropost_order_id}</p>
								{/if}
								<p class="mt-0.5 truncate text-sm text-slate-700">{customerName}</p>
								{#if order.creator}
									<p class="mt-0.5 truncate text-xs text-slate-500">
										Created by {getCreatorPrimaryLabel(order)}
									</p>
								{/if}
							</div>
							<span class="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {statusBadgeClass(order.status)}">
								{order.status}
							</span>
						</div>

						<div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
							<span>{formatDateTime(order.created_at)}</span>
							<span class="text-sm font-semibold tabular-nums text-slate-900">
								{formatCurrency(order.grand_total)}
							</span>
						</div>

						<div class="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3">
							<a
								href={`/admin/orders/${order.id}`}
								class="inline-flex min-h-10 flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
							>
								{lockedForSales ? 'View' : 'Edit'}
							</a>
							{#if !lockedForSales}
								<button
									type="button"
									onclick={() => (orderPendingDelete = order)}
									class="inline-flex min-h-10 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100"
								>
									Delete
								</button>
							{/if}
						</div>
					</div>

					{#if order.backorders.length > 0 && !collapsed}
						<div class="ml-4 space-y-2 border-l-2 border-orange-300 pl-3">
							{#each order.backorders as backorder (backorder.id)}
								{@const boCustomerName = buildOrderCustomerDisplayName(backorder)}
								{@const boLockedForSales =
									isOrderLockedForRole(backorder.status, data.role) ||
									isOrderMaropostSourceOfTruth({
										status: backorder.status,
										maropostOrderId: backorder.maropost_order_id
									})}
								<div class="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 shadow-xs">
									<div class="flex items-start justify-between gap-3">
										<div class="min-w-0">
											<div class="flex flex-wrap items-center gap-1.5">
												<a
													href={`/admin/orders/${backorder.id}`}
													class="truncate text-sm font-semibold text-slate-900 hover:text-indigo-600"
												>
													{backorder.order_number}
												</a>
												{#if backorder.maropost_order_id}
													<span class="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
														Maropost
													</span>
												{/if}
												<span class="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-orange-700 ring-1 ring-orange-600/20 ring-inset">
													Backorder
												</span>
											</div>
											{#if backorder.maropost_order_id && backorder.maropost_order_id.trim().toLowerCase() !== backorder.order_number.trim().toLowerCase()}
												<p class="text-[11px] font-mono text-slate-400">Ref: {backorder.maropost_order_id}</p>
											{/if}
											<p class="mt-0.5 truncate text-sm text-slate-700">{boCustomerName}</p>
											{#if backorder.creator}
												<p class="mt-0.5 truncate text-xs text-slate-500">
													Created by {getCreatorPrimaryLabel(backorder)}
												</p>
											{/if}
										</div>
										<span class="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {statusBadgeClass(backorder.status)}">
											{backorder.status}
										</span>
									</div>

									<div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
										<span>{formatDateTime(backorder.created_at)}</span>
										<span class="text-sm font-semibold tabular-nums text-slate-900">
											{formatCurrency(backorder.grand_total)}
										</span>
									</div>

									<div class="mt-3 flex items-center gap-2 border-t border-slate-200/80 pt-3">
										<a
											href={`/admin/orders/${backorder.id}`}
											class="inline-flex min-h-9 flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
										>
											{boLockedForSales ? 'View' : 'Edit'}
										</a>
										{#if !boLockedForSales}
											<button
												type="button"
												onclick={() => (orderPendingDelete = backorder)}
												class="inline-flex min-h-9 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
											>
												Delete
											</button>
										{/if}
									</div>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		{/if}
	</div>

	<!-- Desktop Table -->
	<div class="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:block {isFiltering ? 'pointer-events-none opacity-60 transition-opacity' : ''}">
		<div class="overflow-x-auto">
			<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
				<thead class="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
					<tr>
						<th class="px-6 py-3.5">Order #</th>
						<th class="px-6 py-3.5">Status</th>
						<th class="px-6 py-3.5">Customer</th>
						<th class="px-6 py-3.5">PO #</th>
						<th class="px-6 py-3.5 text-right">Total</th>
						<th class="px-6 py-3.5">Created By</th>
						<th class="px-6 py-3.5">Created</th>
						<th class="px-6 py-3.5 text-right">Actions</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if data.orders.length === 0}
						<tr>
							<td colspan="8" class="px-6 py-10 text-center text-slate-500">
								{hasActiveFilters
									? 'No orders match your filters.'
									: 'No orders or quotes yet. Create your first order to get started.'}
							</td>
						</tr>
					{:else}
						{#each data.orders as order (order.id)}
							{@const customerName = buildOrderCustomerDisplayName(order)}
							{@const lockedForSales =
								isOrderLockedForRole(order.status, data.role) ||
								isOrderMaropostSourceOfTruth({
									status: order.status,
									maropostOrderId: order.maropost_order_id
								})}
							{@const createdTime = formatTime(order.created_at)}
							{@const collapsed = isParentCollapsed(order.id)}
							<tr class="hover:bg-slate-50/60">
								<td class="px-6 py-4 whitespace-nowrap">
									<div class="flex flex-wrap items-center gap-1.5">
										<a
											href={`/admin/orders/${order.id}`}
											class="font-semibold text-slate-900 hover:text-indigo-600"
										>
											{order.order_number}
										</a>
										{#if order.maropost_order_id}
											<span
												title={`Maropost Order: ${order.maropost_order_id}`}
												class="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
											>
												Maropost
											</span>
										{/if}
										{#if order.parent_order_id}
											<span class="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-orange-700 ring-1 ring-orange-600/20 ring-inset">
												Backorder
											</span>
										{/if}
										{#if order.backorders.length > 0}
											<button
												type="button"
												onclick={() => toggleParentBackorders(order.id)}
												aria-expanded={!collapsed}
												aria-label={`${collapsed ? 'Show' : 'Hide'} ${order.backorders.length} backorder${order.backorders.length === 1 ? '' : 's'} for ${order.order_number}`}
												class="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[11px] font-semibold text-orange-700 transition-colors hover:bg-orange-100"
											>
												<svg
													class="h-3 w-3 transition-transform duration-150 {collapsed ? '-rotate-90' : ''}"
													viewBox="0 0 20 20"
													fill="currentColor"
													aria-hidden="true"
												>
													<path
														fill-rule="evenodd"
														d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
														clip-rule="evenodd"
													/>
												</svg>
												<span>{order.backorders.length} Backorder{order.backorders.length === 1 ? '' : 's'}</span>
											</button>
										{/if}
									</div>
									{#if order.maropost_order_id && order.maropost_order_id.trim().toLowerCase() !== order.order_number.trim().toLowerCase()}
										<div class="mt-0.5 font-mono text-[11px] text-slate-400">
											Ref: {order.maropost_order_id}
										</div>
									{/if}
								</td>
								<td class="px-6 py-4 whitespace-nowrap">
									<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {statusBadgeClass(order.status)}">
										{order.status}
									</span>
								</td>
								<td class="px-6 py-4">
									<div class="font-medium text-slate-900">{customerName}</div>
									{#if order.billing_email}
										<div class="mt-0.5 text-xs text-slate-500">{order.billing_email}</div>
									{/if}
								</td>
								<td class="px-6 py-4 text-slate-600">
									{order.purchase_order_number || '—'}
								</td>
								<td class="px-6 py-4 text-right font-semibold tabular-nums whitespace-nowrap text-slate-900">
									{formatCurrency(order.grand_total)}
								</td>
								<td class="px-6 py-4 whitespace-nowrap">
									{#if order.creator}
										<div class="font-medium text-slate-900">{getCreatorPrimaryLabel(order)}</div>
										{#if order.creator.name && order.creator.email}
											<div class="mt-0.5 text-xs text-slate-500">{order.creator.email}</div>
										{/if}
									{:else}
										<span class="text-slate-400">—</span>
									{/if}
								</td>
								<td class="px-6 py-4 whitespace-nowrap text-slate-600">
									<div>{formatDate(order.created_at)}</div>
									{#if createdTime}
										<div class="mt-0.5 text-xs tabular-nums text-slate-500">{createdTime}</div>
									{/if}
								</td>
								<td class="px-6 py-4 text-right whitespace-nowrap">
									<div class="inline-flex items-center gap-2">
										<a
											href={`/admin/orders/${order.id}`}
											class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
										>
											{lockedForSales ? 'View' : 'Edit'}
										</a>
										{#if !lockedForSales}
											<button
												type="button"
												onclick={() => (orderPendingDelete = order)}
												class="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-100"
											>
												Delete
											</button>
										{/if}
									</div>
								</td>
							</tr>

							{#if order.backorders.length > 0 && !collapsed}
								{#each order.backorders as backorder (backorder.id)}
									{@const boCustomerName = buildOrderCustomerDisplayName(backorder)}
									{@const boLockedForSales =
										isOrderLockedForRole(backorder.status, data.role) ||
										isOrderMaropostSourceOfTruth({
											status: backorder.status,
											maropostOrderId: backorder.maropost_order_id
										})}
									{@const boCreatedTime = formatTime(backorder.created_at)}
									<tr class="bg-slate-50/70 hover:bg-slate-100/70">
										<td class="border-l-2 border-l-orange-300 py-3.5 pr-6 pl-10 whitespace-nowrap">
											<div class="flex flex-wrap items-center gap-1.5">
												<svg
													class="h-3.5 w-3.5 shrink-0 text-orange-400"
													viewBox="0 0 16 16"
													fill="none"
													aria-hidden="true"
												>
													<path
														d="M4 2v8a2 2 0 0 0 2 2h8"
														stroke="currentColor"
														stroke-width="1.75"
														stroke-linecap="round"
														stroke-linejoin="round"
													/>
												</svg>
												<a
													href={`/admin/orders/${backorder.id}`}
													class="font-semibold text-slate-900 hover:text-indigo-600"
												>
													{backorder.order_number}
												</a>
												{#if backorder.maropost_order_id}
													<span
														title={`Maropost Order: ${backorder.maropost_order_id}`}
														class="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
													>
														Maropost
													</span>
												{/if}
												<span class="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-orange-700 ring-1 ring-orange-600/20 ring-inset">
													Backorder
												</span>
											</div>
											{#if backorder.maropost_order_id && backorder.maropost_order_id.trim().toLowerCase() !== backorder.order_number.trim().toLowerCase()}
												<div class="mt-0.5 pl-5 font-mono text-[11px] text-slate-400">
													Ref: {backorder.maropost_order_id}
												</div>
											{/if}
										</td>
										<td class="px-6 py-3.5 whitespace-nowrap">
											<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {statusBadgeClass(backorder.status)}">
												{backorder.status}
											</span>
										</td>
										<td class="px-6 py-3.5">
											<div class="font-medium text-slate-900">{boCustomerName}</div>
											{#if backorder.billing_email}
												<div class="mt-0.5 text-xs text-slate-500">{backorder.billing_email}</div>
											{/if}
										</td>
										<td class="px-6 py-3.5 text-slate-600">
											{backorder.purchase_order_number || '—'}
										</td>
										<td class="px-6 py-3.5 text-right font-semibold tabular-nums whitespace-nowrap text-slate-900">
											{formatCurrency(backorder.grand_total)}
										</td>
										<td class="px-6 py-3.5 whitespace-nowrap">
											{#if backorder.creator}
												<div class="font-medium text-slate-900">{getCreatorPrimaryLabel(backorder)}</div>
												{#if backorder.creator.name && backorder.creator.email}
													<div class="mt-0.5 text-xs text-slate-500">{backorder.creator.email}</div>
												{/if}
											{:else}
												<span class="text-slate-400">—</span>
											{/if}
										</td>
										<td class="px-6 py-3.5 whitespace-nowrap text-slate-600">
											<div>{formatDate(backorder.created_at)}</div>
											{#if boCreatedTime}
												<div class="mt-0.5 text-xs tabular-nums text-slate-500">{boCreatedTime}</div>
											{/if}
										</td>
										<td class="px-6 py-3.5 text-right whitespace-nowrap">
											<div class="inline-flex items-center gap-2">
												<a
													href={`/admin/orders/${backorder.id}`}
													class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
												>
													{boLockedForSales ? 'View' : 'Edit'}
												</a>
												{#if !boLockedForSales}
													<button
														type="button"
														onclick={() => (orderPendingDelete = backorder)}
														class="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-100"
													>
														Delete
													</button>
												{/if}
											</div>
										</td>
									</tr>
								{/each}
							{/if}
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
	</div>

	{#if totalPages > 1}
		<div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-xs">
			<p class="text-slate-600">
				Page <span class="font-semibold text-slate-900">{data.page}</span> of{' '}
				<span class="font-semibold text-slate-900">{totalPages}</span>
			</p>
			<div class="flex items-center gap-2">
				{#if data.page > 1}
					<a
						href={buildPageHref(data.page - 1)}
						class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
					>
						Previous
					</a>
				{:else}
					<span class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-400">
						Previous
					</span>
				{/if}
				{#if data.page < totalPages}
					<a
						href={buildPageHref(data.page + 1)}
						class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
					>
						Next
					</a>
				{:else}
					<span class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-400">
						Next
					</span>
				{/if}
			</div>
		</div>
	{/if}
</div>

{#if orderPendingDelete}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close delete confirmation"
			onclick={() => {
				if (!deleting) orderPendingDelete = null;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="delete-order-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="delete-order-title" class="text-lg font-semibold text-slate-900">
				Delete {orderPendingDelete.order_type}
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Are you sure you want to delete{' '}
				<span class="font-semibold text-slate-900">{orderPendingDelete.order_number}</span>?
				This will permanently remove the order and all of its line items.
			</p>

			<form
				method="POST"
				action="?/delete"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					deleting = true;
					const deletedLabel = orderPendingDelete
						? orderPendingDelete.order_number
						: 'Order';
					return async ({ result, update }) => {
						deleting = false;
						orderPendingDelete = null;
						await update();
						if (result.type === 'success') {
							toast.success('Order deleted', {
								message: `${deletedLabel} deleted successfully.`
							});
						} else if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to delete this order.';
							toast.error('Unable to delete order', { message: errMsg });
						} else if (result.type === 'error') {
							toast.error('Unable to delete order', {
								message: 'An unexpected error occurred while deleting the order.'
							});
						}
					};
				}}
			>
				<input type="hidden" name="orderId" value={orderPendingDelete.id} />
				<button
					type="button"
					disabled={deleting}
					onclick={() => (orderPendingDelete = null)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={deleting}
					class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
				>
					{deleting ? 'Deleting...' : 'Delete'}
				</button>
			</form>
		</div>
	</div>
{/if}
