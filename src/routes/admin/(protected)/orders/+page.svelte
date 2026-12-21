<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { afterNavigate, goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import {
		flattenOrdersWithBackorders,
		partitionBulkCancelOrders,
		partitionBulkDeleteOrders
	} from '#lib/orders/bulk-actions.ts';
	import {
		ORDER_STATUS_OPTIONS,
		buildOrderCustomerDisplayName,
		formatCurrency,
		isOrderLockedForRole
	} from '#lib/orders/constants.ts';
	import { getOrderStatusBadgeClass } from '#lib/orders/status-flow.ts';
	import {
		buildOrderDraftStorageKey,
		clearOrderDraft,
		countDraftNonBlankLines,
		loadOrderDraft,
		type SavedOrderDraft
	} from '#lib/orders/draft-storage.ts';
	import {
		DEFAULT_ORDER_LIST_PAGE_SIZE,
		ORDER_LIST_PAGE_SIZE_OPTIONS,
		buildOrderListFiltersStorageKey,
		buildOrderListHref,
		buildPaginationItems,
		clearOrderListFilters,
		hasActiveOrderListFilters,
		hasExplicitOrderListFilterParams,
		loadOrderListFilters,
		normalizeOrderListFilters,
		normalizeOrderListPageSize,
		saveOrderListFilters,
		type OrderListFilters
	} from '#lib/orders/list-filters-storage.ts';
	import { clearLocalLineImagesForScope } from '#lib/orders/local-image-storage.ts';
	import { isOrderMaropostSourceOfTruth } from '#lib/orders/maropost-order.ts';
	import type { BulkOrderPdfExportFormat } from '#lib/orders/order-pdf.ts';
	import {
		computeOrderRowUnreadSummary,
		formatNotificationCount
	} from '#lib/orders/notifications.ts';
	import { notifications } from '#lib/notifications.svelte.ts';
	import OrderRowNotificationBadge from '#lib/components/orders/OrderRowNotificationBadge.svelte';
	import { toast } from '#lib/toast.svelte.ts';
	import type { PageProps } from './$types';

	type OrderRow = PageProps['data']['orders'][number];

	let { data, form }: PageProps = $props();

	let orderPendingDelete = $state<OrderRow | null>(null);
	let deleting = $state(false);
	let selectedOrderIds = $state<number[]>([]);
	let bulkConfirmMode = $state<'delete' | 'cancel' | null>(null);
	let bulkSubmitting = $state(false);
	let bulkCancelReason = $state('');
	let bulkExportModalOpen = $state(false);
	let bulkExportFormat = $state<BulkOrderPdfExportFormat>('combined');
	let bulkExporting = $state(false);
	let bulkExportProgress = $state<{
		phase: 'fetching' | 'packaging';
		completed: number;
		total: number;
		currentOrderNumber: string;
	} | null>(null);
	let bulkExportAbortController: AbortController | null = null;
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
	const selectedOrderIdSet = $derived(new Set(selectedOrderIds));
	const allPageOrders = $derived(flattenOrdersWithBackorders(data.orders));
	const visiblePageOrders = $derived(flattenOrdersWithBackorders(data.orders, collapsedParents));
	const selectedOrders = $derived(allPageOrders.filter((order) => selectedOrderIdSet.has(order.id)));
	const selectedCount = $derived(selectedOrders.length);
	const allVisibleSelected = $derived(
		visiblePageOrders.length > 0 &&
			visiblePageOrders.every((order) => selectedOrderIdSet.has(order.id))
	);
	const someVisibleSelected = $derived(
		visiblePageOrders.some((order) => selectedOrderIdSet.has(order.id)) && !allVisibleSelected
	);
	const bulkDeletePartition = $derived(partitionBulkDeleteOrders(selectedOrders, data.role));
	const bulkCancelPartition = $derived(partitionBulkCancelOrders(selectedOrders, data.role));
	const bulkDeleteSkipSummary = $derived.by(() => {
		let maropost = 0;
		let locked = 0;
		for (const item of bulkDeletePartition.skipped) {
			if (item.reason === 'maropost') maropost += 1;
			else locked += 1;
		}
		const parts: string[] = [];
		if (maropost > 0) parts.push(`${maropost} managed in Maropost`);
		if (locked > 0) parts.push(`${locked} locked Under Review`);
		return parts.join(', ');
	});
	const bulkCancelSkipSummary = $derived.by(() => {
		let alreadyCancelled = 0;
		let maropost = 0;
		let locked = 0;
		for (const item of bulkCancelPartition.skipped) {
			if (item.reason === 'already_cancelled') alreadyCancelled += 1;
			else if (item.reason === 'maropost') maropost += 1;
			else locked += 1;
		}
		const parts: string[] = [];
		if (alreadyCancelled > 0) parts.push(`${alreadyCancelled} already cancelled`);
		if (maropost > 0) parts.push(`${maropost} managed in Maropost`);
		if (locked > 0) parts.push(`${locked} locked Under Review`);
		return parts.join(', ');
	});

	$effect(() => {
		const validIds = new Set(allPageOrders.map((order) => order.id));
		const current = untrack(() => selectedOrderIds);
		const next = current.filter((id) => validIds.has(id));
		if (next.length !== current.length) {
			selectedOrderIds = next;
		}
	});

	function isOrderSelected(orderId: number): boolean {
		return selectedOrderIdSet.has(orderId);
	}

	function toggleOrderSelection(orderId: number) {
		if (selectedOrderIdSet.has(orderId)) {
			selectedOrderIds = selectedOrderIds.filter((id) => id !== orderId);
		} else {
			selectedOrderIds = [...selectedOrderIds, orderId];
		}
	}

	function toggleSelectAllVisible() {
		if (visiblePageOrders.length === 0) return;
		const visibleIds = visiblePageOrders.map((order) => order.id);
		if (allVisibleSelected) {
			const visibleSet = new Set(visibleIds);
			selectedOrderIds = selectedOrderIds.filter((id) => !visibleSet.has(id));
		} else {
			const nextSet = new Set(selectedOrderIds);
			for (const id of visibleIds) {
				nextSet.add(id);
			}
			selectedOrderIds = Array.from(nextSet);
		}
	}

	function clearOrderSelection() {
		selectedOrderIds = [];
	}

	function openBulkConfirm(mode: 'delete' | 'cancel') {
		bulkCancelReason = '';
		bulkConfirmMode = mode;
	}

	function closeBulkConfirm() {
		if (bulkSubmitting) return;
		bulkConfirmMode = null;
		bulkCancelReason = '';
	}

	function openBulkExportModal() {
		if (selectedCount === 0 || bulkSubmitting || bulkExporting) return;
		bulkExportProgress = null;
		bulkExportModalOpen = true;
	}

	function closeBulkExportModal() {
		if (bulkExporting) return;
		bulkExportModalOpen = false;
		bulkExportProgress = null;
	}

	function cancelBulkExport() {
		bulkExportAbortController?.abort();
	}

	async function handleBulkExportPdf() {
		if (bulkExporting) return;
		const targetOrders = selectedOrders.map((order) => ({
			id: order.id,
			order_number: order.order_number
		}));
		if (targetOrders.length === 0) return;

		const chosenFormat = bulkExportFormat;
		const controller = new AbortController();
		bulkExportAbortController = controller;
		bulkExporting = true;
		bulkExportProgress = {
			phase: 'fetching',
			completed: 0,
			total: targetOrders.length,
			currentOrderNumber: targetOrders[0]?.order_number ?? ''
		};

		try {
			const { bulkExportOrderPdfs } = await import('#lib/orders/order-pdf-client.ts');
			const result = await bulkExportOrderPdfs({
				orders: targetOrders,
				format: chosenFormat,
				signal: controller.signal,
				onProgress: (progress) => {
					bulkExportProgress = progress;
				}
			});

			if (result.cancelled) {
				bulkExportModalOpen = false;
				toast.info('PDF export cancelled');
				return;
			}

			const failureDetails = result.failed.map((item) => `${item.orderNumber}: ${item.error}`);

			if (result.exportedCount === 0) {
				toast.error('PDF export failed', {
					message: 'None of the selected orders could be exported.',
					details: failureDetails
				});
				return;
			}

			bulkExportModalOpen = false;

			if (result.failed.length > 0) {
				toast.warning('PDF export completed with warnings', {
					message: `Exported ${result.exportedCount} order${result.exportedCount === 1 ? '' : 's'}; ${result.failed.length} failed.`,
					details: failureDetails
				});
				return;
			}

			if (chosenFormat === 'zip') {
				toast.success('PDF export ready', {
					message: `Downloaded ${result.filename ?? 'ZIP archive'} with ${result.exportedCount} order PDF${result.exportedCount === 1 ? '' : 's'}.`
				});
			} else if (chosenFormat === 'individual') {
				toast.success('PDF export ready', {
					message: `Started download${result.exportedCount === 1 ? '' : 's'} for ${result.exportedCount} order PDF${result.exportedCount === 1 ? '' : 's'}.`
				});
			} else {
				toast.success('PDF export ready', {
					message:
						result.exportedCount === 1 && result.filename
							? `Downloaded ${result.filename}.`
							: `Downloaded ${result.filename ?? 'combined PDF'} (${result.exportedCount} orders).`
				});
			}
		} catch (err) {
			toast.error('PDF export failed', {
				message: err instanceof Error ? err.message : 'Unable to generate PDF export.'
			});
		} finally {
			bulkExporting = false;
			bulkExportProgress = null;
			bulkExportAbortController = null;
		}
	}

	function formatOrderNumberPreview(
		orders: readonly { order_number: string }[],
		limit = 5
	): { shown: string[]; remaining: number } {
		const shown = orders.slice(0, limit).map((order) => order.order_number);
		return {
			shown,
			remaining: Math.max(0, orders.length - shown.length)
		};
	}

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
	let filterShowCancelled = $state(false);
	let filterUnread = $state(false);
	let restoringSavedFilters = $state(false);

	const totalPages = $derived(Math.max(1, Math.ceil(data.totalCount / data.pageSize)));
	const paginationItems = $derived(buildPaginationItems(data.page, totalPages));
	const rangeStart = $derived(data.totalCount === 0 ? 0 : (data.page - 1) * data.pageSize + 1);
	const rangeEnd = $derived(Math.min(data.page * data.pageSize, data.totalCount));
	const filterStorageKey = $derived(buildOrderListFiltersStorageKey(data.user?.id));
	const hasActiveFilters = $derived(hasActiveOrderListFilters(data.filters));
	const isMyOrdersFilterActive = $derived(
		Boolean(data.user?.id && data.filters.creator === data.user.id)
	);
	const isShowCancelledActive = $derived(data.filters.showCancelled);
	const isUnreadFilterActive = $derived(data.filters.unread);
	const unreadOrdersCountText = $derived(formatNotificationCount(notifications.unreadOrderCount));
	const isFiltering = $derived(
		restoringSavedFilters || navigating.to?.url.pathname === '/admin/orders'
	);

	$effect(() => {
		filterQ = data.filters.q;
		filterStatus = data.filters.status;
		filterCreator = data.filters.creator;
		filterShipping = data.filters.shipping;
		filterShowCancelled = data.filters.showCancelled;
		filterUnread = data.filters.unread;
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
			creator: data.filters.creator,
			showCancelled: quickStatus === 'Cancelled' ? false : data.filters.showCancelled,
			unread: data.filters.unread
		});
	}

	function buildStatusTabHref(quickStatus: string): string {
		return buildOrderListHref(buildStatusTabFilters(quickStatus), { pageSize: data.pageSize });
	}

	function handleStatusTabClick(event: MouseEvent, quickStatus: string) {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
			return;
		}
		saveOrderListFilters(filterStorageKey, buildStatusTabFilters(quickStatus));
	}

	function toggleUnreadFilter() {
		const nextFilters = normalizeOrderListFilters({
			...data.filters,
			unread: !isUnreadFilterActive
		});
		saveOrderListFilters(filterStorageKey, nextFilters);
		void goto(buildOrderListHref(nextFilters, { pageSize: data.pageSize }));
	}

	function toggleMyOrdersFilter() {
		if (!data.user?.id) return;
		const nextCreator = isMyOrdersFilterActive ? 'all' : data.user.id;
		const nextFilters = normalizeOrderListFilters({
			...data.filters,
			creator: nextCreator
		});
		saveOrderListFilters(filterStorageKey, nextFilters);
		void goto(buildOrderListHref(nextFilters, { pageSize: data.pageSize }));
	}

	function toggleShowCancelledFilter() {
		const nextShowCancelled = !isShowCancelledActive;
		const nextStatus = nextShowCancelled || data.filters.status === 'Cancelled' ? '' : data.filters.status;
		const nextFilters = normalizeOrderListFilters({
			...data.filters,
			status: nextStatus,
			showCancelled: nextShowCancelled
		});
		saveOrderListFilters(filterStorageKey, nextFilters);
		void goto(buildOrderListHref(nextFilters, { pageSize: data.pageSize }));
	}

	function handleFilterSubmit(event: SubmitEvent) {
		event.preventDefault();
		const nextFilters = normalizeOrderListFilters({
			q: filterQ,
			status: filterStatus,
			shipping: filterShipping,
			creator: filterCreator,
			showCancelled: filterStatus === 'Cancelled' ? false : filterShowCancelled,
			unread: filterUnread
		});
		saveOrderListFilters(filterStorageKey, nextFilters);
		void goto(buildOrderListHref(nextFilters, { pageSize: data.pageSize }));
	}

	function handleClearFilters() {
		clearOrderListFilters(filterStorageKey);
		filterQ = '';
		filterStatus = '';
		filterCreator = 'all';
		filterShipping = '';
		filterShowCancelled = false;
		filterUnread = false;
		void goto(buildOrderListHref({}, { pageSize: data.pageSize }));
	}

	function buildPageHref(targetPage: number): string {
		return buildOrderListHref(data.filters, { page: targetPage, pageSize: data.pageSize });
	}

	function handlePageSizeChange(event: Event) {
		const select = event.currentTarget as HTMLSelectElement;
		const nextPageSize = normalizeOrderListPageSize(select.value);
		void goto(buildOrderListHref(data.filters, { page: 1, pageSize: nextPageSize }));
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
		return getOrderStatusBadgeClass(status);
	}
</script>

<svelte:head>
	<title>Orders &amp; Quotes — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key !== 'Escape') return;
		if (bulkExportModalOpen) {
			if (!bulkExporting) closeBulkExportModal();
		} else if (bulkConfirmMode && !bulkSubmitting) {
			closeBulkConfirm();
		} else if (orderPendingDelete && !deleting) {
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
	{:else if form?.bulkAction === 'delete'}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			{form.deletedCount} order{form.deletedCount === 1 ? '' : 's'} deleted{#if form.skippedCount > 0} ({form.skippedCount} skipped){/if}.
		</div>
	{:else if form?.bulkAction === 'cancel'}
		<div
			class="rounded-lg border p-4 text-sm {form.failedCount > 0
				? 'border-amber-200 bg-amber-50 text-amber-900'
				: 'border-emerald-200 bg-emerald-50 text-emerald-800'}"
			role="status"
		>
			{form.cancelledCount} order{form.cancelledCount === 1 ? '' : 's'} cancelled{#if form.skippedCount > 0} ({form.skippedCount} skipped){/if}{#if form.failedCount > 0}, {form.failedCount} failed{/if}.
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
			{#each ['', 'For Review', 'Under Review', 'Quote Ready', 'Quote', 'Quote Sent', 'Quote Adjustment', 'Backorder', 'Cancelled'] as quickStatus (quickStatus || 'ALL')}
				{@const isSelected = data.filters.status === quickStatus}
				<a
					href={buildStatusTabHref(quickStatus)}
					onclick={(event) => handleStatusTabClick(event, quickStatus)}
					class="inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold transition-colors {isSelected
						? quickStatus === 'Backorder'
							? 'bg-orange-600 text-white'
							: quickStatus === 'Cancelled'
								? 'bg-red-600 text-white'
								: 'bg-slate-900 text-white'
						: 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}"
				>
					{quickStatus || 'All Orders'}
				</a>
			{/each}
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<button
				type="button"
				onclick={toggleUnreadFilter}
				aria-pressed={isUnreadFilterActive}
				class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 {isUnreadFilterActive
					? 'bg-red-600 text-white hover:bg-red-700'
					: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}"
			>
				<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
					<path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
				</svg>
				<span>Unread</span>
				{#if unreadOrdersCountText}
					<span
						class="inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none tabular-nums {isUnreadFilterActive
							? 'bg-white text-red-600'
							: 'bg-red-600 text-white'}"
					>
						{unreadOrdersCountText}
					</span>
				{/if}
			</button>

			<button
				type="button"
				onclick={toggleShowCancelledFilter}
				aria-pressed={isShowCancelledActive}
				class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 {isShowCancelledActive
					? 'bg-red-600 text-white hover:bg-red-700'
					: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}"
			>
				<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
					<path d="M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
					<path
						fill-rule="evenodd"
						d="M.664 10.59a1.651 1.651 0 0 1 0-1.186A10.004 10.004 0 0 1 10 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0 1 10 17c-4.257 0-7.893-2.66-9.336-6.41ZM14 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z"
						clip-rule="evenodd"
					/>
				</svg>
				<span>Show Cancelled</span>
			</button>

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
		{#if data.pageSize !== DEFAULT_ORDER_LIST_PAGE_SIZE}
			<input type="hidden" name="pageSize" value={data.pageSize} />
		{/if}
		{#if filterShowCancelled && filterStatus !== 'Cancelled'}
			<input type="hidden" name="showCancelled" value="1" />
		{/if}
		{#if filterUnread}
			<input type="hidden" name="unread" value="1" />
		{/if}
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
					<option value="">
						{filterShowCancelled ? 'All Statuses (incl. Cancelled)' : 'All Active Statuses'}
					</option>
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

	<div class={isFiltering ? 'pointer-events-none opacity-60 transition-opacity' : ''}>
		{#if selectedCount > 0}
			<div
				role="region"
				aria-label="Bulk actions"
				class="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/90 px-4 py-3 text-sm text-slate-900 shadow-xs"
			>
				<div class="flex flex-wrap items-center gap-2.5">
					<span class="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-indigo-600 px-2 text-xs font-bold text-white tabular-nums">
						{selectedCount}
					</span>
					<span class="font-medium text-slate-900">
						order{selectedCount === 1 ? '' : 's'} selected
					</span>
					<button
						type="button"
						disabled={bulkSubmitting || bulkExporting}
						onclick={clearOrderSelection}
						class="text-xs font-semibold text-indigo-700 underline-offset-2 hover:text-indigo-900 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
					>
						Clear selection
					</button>
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						disabled={selectedCount === 0 || bulkSubmitting || bulkExporting}
						onclick={openBulkExportModal}
						class="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
					>
						<svg class="h-3.5 w-3.5 shrink-0 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m.75 12 3 3m0 0 3-3m-3 3v-6m-1.5-9H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
							/>
						</svg>
						<span>Export PDF</span>
					</button>
					<button
						type="button"
						disabled={bulkCancelPartition.eligible.length === 0 || bulkSubmitting || bulkExporting}
						onclick={() => openBulkConfirm('cancel')}
						title={bulkCancelPartition.eligible.length === 0
							? 'None of the selected orders can be cancelled (already cancelled, locked, or managed in Maropost).'
							: undefined}
						class="inline-flex min-h-9 items-center justify-center rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50"
					>
						{bulkCancelPartition.skipped.length > 0
							? `Cancel (${bulkCancelPartition.eligible.length})`
							: 'Cancel'}
					</button>
					<button
						type="button"
						disabled={bulkDeletePartition.eligible.length === 0 || bulkSubmitting || bulkExporting}
						onclick={() => openBulkConfirm('delete')}
						title={bulkDeletePartition.eligible.length === 0
							? 'None of the selected orders can be deleted (locked or managed in Maropost).'
							: undefined}
						class="inline-flex min-h-9 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
					>
						{bulkDeletePartition.skipped.length > 0
							? `Delete (${bulkDeletePartition.eligible.length})`
							: 'Delete'}
					</button>
				</div>
			</div>
		{/if}

		<!-- Mobile Cards -->
		<div class="space-y-3 md:hidden">
		{#if data.orders.length > 0}
			<label class="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-xs">
				<input
					type="checkbox"
					checked={allVisibleSelected}
					indeterminate={someVisibleSelected}
					disabled={visiblePageOrders.length === 0}
					onchange={toggleSelectAllVisible}
					aria-label={allVisibleSelected ? 'Deselect all visible orders' : 'Select all visible orders'}
					class="h-4 w-4 cursor-pointer rounded border-slate-300 text-slate-900 accent-slate-900 focus:ring-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
				/>
				<span>Select all ({visiblePageOrders.length})</span>
			</label>
		{/if}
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
				{@const rowSelected = isOrderSelected(order.id)}
				{@const rowUnread = computeOrderRowUnreadSummary(order, notifications.orderUnreadCounts)}
				{@const collapsedBackorderBadge = collapsed ? formatNotificationCount(rowUnread.backorderCount) : ''}
				<div class="space-y-2">
					<div class="rounded-xl border p-4 shadow-xs {rowSelected ? 'border-indigo-300 bg-indigo-50/30' : 'border-slate-200 bg-white'}">
						<div class="flex items-start gap-3">
							<input
								type="checkbox"
								checked={rowSelected}
								onchange={() => toggleOrderSelection(order.id)}
								aria-label={`Select order ${order.order_number}`}
								class="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 text-slate-900 accent-slate-900 focus:ring-slate-900"
							/>
							<div class="min-w-0 flex-1">
								<div class="flex items-start justify-between gap-3">
									<div class="min-w-0">
								<div class="flex flex-wrap items-center gap-1.5">
									<a
										href={`/admin/orders/${order.id}`}
										class="truncate text-base font-semibold text-slate-900 hover:text-indigo-600"
									>
										{order.order_number}
									</a>
									{#if rowUnread.ownCount > 0}
										<OrderRowNotificationBadge
											orderId={order.id}
											orderNumber={order.order_number}
											count={rowUnread.ownCount}
										/>
									{/if}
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
											{#if collapsedBackorderBadge}
												<span
													title={`${rowUnread.backorderCount} unread notification${rowUnread.backorderCount === 1 ? '' : 's'} on backorders`}
													class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white tabular-nums"
												>
													{collapsedBackorderBadge}
												</span>
											{/if}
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
							</div>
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
								{@const boSelected = isOrderSelected(backorder.id)}
								{@const boUnreadCount = notifications.getOrderUnreadCount(backorder.id)}
								<div class="rounded-xl border p-3.5 shadow-xs {boSelected ? 'border-indigo-300 bg-indigo-50/40' : 'border-slate-200 bg-slate-50/80'}">
									<div class="flex items-start gap-2.5">
										<input
											type="checkbox"
											checked={boSelected}
											onchange={() => toggleOrderSelection(backorder.id)}
											aria-label={`Select backorder ${backorder.order_number}`}
											class="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 text-slate-900 accent-slate-900 focus:ring-slate-900"
										/>
										<div class="min-w-0 flex-1">
											<div class="flex items-start justify-between gap-3">
												<div class="min-w-0">
											<div class="flex flex-wrap items-center gap-1.5">
												<a
													href={`/admin/orders/${backorder.id}`}
													class="truncate text-sm font-semibold text-slate-900 hover:text-indigo-600"
												>
													{backorder.order_number}
												</a>
												{#if boUnreadCount > 0}
													<OrderRowNotificationBadge
														orderId={backorder.id}
														orderNumber={backorder.order_number}
														count={boUnreadCount}
													/>
												{/if}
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
										</div>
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

	<!-- Desktop Table & Table Pagination -->
	<div class="md:overflow-hidden md:rounded-xl md:border md:border-slate-200 md:bg-white md:shadow-xs">
		<div class="hidden overflow-x-auto md:block">
			<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
				<caption class="sr-only">Orders and quotes list</caption>
				<thead class="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
					<tr>
						<th scope="col" class="w-12 py-3.5 pr-2 pl-4 sm:pl-6">
							<input
								type="checkbox"
								checked={allVisibleSelected}
								indeterminate={someVisibleSelected}
								disabled={visiblePageOrders.length === 0}
								onchange={toggleSelectAllVisible}
								aria-label={allVisibleSelected ? 'Deselect all visible orders' : 'Select all visible orders'}
								class="h-4 w-4 cursor-pointer rounded border-slate-300 text-slate-900 accent-slate-900 focus:ring-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
							/>
						</th>
						<th scope="col" class="px-6 py-3.5">Order #</th>
						<th scope="col" class="px-6 py-3.5">Status</th>
						<th scope="col" class="px-6 py-3.5">Customer</th>
						<th scope="col" class="px-6 py-3.5">PO #</th>
						<th scope="col" class="px-6 py-3.5 text-right">Total</th>
						<th scope="col" class="px-6 py-3.5">Created By</th>
						<th scope="col" class="px-6 py-3.5">Created</th>
						<th scope="col" class="px-6 py-3.5 text-right">Actions</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if data.orders.length === 0}
						<tr>
							<td colspan="9" class="px-6 py-10 text-center text-slate-500">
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
							{@const rowSelected = isOrderSelected(order.id)}
							{@const rowUnread = computeOrderRowUnreadSummary(order, notifications.orderUnreadCounts)}
							{@const collapsedBackorderBadge = collapsed ? formatNotificationCount(rowUnread.backorderCount) : ''}
							<tr class={rowSelected ? 'bg-indigo-50/50 hover:bg-indigo-50/80' : 'hover:bg-slate-50/60'}>
								<td class="w-12 py-4 pr-2 pl-4 whitespace-nowrap sm:pl-6">
									<input
										type="checkbox"
										checked={rowSelected}
										onchange={() => toggleOrderSelection(order.id)}
										aria-label={`Select order ${order.order_number}`}
										class="h-4 w-4 cursor-pointer rounded border-slate-300 text-slate-900 accent-slate-900 focus:ring-slate-900"
									/>
								</td>
								<td class="px-6 py-4 whitespace-nowrap">
									<div class="flex flex-wrap items-center gap-1.5">
										<a
											href={`/admin/orders/${order.id}`}
											class="font-semibold text-slate-900 hover:text-indigo-600"
										>
											{order.order_number}
										</a>
										{#if rowUnread.ownCount > 0}
											<OrderRowNotificationBadge
												orderId={order.id}
												orderNumber={order.order_number}
												count={rowUnread.ownCount}
											/>
										{/if}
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
												{#if collapsedBackorderBadge}
													<span
														title={`${rowUnread.backorderCount} unread notification${rowUnread.backorderCount === 1 ? '' : 's'} on backorders`}
														class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white tabular-nums"
													>
														{collapsedBackorderBadge}
													</span>
												{/if}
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
									{@const boSelected = isOrderSelected(backorder.id)}
									{@const boUnreadCount = notifications.getOrderUnreadCount(backorder.id)}
									<tr class={boSelected ? 'bg-indigo-50/60 hover:bg-indigo-50/90' : 'bg-slate-50/70 hover:bg-slate-100/70'}>
										<td class="w-12 border-l-2 border-l-orange-300 py-3.5 pr-2 pl-4 whitespace-nowrap sm:pl-6">
											<input
												type="checkbox"
												checked={boSelected}
												onchange={() => toggleOrderSelection(backorder.id)}
												aria-label={`Select backorder ${backorder.order_number}`}
												class="h-4 w-4 cursor-pointer rounded border-slate-300 text-slate-900 accent-slate-900 focus:ring-slate-900"
											/>
										</td>
										<td class="py-3.5 pr-6 pl-10 whitespace-nowrap">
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
												{#if boUnreadCount > 0}
													<OrderRowNotificationBadge
														orderId={backorder.id}
														orderNumber={backorder.order_number}
														count={boUnreadCount}
													/>
												{/if}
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

		{#if data.totalCount > 0}
			<div class="mt-3 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between md:mt-0 md:rounded-none md:border-0 md:border-t md:border-slate-200 md:bg-slate-50/60 md:px-6 md:shadow-none">
				<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:justify-start">
					<p class="text-slate-600 tabular-nums">
						Showing <span class="font-semibold text-slate-900">{rangeStart}–{rangeEnd}</span> of{' '}
						<span class="font-semibold text-slate-900">{data.totalCount.toLocaleString()}</span>{' '}
						order{data.totalCount === 1 ? '' : 's'}
					</p>

					<div class="flex items-center gap-2">
						<label for="orders-page-size" class="text-xs font-medium text-slate-600">
							Rows per page
						</label>
						<select
							id="orders-page-size"
							value={String(data.pageSize)}
							onchange={handlePageSizeChange}
							class="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 tabular-nums focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each ORDER_LIST_PAGE_SIZE_OPTIONS as sizeOption (sizeOption)}
								<option value={String(sizeOption)}>{sizeOption}</option>
							{/each}
						</select>
					</div>
				</div>

				<nav aria-label="Orders pagination" class="flex items-center justify-between gap-1.5 sm:justify-end">
					{#if data.page > 1}
						<a
							href={buildPageHref(data.page - 1)}
							class="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
						>
							<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
								<path
									fill-rule="evenodd"
									d="M11.78 5.22a.75.75 0 0 1 0 1.06L8.06 10l3.72 3.72a.75.75 0 1 1-1.06 1.06l-4.25-4.25a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0Z"
									clip-rule="evenodd"
								/>
							</svg>
							<span>Previous</span>
						</a>
					{:else}
						<span
							aria-disabled="true"
							class="inline-flex min-h-9 cursor-not-allowed items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-400"
						>
							<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
								<path
									fill-rule="evenodd"
									d="M11.78 5.22a.75.75 0 0 1 0 1.06L8.06 10l3.72 3.72a.75.75 0 1 1-1.06 1.06l-4.25-4.25a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0Z"
									clip-rule="evenodd"
								/>
							</svg>
							<span>Previous</span>
						</span>
					{/if}

					<span class="px-2 text-xs font-medium text-slate-600 tabular-nums sm:hidden">
						Page <span class="font-semibold text-slate-900">{data.page}</span> of{' '}
						<span class="font-semibold text-slate-900">{totalPages}</span>
					</span>

					<ul class="hidden items-center gap-1 sm:flex">
						{#each paginationItems as item, index (`${item}-${index}`)}
							<li>
								{#if item === 'ellipsis'}
									<span
										aria-hidden="true"
										class="inline-flex min-h-9 min-w-8 items-center justify-center px-1 text-xs font-medium text-slate-400"
									>
										&hellip;
									</span>
								{:else if item === data.page}
									<a
										href={buildPageHref(item)}
										aria-label={`Page ${item}`}
										aria-current="page"
										class="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg bg-slate-900 px-2.5 text-xs font-semibold text-white tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
									>
										{item}
									</a>
								{:else}
									<a
										href={buildPageHref(item)}
										aria-label={`Page ${item}`}
										class="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 tabular-nums transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
									>
										{item}
									</a>
								{/if}
							</li>
						{/each}
					</ul>

					{#if data.page < totalPages}
						<a
							href={buildPageHref(data.page + 1)}
							class="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
						>
							<span>Next</span>
							<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
								<path
									fill-rule="evenodd"
									d="M8.22 5.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L11.94 10 8.22 6.28a.75.75 0 0 1 0-1.06Z"
									clip-rule="evenodd"
								/>
							</svg>
						</a>
					{:else}
						<span
							aria-disabled="true"
							class="inline-flex min-h-9 cursor-not-allowed items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-400"
						>
							<span>Next</span>
							<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
								<path
									fill-rule="evenodd"
									d="M8.22 5.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L11.94 10 8.22 6.28a.75.75 0 0 1 0-1.06Z"
									clip-rule="evenodd"
								/>
							</svg>
						</span>
					{/if}
				</nav>
			</div>
		{/if}
	</div>
	</div>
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

{#if bulkConfirmMode === 'delete'}
	{@const preview = formatOrderNumberPreview(bulkDeletePartition.eligible)}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close bulk delete confirmation"
			onclick={closeBulkConfirm}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="bulk-delete-orders-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="bulk-delete-orders-title" class="text-lg font-semibold text-slate-900">
				Delete {bulkDeletePartition.eligible.length} order{bulkDeletePartition.eligible.length === 1 ? '' : 's'}
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				This will permanently remove the selected eligible orders and all of their line items.
			</p>

			{#if preview.shown.length > 0}
				<div class="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
					<span class="font-semibold text-slate-900">{preview.shown.join(', ')}</span>{#if preview.remaining > 0}
						<span class="text-slate-500"> + {preview.remaining} more</span>
					{/if}
				</div>
			{/if}

			{#if bulkDeletePartition.skipped.length > 0}
				<div class="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
					{bulkDeletePartition.skipped.length} selected order{bulkDeletePartition.skipped.length === 1 ? '' : 's'} will be skipped ({bulkDeleteSkipSummary}).
				</div>
			{/if}

			<form
				method="POST"
				action="?/bulkDelete"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					bulkSubmitting = true;
					return async ({ result, update }) => {
						bulkSubmitting = false;
						bulkConfirmMode = null;
						if (
							result.type === 'success' &&
							result.data &&
							typeof result.data === 'object' &&
							'processedOrderIds' in result.data &&
							Array.isArray(result.data.processedOrderIds)
						) {
							const removedSet = new Set(
								result.data.processedOrderIds.filter((id): id is number => typeof id === 'number')
							);
							selectedOrderIds = selectedOrderIds.filter((id) => !removedSet.has(id));
						}
						await update();
						if (result.type === 'success') {
							const dataObj =
								result.data && typeof result.data === 'object' ? result.data : {};
							const deletedCount =
								'deletedCount' in dataObj && typeof dataObj.deletedCount === 'number'
									? dataObj.deletedCount
									: 0;
							const skippedCount =
								'skippedCount' in dataObj && typeof dataObj.skippedCount === 'number'
									? dataObj.skippedCount
									: 0;
							toast.success('Orders deleted', {
								message: `${deletedCount} order${deletedCount === 1 ? '' : 's'} deleted${skippedCount > 0 ? ` (${skippedCount} skipped)` : ''}.`
							});
						} else if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to delete the selected orders.';
							toast.error('Unable to delete orders', { message: errMsg });
						} else if (result.type === 'error') {
							toast.error('Unable to delete orders', {
								message: 'An unexpected error occurred while deleting orders.'
							});
						}
					};
				}}
			>
				{#each selectedOrderIds as id (id)}
					<input type="hidden" name="orderIds" value={id} />
				{/each}
				<button
					type="button"
					disabled={bulkSubmitting}
					onclick={closeBulkConfirm}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={bulkSubmitting || bulkDeletePartition.eligible.length === 0}
					class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
				>
					{bulkSubmitting
						? 'Deleting...'
						: `Delete ${bulkDeletePartition.eligible.length} order${bulkDeletePartition.eligible.length === 1 ? '' : 's'}`}
				</button>
			</form>
		</div>
	</div>
{/if}

{#if bulkConfirmMode === 'cancel'}
	{@const preview = formatOrderNumberPreview(bulkCancelPartition.eligible)}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close bulk cancel confirmation"
			onclick={closeBulkConfirm}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="bulk-cancel-orders-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="bulk-cancel-orders-title" class="text-lg font-semibold text-slate-900">
				Cancel {bulkCancelPartition.eligible.length} order{bulkCancelPartition.eligible.length === 1 ? '' : 's'}
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Selected eligible orders will be marked as Cancelled and any open quote approval links will be revoked.
			</p>

			{#if preview.shown.length > 0}
				<div class="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
					<span class="font-semibold text-slate-900">{preview.shown.join(', ')}</span>{#if preview.remaining > 0}
						<span class="text-slate-500"> + {preview.remaining} more</span>
					{/if}
				</div>
			{/if}

			{#if bulkCancelPartition.skipped.length > 0}
				<div class="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
					{bulkCancelPartition.skipped.length} selected order{bulkCancelPartition.skipped.length === 1 ? '' : 's'} will be skipped ({bulkCancelSkipSummary}).
				</div>
			{/if}

			<form
				method="POST"
				action="?/bulkCancel"
				class="mt-4 space-y-4"
				use:enhance={() => {
					bulkSubmitting = true;
					return async ({ result, update }) => {
						bulkSubmitting = false;
						bulkConfirmMode = null;
						bulkCancelReason = '';
						if (
							result.type === 'success' &&
							result.data &&
							typeof result.data === 'object' &&
							'processedOrderIds' in result.data &&
							Array.isArray(result.data.processedOrderIds)
						) {
							const removedSet = new Set(
								result.data.processedOrderIds.filter((id): id is number => typeof id === 'number')
							);
							selectedOrderIds = selectedOrderIds.filter((id) => !removedSet.has(id));
						}
						await update();
						if (result.type === 'success') {
							const dataObj =
								result.data && typeof result.data === 'object' ? result.data : {};
							const cancelledCount =
								'cancelledCount' in dataObj && typeof dataObj.cancelledCount === 'number'
									? dataObj.cancelledCount
									: 0;
							const skippedCount =
								'skippedCount' in dataObj && typeof dataObj.skippedCount === 'number'
									? dataObj.skippedCount
									: 0;
							const failedCount =
								'failedCount' in dataObj && typeof dataObj.failedCount === 'number'
									? dataObj.failedCount
									: 0;
							const failedMessages =
								'failedMessages' in dataObj && Array.isArray(dataObj.failedMessages)
									? dataObj.failedMessages.filter((msg): msg is string => typeof msg === 'string')
									: undefined;
							const summary = `${cancelledCount} order${cancelledCount === 1 ? '' : 's'} cancelled${skippedCount > 0 ? ` (${skippedCount} skipped)` : ''}${failedCount > 0 ? `, ${failedCount} failed` : ''}.`;
							if (failedCount > 0) {
								toast.warning('Some orders could not be cancelled', {
									message: summary,
									details: failedMessages
								});
							} else {
								toast.success('Orders cancelled', { message: summary });
							}
						} else if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to cancel the selected orders.';
							toast.error('Unable to cancel orders', { message: errMsg });
						} else if (result.type === 'error') {
							toast.error('Unable to cancel orders', {
								message: 'An unexpected error occurred while cancelling orders.'
							});
						}
					};
				}}
			>
				{#each selectedOrderIds as id (id)}
					<input type="hidden" name="orderIds" value={id} />
				{/each}
				<div>
					<label for="bulk-cancel-reason" class="block text-xs font-medium text-slate-700">
						Cancellation reason (optional)
					</label>
					<textarea
						id="bulk-cancel-reason"
						name="cancellation_reason"
						rows="3"
						maxlength="1000"
						bind:value={bulkCancelReason}
						placeholder="Add a reason recorded in each order's history..."
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					></textarea>
				</div>

				<div class="flex items-center justify-end gap-2">
					<button
						type="button"
						disabled={bulkSubmitting}
						onclick={closeBulkConfirm}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
					>
						Keep orders
					</button>
					<button
						type="submit"
						disabled={bulkSubmitting || bulkCancelPartition.eligible.length === 0}
						class="min-h-10 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
					>
						{bulkSubmitting
							? 'Cancelling...'
							: `Cancel ${bulkCancelPartition.eligible.length} order${bulkCancelPartition.eligible.length === 1 ? '' : 's'}`}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

{#if bulkExportModalOpen}
	{@const preview = formatOrderNumberPreview(selectedOrders)}
	{@const exportPercent = bulkExportProgress
		? bulkExportProgress.phase === 'packaging'
			? 100
			: bulkExportProgress.total > 0
				? Math.min(100, Math.round((bulkExportProgress.completed / bulkExportProgress.total) * 100))
				: 0
		: 0}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close export PDF modal"
			onclick={closeBulkExportModal}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="bulk-export-pdf-title"
			class="relative z-10 w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="bulk-export-pdf-title" class="text-lg font-semibold text-slate-900">
				Export {selectedCount} order{selectedCount === 1 ? '' : 's'} to PDF
			</h2>
			<p class="mt-1.5 text-sm text-slate-600">
				Choose how to download the selected order PDFs{#if selectedCount > 1} (in table display order){/if}.
			</p>

			{#if preview.shown.length > 0}
				<div class="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
					<span class="font-semibold text-slate-900">{preview.shown.join(', ')}</span>{#if preview.remaining > 0}
						<span class="text-slate-500"> + {preview.remaining} more</span>
					{/if}
				</div>
			{/if}

			<fieldset class="mt-4 space-y-2.5" disabled={bulkExporting}>
				<legend class="text-xs font-semibold tracking-wide text-slate-600 uppercase">
					Export format
				</legend>

				<label
					class="flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors {bulkExportFormat === 'combined'
						? 'border-emerald-500 bg-emerald-50/50 ring-1 ring-emerald-500/30'
						: 'border-slate-200 bg-white hover:bg-slate-50'} {bulkExporting ? 'cursor-not-allowed opacity-70' : ''}"
				>
					<input
						type="radio"
						name="bulk_export_format"
						value="combined"
						bind:group={bulkExportFormat}
						class="mt-0.5 h-4 w-4 shrink-0 border-slate-300 text-emerald-700 accent-emerald-700 focus:ring-emerald-600"
					/>
					<div class="min-w-0">
						<div class="text-sm font-semibold text-slate-900">Combined PDF (1 file)</div>
						<p class="mt-0.5 text-xs text-slate-600">
							{#if selectedCount === 1}
								Downloads this order as a single PDF file.
							{:else}
								Merges all selected orders into a single multi-page PDF. Each order keeps its own Page 1 of N numbering.
							{/if}
						</p>
					</div>
				</label>

				<label
					class="flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors {bulkExportFormat === 'zip'
						? 'border-emerald-500 bg-emerald-50/50 ring-1 ring-emerald-500/30'
						: 'border-slate-200 bg-white hover:bg-slate-50'} {bulkExporting ? 'cursor-not-allowed opacity-70' : ''}"
				>
					<input
						type="radio"
						name="bulk_export_format"
						value="zip"
						bind:group={bulkExportFormat}
						class="mt-0.5 h-4 w-4 shrink-0 border-slate-300 text-emerald-700 accent-emerald-700 focus:ring-emerald-600"
					/>
					<div class="min-w-0">
						<div class="text-sm font-semibold text-slate-900">Separate PDFs (.zip)</div>
						<p class="mt-0.5 text-xs text-slate-600">
							Downloads a single ZIP archive containing one individual PDF file per order.
						</p>
					</div>
				</label>

				<label
					class="flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors {bulkExportFormat === 'individual'
						? 'border-emerald-500 bg-emerald-50/50 ring-1 ring-emerald-500/30'
						: 'border-slate-200 bg-white hover:bg-slate-50'} {bulkExporting ? 'cursor-not-allowed opacity-70' : ''}"
				>
					<input
						type="radio"
						name="bulk_export_format"
						value="individual"
						bind:group={bulkExportFormat}
						class="mt-0.5 h-4 w-4 shrink-0 border-slate-300 text-emerald-700 accent-emerald-700 focus:ring-emerald-600"
					/>
					<div class="min-w-0">
						<div class="text-sm font-semibold text-slate-900">Individual PDF files</div>
						<p class="mt-0.5 text-xs text-slate-600">
							Downloads each order as its own separate PDF file directly (no ZIP).
						</p>
						{#if bulkExportFormat === 'individual' && selectedCount > 1}
							<p class="mt-1 text-[11px] font-medium text-amber-800">
								Your browser may prompt to allow multiple downloads.
							</p>
						{/if}
					</div>
				</label>
			</fieldset>

			{#if bulkExporting && bulkExportProgress}
				<div class="mt-4 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3" role="status" aria-live="polite">
					<div class="flex items-center justify-between gap-2 text-xs font-medium text-emerald-900">
						<span class="truncate">
							{#if bulkExportProgress.phase === 'packaging'}
								{#if bulkExportFormat === 'zip'}
									Creating ZIP archive...
								{:else if bulkExportFormat === 'individual'}
									Starting downloads...
								{:else}
									Merging PDF...
								{/if}
							{:else}
								Exporting {bulkExportProgress.completed} of {bulkExportProgress.total}{#if bulkExportProgress.currentOrderNumber} ({bulkExportProgress.currentOrderNumber}){/if}
							{/if}
						</span>
						<span class="shrink-0 tabular-nums">{exportPercent}%</span>
					</div>
					<div class="h-2 w-full overflow-hidden rounded-full bg-emerald-100">
						<div
							class="h-full rounded-full bg-emerald-600 transition-all duration-150"
							style={`width: ${exportPercent}%`}
						></div>
					</div>
				</div>
			{/if}

			<div class="mt-5 flex items-center justify-end gap-2">
				{#if bulkExporting}
					<button
						type="button"
						onclick={cancelBulkExport}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
					>
						Cancel export
					</button>
					<button
						type="button"
						disabled
						class="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white opacity-70"
					>
						<svg class="h-4 w-4 animate-spin text-white" viewBox="0 0 24 24" fill="none" aria-hidden="true">
							<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
							<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
						</svg>
						<span>Exporting...</span>
					</button>
				{:else}
					<button
						type="button"
						onclick={closeBulkExportModal}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
					>
						Cancel
					</button>
					<button
						type="button"
						disabled={selectedCount === 0}
						onclick={() => void handleBulkExportPdf()}
						class="min-h-10 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
					>
						{#if bulkExportFormat === 'zip'}
							Export ZIP ({selectedCount})
						{:else if bulkExportFormat === 'individual'}
							Download {selectedCount} PDF{selectedCount === 1 ? '' : 's'}
						{:else}
							{selectedCount === 1 ? 'Export PDF' : 'Export Combined PDF'}
						{/if}
					</button>
				{/if}
			</div>
		</div>
	</div>
{/if}
