<script lang="ts">
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import {
		buildOrderHistoryDatePreset,
		validateAndNormalizeOrderHistoryDateRange,
		type OrderHistoryDatePreset,
		type OrderHistorySyncLogLevel
	} from '#lib/orders/history-batch-sync.ts';
	import type { PageProps } from './$types';

	interface SyncLogEntry {
		id: number;
		sync_run_id: string;
		level: OrderHistorySyncLogLevel | string;
		page: number | null;
		maropost_order_id: string | null;
		customer_username: string | null;
		message: string;
		created_at: string;
	}

	type SyncRunRow = PageProps['data']['recentRuns'][number];

	let { data }: PageProps = $props();

	let dateFrom = $state('');
	let dateTo = $state('');
	let dateRangeHydrated = false;

	$effect(() => {
		if (!dateRangeHydrated) {
			dateFrom = data.defaultDateRange.fromDate;
			dateTo = data.defaultDateRange.toDate;
			dateRangeHydrated = true;
		}
	});

	let syncing = $state(false);
	let activeSyncId = $state<string | null>(null);
	let cancelRequested = $state(false);
	let clearingStale = $state(false);
	let currentPage = $state(0);
	let pagesFetched = $state(0);
	let ordersFetched = $state(0);
	let ordersImported = $state(0);
	let ordersUpdated = $state(0);
	let linesUpserted = $state(0);
	let ordersSkipped = $state(0);
	let ordersFailed = $state(0);
	let elapsedSeconds = $state(0);
	let statusNote = $state<string | null>(null);
	let resultBanner = $state<{
		type: 'success' | 'warning' | 'error';
		title: string;
		message: string;
	} | null>(null);

	let liveLogs = $state<SyncLogEntry[]>([]);
	let liveLogLevel = $state<'all' | 'warning' | 'error'>('all');

	let drawerRun = $state<SyncRunRow | null>(null);
	let drawerLogs = $state<SyncLogEntry[]>([]);
	let drawerTotalCount = $state(0);
	let drawerLevel = $state<OrderHistorySyncLogLevel | 'all'>('all');
	let drawerLoading = $state(false);
	let drawerError = $state<string | null>(null);

	const lastCompletedRun = $derived(
		data.recentRuns.find((run) => run.status === 'completed') ?? null
	);

	const interruptedRun = $derived(
		!syncing ? (data.recentRuns.find((run) => run.status === 'running') ?? null) : null
	);

	const dateValidation = $derived(validateAndNormalizeOrderHistoryDateRange(dateFrom, dateTo));

	const filteredLiveLogs = $derived(
		liveLogLevel === 'all'
			? liveLogs
			: liveLogs.filter((entry) => entry.level === liveLogLevel)
	);

	const liveWarningCount = $derived(
		liveLogs.filter((entry) => entry.level === 'warning').length
	);
	const liveErrorCount = $derived(liveLogs.filter((entry) => entry.level === 'error').length);

	beforeNavigate(({ cancel }) => {
		if (syncing) {
			const leave = window.confirm(
				'Order history sync is still running in this tab. Leaving now will pause it (you can resume later). Leave anyway?'
			);
			if (!leave) {
				cancel();
			}
		}
	});

	$effect(() => {
		if (!syncing) return;

		const interval = setInterval(() => {
			elapsedSeconds += 1;
		}, 1000);

		const handleBeforeUnload = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			e.returnValue = '';
		};

		window.addEventListener('beforeunload', handleBeforeUnload);

		return () => {
			clearInterval(interval);
			window.removeEventListener('beforeunload', handleBeforeUnload);
		};
	});

	function applyPreset(preset: OrderHistoryDatePreset) {
		if (syncing) return;
		const range = buildOrderHistoryDatePreset(preset);
		dateFrom = range.fromDate;
		dateTo = range.toDate;
		resultBanner = null;
	}

	function isPresetActive(preset: OrderHistoryDatePreset): boolean {
		const range = buildOrderHistoryDatePreset(preset);
		return dateFrom === range.fromDate && dateTo === range.toDate;
	}

	function formatDateTime(iso: string | null): string {
		if (!iso) return '—';
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return iso;
		return date.toLocaleString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	function formatDateOnly(iso: string | null): string {
		if (!iso) return '—';
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return iso;
		return date.toLocaleDateString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric'
		});
	}

	function formatLogTime(iso: string | null): string {
		if (!iso) return '';
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return '';
		return date.toLocaleTimeString('en-AU', {
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
	}

	function displayRunStatus(run: SyncRunRow): string {
		if (run.status === 'running' && (!syncing || activeSyncId !== run.id)) {
			return 'Interrupted';
		}
		return run.status;
	}

	function runStatusBadgeClass(run: SyncRunRow): string {
		const effectiveStatus =
			run.status === 'running' && (!syncing || activeSyncId !== run.id)
				? 'interrupted'
				: run.status;

		switch (effectiveStatus) {
			case 'completed':
				return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
			case 'cancelled':
			case 'interrupted':
				return 'bg-amber-50 text-amber-800 ring-amber-600/20';
			case 'failed':
				return 'bg-red-50 text-red-700 ring-red-600/20';
			default:
				return 'bg-indigo-50 text-indigo-700 ring-indigo-600/20';
		}
	}

	function logLevelBadgeClass(level: string): string {
		switch (level) {
			case 'error':
				return 'bg-red-100 text-red-800 ring-red-600/20';
			case 'warning':
				return 'bg-amber-100 text-amber-800 ring-amber-600/20';
			default:
				return 'bg-slate-100 text-slate-700 ring-slate-500/20';
		}
	}

	function appendLiveLogs(entries: unknown) {
		if (!Array.isArray(entries) || entries.length === 0) return;
		const valid = entries.filter(
			(item): item is SyncLogEntry =>
				Boolean(item && typeof item === 'object' && 'message' in item)
		);
		if (valid.length === 0) return;
		liveLogs = [...liveLogs, ...valid];
	}

	async function fetchRunLogs(syncId: string, level: OrderHistorySyncLogLevel | 'all' = 'all') {
		const params = new URLSearchParams({ syncId, level });
		const response = await fetch(`/admin/orders/fetch/api/sync?${params.toString()}`);
		const payload = (await response.json().catch(() => ({}))) as {
			logs?: SyncLogEntry[];
			totalCount?: number;
			error?: string;
		};
		if (!response.ok) {
			throw new Error(payload.error || `Failed to load sync logs (HTTP ${response.status}).`);
		}
		return {
			logs: Array.isArray(payload.logs) ? payload.logs : [],
			totalCount: Number(payload.totalCount ?? 0)
		};
	}

	async function openRunLogsDrawer(run: SyncRunRow) {
		drawerRun = run;
		drawerLevel = 'all';
		drawerLogs = [];
		drawerTotalCount = 0;
		drawerError = null;
		drawerLoading = true;

		try {
			const res = await fetchRunLogs(run.id, 'all');
			drawerLogs = res.logs;
			drawerTotalCount = res.totalCount;
		} catch (err) {
			drawerError = err instanceof Error ? err.message : 'Unable to load run logs.';
		} finally {
			drawerLoading = false;
		}
	}

	async function changeDrawerLevel(level: OrderHistorySyncLogLevel | 'all') {
		if (!drawerRun) return;
		drawerLevel = level;
		drawerLoading = true;
		drawerError = null;

		try {
			const res = await fetchRunLogs(drawerRun.id, level);
			drawerLogs = res.logs;
			drawerTotalCount = res.totalCount;
		} catch (err) {
			drawerError = err instanceof Error ? err.message : 'Unable to load run logs.';
		} finally {
			drawerLoading = false;
		}
	}

	function closeRunLogsDrawer() {
		drawerRun = null;
		drawerLogs = [];
		drawerError = null;
	}

	async function postSyncStep(payload: Record<string, unknown>) {
		const signal =
			typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
				? AbortSignal.timeout(45_000)
				: undefined;

		let response: Response;
		try {
			response = await fetch('/admin/orders/fetch/api/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload),
				signal
			});
		} catch (err) {
			if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
				throw new Error('Request timed out while waiting for Maropost/server response.');
			}
			throw new Error(
				err instanceof Error ? err.message : 'Network error while contacting sync server.'
			);
		}

		const rawText = await response.text();
		let json: Record<string, unknown> = {};
		try {
			json = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
		} catch {
			if (!response.ok) {
				throw new Error(`Sync request failed (HTTP ${response.status}).`);
			}
			throw new Error('Server returned an unexpected non-JSON response.');
		}

		if (!response.ok) {
			throw new Error(
				typeof json.error === 'string' && json.error
					? json.error
					: `Sync request failed (HTTP ${response.status}).`
			);
		}
		return json;
	}

	async function postPageWithRetry(syncId: string, page: number) {
		const maxAttempts = 3;
		let lastError: unknown;

		for (let attempt = 1; attempt <= maxAttempts; attempt++) {
			try {
				const result = await postSyncStep({
					step: 'page',
					syncId,
					page
				});
				statusNote = null;
				return result;
			} catch (err) {
				lastError = err;
				if (cancelRequested || attempt >= maxAttempts) {
					break;
				}
				statusNote = `Batch ${page + 1} timed out or failed — retrying (attempt ${attempt + 1}/${maxAttempts})...`;
				await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
			}
		}

		throw lastError instanceof Error
			? lastError
			: new Error('Failed to fetch order history batch.');
	}

	async function markInterruptedCancelled(runId: string) {
		if (syncing || clearingStale) return;
		clearingStale = true;
		resultBanner = null;
		try {
			await postSyncStep({
				step: 'finalize',
				syncId: runId,
				status: 'cancelled',
				errorMessage: 'Interrupted before completion.'
			});
		} catch (err) {
			resultBanner = {
				type: 'error',
				title: 'Could not update sync status',
				message: err instanceof Error ? err.message : 'Failed to mark sync as cancelled.'
			};
		} finally {
			clearingStale = false;
			await invalidateAll();
		}
	}

	async function runSync(resumeRun: SyncRunRow | null = null) {
		if (syncing || !data.isMaropostConfigured) return;

		if (!resumeRun && !dateValidation.ok) {
			resultBanner = {
				type: 'error',
				title: 'Invalid date range',
				message: dateValidation.error
			};
			return;
		}

		syncing = true;
		cancelRequested = false;
		statusNote = null;
		elapsedSeconds = 0;
		resultBanner = null;
		liveLogLevel = 'all';

		let syncId: string | null = null;
		let page = 0;

		if (resumeRun) {
			syncId = resumeRun.id;
			activeSyncId = syncId;
			page = resumeRun.pages_fetched;
			currentPage = page + 1;
			pagesFetched = resumeRun.pages_fetched;
			ordersFetched = resumeRun.orders_fetched;
			ordersImported = resumeRun.orders_imported;
			ordersUpdated = resumeRun.orders_updated;
			linesUpserted = resumeRun.lines_upserted;
			ordersSkipped = resumeRun.orders_skipped;
			ordersFailed = resumeRun.orders_failed;
			try {
				const existing = await fetchRunLogs(syncId, 'all');
				liveLogs = existing.logs;
			} catch {
				liveLogs = [];
			}
		} else {
			activeSyncId = null;
			currentPage = 0;
			pagesFetched = 0;
			ordersFetched = 0;
			ordersImported = 0;
			ordersUpdated = 0;
			linesUpserted = 0;
			ordersSkipped = 0;
			ordersFailed = 0;
			liveLogs = [];
		}

		try {
			if (!syncId) {
				const startPayload = await postSyncStep({
					step: 'start',
					dateFrom,
					dateTo
				});
				syncId = String(startPayload.syncId);
				activeSyncId = syncId;
				if (startPayload.log) {
					appendLiveLogs([startPayload.log]);
				}
			}

			let hasMore = true;

			while (hasMore && !cancelRequested) {
				currentPage = page + 1;
				const pageResult = await postPageWithRetry(syncId, page);

				const fetched = Number(pageResult.fetchedCount ?? 0);
				const imported = Number(pageResult.importedCount ?? 0);
				const updated = Number(pageResult.updatedCount ?? 0);
				const lines = Number(pageResult.linesUpserted ?? 0);
				const skipped = Number(pageResult.skippedCount ?? 0);
				const failed = Number(pageResult.failedCount ?? 0);
				hasMore = Boolean(pageResult.hasMore);

				pagesFetched += 1;
				ordersFetched += fetched;
				ordersImported += imported;
				ordersUpdated += updated;
				linesUpserted += lines;
				ordersSkipped += skipped;
				ordersFailed += failed;
				appendLiveLogs(pageResult.logs);
				page += 1;
			}

			if (cancelRequested) {
				const finalized = await postSyncStep({
					step: 'finalize',
					syncId,
					status: 'cancelled'
				});
				if (finalized.log) {
					appendLiveLogs([finalized.log]);
				}

				resultBanner = {
					type: 'warning',
					title: 'Sync cancelled',
					message: `Stopped after ${pagesFetched} batch(es). ${ordersImported.toLocaleString()} imported and ${ordersUpdated.toLocaleString()} updated (${linesUpserted.toLocaleString()} line items).`
				};
			} else {
				const finalized = await postSyncStep({
					step: 'finalize',
					syncId,
					status: 'completed'
				});
				if (finalized.log) {
					appendLiveLogs([finalized.log]);
				}

				resultBanner = {
					type: 'success',
					title: 'Order history sync completed',
					message: `Fetched ${ordersFetched.toLocaleString()} Dispatched order(s) across ${pagesFetched} batch(es): ${ordersImported.toLocaleString()} imported, ${ordersUpdated.toLocaleString()} updated, ${linesUpserted.toLocaleString()} line(s) saved, ${ordersSkipped.toLocaleString()} skipped, ${ordersFailed.toLocaleString()} failed.`
				};
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Unexpected sync failure.';

			if (syncId) {
				try {
					const finalized = await postSyncStep({
						step: 'finalize',
						syncId,
						status: 'failed',
						errorMessage: message
					});
					if (finalized.log) {
						appendLiveLogs([finalized.log]);
					}
				} catch {
					// Ignore secondary finalize failure
				}
			}

			resultBanner = {
				type: 'error',
				title: 'Order history sync failed',
				message
			};
		} finally {
			syncing = false;
			activeSyncId = null;
			cancelRequested = false;
			statusNote = null;
			await invalidateAll();
		}
	}
</script>

<svelte:head>
	<title>Fetch Orders — Orders — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && drawerRun) {
			closeRunLogsDrawer();
		}
	}}
/>

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<p class="text-xs font-semibold tracking-wider text-slate-500 uppercase">Orders</p>
			<h1 class="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
				Fetch Dispatched Order History
			</h1>
			<p class="mt-1 text-sm text-slate-600">
				Batch-import historical Dispatched orders from Neto / Maropost to power customer Top &amp; Recent Product suggestions.
			</p>
		</div>

		<a
			href="/admin/orders"
			class="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
		>
			View All Orders
		</a>
	</div>

	<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Dispatched Orders</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-emerald-700">
				{data.stats.orderCount.toLocaleString()}
			</p>
			<p class="mt-1 text-xs text-slate-500">
				{data.stats.distinctSkuCount.toLocaleString()} distinct SKU{data.stats.distinctSkuCount === 1 ? '' : 's'}
			</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Order Line Items</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-slate-900">
				{data.stats.lineCount.toLocaleString()}
			</p>
			<p class="mt-1 text-xs text-slate-500">Stored separately from live quotes</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Customers &amp; Coverage</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-slate-900">
				{data.stats.distinctCustomerCount.toLocaleString()}
			</p>
			<p class="mt-1 text-xs text-slate-500">
				{#if data.stats.earliestOrderDate && data.stats.latestOrderDate}
					{formatDateOnly(data.stats.earliestOrderDate)} &ndash; {formatDateOnly(data.stats.latestOrderDate)}
				{:else}
					No history synced yet
				{/if}
			</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Last Completed Sync</p>
			<p class="mt-2 text-sm font-semibold text-slate-900">
				{lastCompletedRun ? formatDateTime(lastCompletedRun.finished_at) : 'Never synced'}
			</p>
		</div>
	</div>

	{#if !data.isMaropostConfigured}
		<div class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
			<p class="font-semibold">Maropost API credentials are not configured</p>
			<p class="mt-1 text-amber-800">
				Check your connection settings under
				<a href="/admin/settings/neto-maropost" class="font-semibold underline">
					Settings &rarr; Neto Maropost connection
				</a>
				before running an order history sync.
			</p>
		</div>
	{/if}

	{#if interruptedRun}
		<div
			class="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between"
			role="status"
		>
			<div>
				<p class="font-semibold">
					Previous sync ({formatDateOnly(interruptedRun.date_from)} &ndash; {formatDateOnly(interruptedRun.date_to)}) was interrupted at batch {interruptedRun.pages_fetched}
				</p>
				<p class="mt-1 text-amber-800">
					{interruptedRun.orders_imported.toLocaleString()} imported,{' '}
					{interruptedRun.orders_updated.toLocaleString()} updated, and{' '}
					{interruptedRun.lines_upserted.toLocaleString()} line(s) saved so far. It is
					<strong>not</strong> currently running in the background.
				</p>
			</div>

			<div class="flex shrink-0 flex-wrap items-center gap-2">
				<button
					type="button"
					disabled={!data.isMaropostConfigured || clearingStale}
					onclick={() => runSync(interruptedRun)}
					class="inline-flex min-h-10 items-center justify-center rounded-lg bg-amber-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-60"
				>
					Resume Sync (from Batch {interruptedRun.pages_fetched + 1})
				</button>
				<button
					type="button"
					disabled={clearingStale}
					onclick={() => markInterruptedCancelled(interruptedRun.id)}
					class="inline-flex min-h-10 items-center justify-center rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
				>
					{clearingStale ? 'Updating...' : 'Mark as Cancelled'}
				</button>
			</div>
		</div>
	{/if}

	{#if resultBanner}
		<div
			class="rounded-lg border p-4 text-sm {resultBanner.type === 'success'
				? 'border-emerald-200 bg-emerald-50 text-emerald-900'
				: resultBanner.type === 'warning'
					? 'border-amber-200 bg-amber-50 text-amber-900'
					: 'border-red-200 bg-red-50 text-red-700'}"
			role={resultBanner.type === 'error' ? 'alert' : 'status'}
		>
			<p class="font-semibold">{resultBanner.title}</p>
			<p class="mt-1">{resultBanner.message}</p>
		</div>
	{/if}

	<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
			<div class="space-y-3">
				<div>
					<h2 class="text-base font-semibold text-slate-900">Maropost Dispatched Order Sync</h2>
					<p class="mt-1 text-sm text-slate-600">
						Fetches orders matching <code class="rounded bg-slate-100 px-1 py-0.5 text-xs">OrderStatus: Dispatched</code>
						within the selected <code class="rounded bg-slate-100 px-1 py-0.5 text-xs">DatePlaced</code> range
						in batches of <span class="font-medium tabular-nums">{data.pageSize}</span> orders per page.
					</p>
				</div>

				<div class="flex flex-wrap items-center gap-2">
					{#each [
						{ id: '30d', label: 'Last 30 Days' },
						{ id: '90d', label: 'Last 90 Days' },
						{ id: '12m', label: 'Last 12 Months' },
						{ id: 'last_year', label: 'Last Calendar Year' }
					] as preset (preset.id)}
						{@const active = isPresetActive(preset.id as OrderHistoryDatePreset)}
						<button
							type="button"
							disabled={syncing}
							onclick={() => applyPreset(preset.id as OrderHistoryDatePreset)}
							class="rounded-full px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 {active
								? 'bg-slate-900 text-white'
								: 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'}"
						>
							{preset.label}
						</button>
					{/each}
				</div>

				<div class="flex flex-wrap items-end gap-3 pt-1">
					<label class="block">
						<span class="block text-xs font-medium text-slate-600">From Date (UTC)</span>
						<input
							type="date"
							bind:value={dateFrom}
							disabled={syncing}
							class="mt-1 block min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
						/>
					</label>

					<label class="block">
						<span class="block text-xs font-medium text-slate-600">To Date (UTC)</span>
						<input
							type="date"
							bind:value={dateTo}
							disabled={syncing}
							class="mt-1 block min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
						/>
					</label>
				</div>

				{#if !dateValidation.ok}
					<p class="text-xs font-medium text-red-600">{dateValidation.error}</p>
				{/if}

				<div class="flex flex-wrap gap-1.5 pt-1">
					{#each ['OrderID', 'Username', 'Email', 'OrderStatus', 'DatePlaced', 'GrandTotal', 'OrderLine.SKU', 'OrderLine.ProductName', 'OrderLine.Quantity', 'OrderLine.UnitPrice'] as field (field)}
						<span class="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
							{field}
						</span>
					{/each}
				</div>

				<p class="text-xs text-slate-500">
					Stored in dedicated order-history tables so your operational orders and quotes under <code class="rounded bg-slate-100 px-1 py-0.5 text-[11px]">/admin/orders</code> stay untouched. Re-syncing overlapping dates safely updates existing order records without creating duplicates.
				</p>
			</div>

			<div class="flex shrink-0 items-center gap-2">
				{#if syncing}
					<button
						type="button"
						disabled={cancelRequested}
						onclick={() => (cancelRequested = true)}
						class="inline-flex min-h-11 items-center justify-center rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
					>
						{cancelRequested ? 'Cancelling after batch...' : 'Cancel Sync'}
					</button>
				{:else}
					<button
						type="button"
						disabled={!data.isMaropostConfigured || !dateValidation.ok}
						onclick={() => runSync(null)}
						class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
					>
						Fetch Dispatched Orders
					</button>
				{/if}
			</div>
		</div>

		{#if syncing}
			<div class="mt-5 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4">
				<div class="flex flex-wrap items-center justify-between gap-2 text-sm">
					<span class="font-semibold text-indigo-950">
						{cancelRequested
							? 'Stopping after current batch...'
							: `Fetching batch ${currentPage} from Maropost...`}
					</span>
					<span class="font-mono text-xs text-indigo-800 tabular-nums">
						Elapsed: {elapsedSeconds}s
					</span>
				</div>

				<div class="h-2 w-full overflow-hidden rounded-full bg-indigo-100">
					<div class="h-full w-1/2 animate-pulse rounded-full bg-indigo-600"></div>
				</div>

				<div class="grid grid-cols-2 gap-3 text-xs text-indigo-900 sm:grid-cols-4 lg:grid-cols-7">
					<div>
						<span class="text-indigo-700">Batches:</span>
						<span class="ml-1 font-semibold tabular-nums">{pagesFetched}</span>
					</div>
					<div>
						<span class="text-indigo-700">Fetched:</span>
						<span class="ml-1 font-semibold tabular-nums">{ordersFetched.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Imported:</span>
						<span class="ml-1 font-semibold tabular-nums">{ordersImported.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Updated:</span>
						<span class="ml-1 font-semibold tabular-nums">{ordersUpdated.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Lines:</span>
						<span class="ml-1 font-semibold tabular-nums">{linesUpserted.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Skipped:</span>
						<span class="ml-1 font-semibold tabular-nums">{ordersSkipped.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Failed:</span>
						<span class="ml-1 font-semibold tabular-nums">{ordersFailed.toLocaleString()}</span>
					</div>
				</div>

				{#if statusNote}
					<p class="text-xs font-medium text-amber-800">{statusNote}</p>
				{:else}
					<p class="text-xs text-indigo-700">Keep this tab open until the sync finishes.</p>
				{/if}
			</div>
		{/if}

		{#if liveLogs.length > 0}
			<div class="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-slate-100">
				<div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5">
					<div class="flex items-center gap-2">
						<span class="text-xs font-semibold tracking-wide text-slate-300 uppercase">
							Live Sync Log
						</span>
						<span class="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-300">
							{liveLogs.length}
						</span>
					</div>

					<div class="flex flex-wrap items-center gap-1.5">
						<button
							type="button"
							onclick={() => (liveLogLevel = 'all')}
							class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors {liveLogLevel === 'all'
								? 'bg-slate-700 text-white'
								: 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'}"
						>
							All ({liveLogs.length})
						</button>
						<button
							type="button"
							onclick={() => (liveLogLevel = 'warning')}
							class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors {liveLogLevel === 'warning'
								? 'bg-amber-600 text-white'
								: 'text-amber-300/80 hover:bg-slate-800'}"
						>
							Warnings ({liveWarningCount})
						</button>
						<button
							type="button"
							onclick={() => (liveLogLevel = 'error')}
							class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors {liveLogLevel === 'error'
								? 'bg-red-600 text-white'
								: 'text-red-300/80 hover:bg-slate-800'}"
						>
							Errors ({liveErrorCount})
						</button>
					</div>
				</div>

				<div class="max-h-72 space-y-1.5 overflow-y-auto p-3 font-mono text-xs">
					{#if filteredLiveLogs.length === 0}
						<p class="py-4 text-center text-slate-400">No log entries match this filter.</p>
					{:else}
						{#each filteredLiveLogs as entry, idx (`${entry.id}-${idx}`)}
							<div class="flex flex-wrap items-baseline gap-2 rounded px-2 py-1 hover:bg-slate-900/80">
								<span class="shrink-0 text-[11px] text-slate-500">
									{formatLogTime(entry.created_at)}
								</span>
								<span
									class="inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase {entry.level === 'error'
										? 'bg-red-500/20 text-red-300'
										: entry.level === 'warning'
											? 'bg-amber-500/20 text-amber-300'
											: 'bg-sky-500/20 text-sky-300'}"
								>
									{entry.level}
								</span>
								{#if entry.page !== null}
									<span class="shrink-0 text-slate-400">[Batch {entry.page + 1}]</span>
								{/if}
								{#if entry.maropost_order_id}
									<span class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
										#{entry.maropost_order_id}
									</span>
								{/if}
								{#if entry.customer_username}
									<span class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-emerald-300">
										@{entry.customer_username}
									</span>
								{/if}
								<span class="min-w-0 flex-1 break-words text-slate-200">{entry.message}</span>
							</div>
						{/each}
					{/if}
				</div>
			</div>
		{/if}
	</div>

	<div class="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
		<div class="border-b border-slate-200 px-5 py-4 sm:px-6">
			<h2 class="text-base font-semibold text-slate-900">Recent Sync History</h2>
		</div>

		<div class="overflow-x-auto">
			<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
				<thead class="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
					<tr>
						<th class="px-5 py-3">Started</th>
						<th class="px-5 py-3">Date Range</th>
						<th class="px-5 py-3">Status</th>
						<th class="px-5 py-3 text-right">Batches</th>
						<th class="px-5 py-3 text-right">Imported</th>
						<th class="px-5 py-3 text-right">Updated</th>
						<th class="px-5 py-3 text-right">Lines</th>
						<th class="px-5 py-3 text-right">Skipped / Failed</th>
						<th class="px-5 py-3 text-right">Logs</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if data.recentRuns.length === 0}
						<tr>
							<td colspan="9" class="px-5 py-8 text-center text-slate-500">
								No order history sync runs recorded yet.
							</td>
						</tr>
					{:else}
						{#each data.recentRuns as run (run.id)}
							<tr class="hover:bg-slate-50/60">
								<td class="px-5 py-3.5 whitespace-nowrap text-slate-700">
									<div>{formatDateTime(run.started_at)}</div>
									{#if run.error_message}
										<div class="mt-0.5 max-w-xs truncate text-xs text-red-600" title={run.error_message}>
											{run.error_message}
										</div>
									{:else if run.finished_at}
										<div class="mt-0.5 text-xs text-slate-400">
											Finished {formatDateTime(run.finished_at)}
										</div>
									{/if}
								</td>
								<td class="px-5 py-3.5 whitespace-nowrap text-xs text-slate-600 tabular-nums">
									{formatDateOnly(run.date_from)} &ndash; {formatDateOnly(run.date_to)}
								</td>
								<td class="px-5 py-3.5 whitespace-nowrap">
									<span
										class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset {runStatusBadgeClass(run)}"
									>
										{displayRunStatus(run)}
									</span>
								</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">
									{run.pages_fetched.toLocaleString()}
								</td>
								<td class="px-5 py-3.5 text-right font-medium tabular-nums text-emerald-700">
									{run.orders_imported.toLocaleString()}
								</td>
								<td class="px-5 py-3.5 text-right font-medium tabular-nums text-slate-900">
									{run.orders_updated.toLocaleString()}
								</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">
									{run.lines_upserted.toLocaleString()}
								</td>
								<td class="px-5 py-3.5 text-right tabular-nums">
									<span class={run.orders_skipped > 0 ? 'font-medium text-amber-700' : 'text-slate-600'}>
										{run.orders_skipped.toLocaleString()}
									</span>
									<span class="text-slate-400"> / </span>
									<span class={run.orders_failed > 0 ? 'font-medium text-red-600' : 'text-slate-600'}>
										{run.orders_failed.toLocaleString()}
									</span>
								</td>
								<td class="px-5 py-3.5 text-right whitespace-nowrap">
									<button
										type="button"
										onclick={() => openRunLogsDrawer(run)}
										class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
									>
										View Logs
									</button>
								</td>
							</tr>
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
	</div>
</div>

{#if drawerRun}
	<div class="fixed inset-0 z-50 flex justify-end">
		<button
			type="button"
			aria-label="Close sync logs drawer"
			onclick={closeRunLogsDrawer}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="order-sync-logs-title"
			class="relative z-10 flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
		>
			<div class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
				<div>
					<h2 id="order-sync-logs-title" class="text-base font-semibold text-slate-900">
						Order History Sync Logs
					</h2>
					<p class="mt-0.5 text-xs text-slate-500">
						Started {formatDateTime(drawerRun.started_at)} ·{' '}
						<span class="capitalize">{displayRunStatus(drawerRun)}</span> ·{' '}
						{drawerRun.orders_imported.toLocaleString()} imported,{' '}
						{drawerRun.orders_updated.toLocaleString()} updated,{' '}
						{drawerRun.lines_upserted.toLocaleString()} lines,{' '}
						{drawerRun.orders_skipped.toLocaleString()} skipped,{' '}
						{drawerRun.orders_failed.toLocaleString()} failed
					</p>
				</div>
				<button
					type="button"
					aria-label="Close"
					onclick={closeRunLogsDrawer}
					class="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
					</svg>
				</button>
			</div>

			<div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
				<div class="flex flex-wrap items-center gap-1.5">
					{#each [
						{ value: 'all', label: 'All' },
						{ value: 'info', label: 'Info' },
						{ value: 'warning', label: 'Warnings' },
						{ value: 'error', label: 'Errors' }
					] as tab (tab.value)}
						<button
							type="button"
							onclick={() => changeDrawerLevel(tab.value as OrderHistorySyncLogLevel | 'all')}
							class="rounded-full px-3 py-1 text-xs font-semibold transition-colors {drawerLevel === tab.value
								? 'bg-slate-900 text-white'
								: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'}"
						>
							{tab.label}
						</button>
					{/each}
				</div>

				<span class="text-xs text-slate-500 tabular-nums">
					{drawerTotalCount.toLocaleString()} entry{drawerTotalCount === 1 ? '' : ' entries'}
					{#if drawerTotalCount > drawerLogs.length}
						(showing first {drawerLogs.length})
					{/if}
				</span>
			</div>

			<div class="flex-1 overflow-y-auto p-5">
				{#if drawerRun.error_message}
					<div class="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
						<span class="font-semibold">Run error:</span> {drawerRun.error_message}
					</div>
				{/if}

				{#if drawerLoading}
					<div class="flex items-center justify-center py-12 text-sm text-slate-500">
						Loading sync logs...
					</div>
				{:else if drawerError}
					<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
						{drawerError}
					</div>
				{:else if drawerLogs.length === 0}
					<div class="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
						No log entries recorded for this filter.
					</div>
				{:else}
					<div class="space-y-2">
						{#each drawerLogs as entry (entry.id)}
							<div class="rounded-lg border border-slate-200 bg-white p-3 text-xs">
								<div class="flex flex-wrap items-center gap-2">
									<span
										class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ring-1 ring-inset {logLevelBadgeClass(entry.level)}"
									>
										{entry.level}
									</span>
									{#if entry.page !== null}
										<span class="font-mono text-slate-500">Batch {entry.page + 1}</span>
									{/if}
									{#if entry.maropost_order_id}
										<span class="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-medium text-slate-800">
											#{entry.maropost_order_id}
										</span>
									{/if}
									{#if entry.customer_username}
										<span class="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-medium text-emerald-800">
											@{entry.customer_username}
										</span>
									{/if}
									<span class="ml-auto text-slate-400 tabular-nums">
										{formatLogTime(entry.created_at)}
									</span>
								</div>
								<p class="mt-1.5 text-slate-700">{entry.message}</p>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}
