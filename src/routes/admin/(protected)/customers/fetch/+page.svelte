<script lang="ts">
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import type { CustomerSyncLogLevel } from '#lib/customers/batch-sync.ts';
	import type { PageProps } from './$types';

	interface SyncLogEntry {
		id: number;
		sync_run_id: string;
		level: CustomerSyncLogLevel | string;
		page: number | null;
		username: string | null;
		maropost_customer_id: string | null;
		message: string;
		created_at: string;
	}

	type SyncRunRow = PageProps['data']['recentRuns'][number];

	let { data }: PageProps = $props();

	let syncing = $state(false);
	let activeSyncId = $state<string | null>(null);
	let cancelRequested = $state(false);
	let clearingStale = $state(false);
	let currentPage = $state(0);
	let pagesFetched = $state(0);
	let customersFetched = $state(0);
	let customersImported = $state(0);
	let customersUpdated = $state(0);
	let customersSkipped = $state(0);
	let customersFailed = $state(0);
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
	let drawerLevel = $state<CustomerSyncLogLevel | 'all'>('all');
	let drawerLoading = $state(false);
	let drawerError = $state<string | null>(null);

	const lastCompletedRun = $derived(
		data.recentRuns.find((run) => run.status === 'completed') ?? null
	);

	const interruptedRun = $derived(
		!syncing ? (data.recentRuns.find((run) => run.status === 'running') ?? null) : null
	);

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
				'Customer sync is still running in this tab. Leaving now will pause it (you can resume later). Leave anyway?'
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

	async function fetchRunLogs(syncId: string, level: CustomerSyncLogLevel | 'all' = 'all') {
		const params = new URLSearchParams({ syncId, level });
		const response = await fetch(`/admin/customers/fetch/api/sync?${params.toString()}`);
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

	async function changeDrawerLevel(level: CustomerSyncLogLevel | 'all') {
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
				? AbortSignal.timeout(40_000)
				: undefined;

		let response: Response;
		try {
			response = await fetch('/admin/customers/fetch/api/sync', {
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

		throw lastError instanceof Error ? lastError : new Error('Failed to fetch customer batch.');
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
			customersFetched = resumeRun.customers_fetched;
			customersImported = resumeRun.customers_imported;
			customersUpdated = resumeRun.customers_updated;
			customersSkipped = resumeRun.customers_skipped;
			customersFailed = resumeRun.customers_failed;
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
			customersFetched = 0;
			customersImported = 0;
			customersUpdated = 0;
			customersSkipped = 0;
			customersFailed = 0;
			liveLogs = [];
		}

		try {
			if (!syncId) {
				const startPayload = await postSyncStep({ step: 'start' });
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
				const skipped = Number(pageResult.skippedCount ?? 0);
				const failed = Number(pageResult.failedCount ?? 0);
				hasMore = Boolean(pageResult.hasMore);

				pagesFetched += 1;
				customersFetched += fetched;
				customersImported += imported;
				customersUpdated += updated;
				customersSkipped += skipped;
				customersFailed += failed;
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
					message: `Stopped after ${pagesFetched} batch(es). ${customersImported.toLocaleString()} imported and ${customersUpdated.toLocaleString()} updated; no existing customers were deactivated.`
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

				const deactivatedCount = Number(finalized.deactivatedCount ?? 0);
				resultBanner = {
					type: 'success',
					title: 'Customer sync completed',
					message: `Fetched ${customersFetched.toLocaleString()} active customer(s) across ${pagesFetched} batch(es): ${customersImported.toLocaleString()} imported, ${customersUpdated.toLocaleString()} updated, ${customersSkipped.toLocaleString()} skipped, ${customersFailed.toLocaleString()} failed, and ${deactivatedCount.toLocaleString()} stale Maropost customer(s) deactivated.`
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
				title: 'Customer sync failed',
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
	<title>Fetch Customers — Customers — Sales Admin</title>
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
			<p class="text-xs font-semibold tracking-wider text-slate-500 uppercase">Customers</p>
			<h1 class="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
				Fetch Customers
			</h1>
			<p class="mt-1 text-sm text-slate-600">
				Batch-import and refresh active customer accounts from Neto / Maropost into the local database.
			</p>
		</div>

		<a
			href="/admin/customers"
			class="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
		>
			View All Customers
		</a>
	</div>

	<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Active Customers</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-emerald-700">
				{data.stats.activeCount.toLocaleString()}
			</p>
			<p class="mt-1 text-xs text-slate-500">
				{data.stats.inactiveCount.toLocaleString()} inactive · {data.stats.totalCount.toLocaleString()} total
			</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Maropost Linked</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-slate-900">
				{data.stats.maropostLinkedCount.toLocaleString()}
			</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Local Only</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-slate-700">
				{data.stats.localOnlyCount.toLocaleString()}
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
				before running a customer sync.
			</p>
		</div>
	{/if}

	{#if interruptedRun}
		<div
			class="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between"
			role="status"
		>
			<div>
				<p class="font-semibold">Previous sync was interrupted at batch {interruptedRun.pages_fetched}</p>
				<p class="mt-1 text-amber-800">
					{interruptedRun.customers_imported.toLocaleString()} imported and{' '}
					{interruptedRun.customers_updated.toLocaleString()} updated so far, and it is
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
		<div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
			<div class="space-y-2">
				<h2 class="text-base font-semibold text-slate-900">Maropost Active Customer Sync</h2>
				<p class="text-sm text-slate-600">
					Fetches active customers (<code class="rounded bg-slate-100 px-1 py-0.5 text-xs">Active: true</code>,{' '}
					<code class="rounded bg-slate-100 px-1 py-0.5 text-xs">Type: Customer</code>)
					in batches of <span class="font-medium tabular-nums">{data.pageSize}</span> records per page.
				</p>
				<div class="flex flex-wrap gap-1.5 pt-1">
					{#each ['ID', 'Username', 'EmailAddress', 'SecondaryEmailAddress', 'UserGroup', 'ABN', 'DefaultDiscounts', 'DefaultInvoiceTerms', 'BillingAddress', 'ShippingAddress'] as field (field)}
						<span class="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
							{field}
						</span>
					{/each}
				</div>
				<p class="text-xs text-slate-500">
					Preserves local-only fields (Account Manager, middle name, passwords) and local-only customer accounts. Records without an email address are skipped and recorded in the logs. Completed full runs soft-deactivate stale Maropost-linked customers.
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
						disabled={!data.isMaropostConfigured}
						onclick={() => runSync(null)}
						class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
					>
						Fetch Active Customers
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

				<div class="grid grid-cols-2 gap-3 text-xs text-indigo-900 sm:grid-cols-3 lg:grid-cols-6">
					<div>
						<span class="text-indigo-700">Batches:</span>
						<span class="ml-1 font-semibold tabular-nums">{pagesFetched}</span>
					</div>
					<div>
						<span class="text-indigo-700">Fetched:</span>
						<span class="ml-1 font-semibold tabular-nums">{customersFetched.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Imported:</span>
						<span class="ml-1 font-semibold tabular-nums">{customersImported.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Updated:</span>
						<span class="ml-1 font-semibold tabular-nums">{customersUpdated.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Skipped:</span>
						<span class="ml-1 font-semibold tabular-nums">{customersSkipped.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Failed:</span>
						<span class="ml-1 font-semibold tabular-nums">{customersFailed.toLocaleString()}</span>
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
								{#if entry.username}
									<span class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-emerald-300">
										@{entry.username}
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
						<th class="px-5 py-3">Status</th>
						<th class="px-5 py-3 text-right">Batches</th>
						<th class="px-5 py-3 text-right">Imported</th>
						<th class="px-5 py-3 text-right">Updated</th>
						<th class="px-5 py-3 text-right">Skipped / Failed</th>
						<th class="px-5 py-3 text-right">Deactivated</th>
						<th class="px-5 py-3 text-right">Logs</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if data.recentRuns.length === 0}
						<tr>
							<td colspan="8" class="px-5 py-8 text-center text-slate-500">
								No customer sync runs recorded yet.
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
									{run.customers_imported.toLocaleString()}
								</td>
								<td class="px-5 py-3.5 text-right font-medium tabular-nums text-slate-900">
									{run.customers_updated.toLocaleString()}
								</td>
								<td class="px-5 py-3.5 text-right tabular-nums">
									<span class={run.customers_skipped > 0 ? 'font-medium text-amber-700' : 'text-slate-600'}>
										{run.customers_skipped.toLocaleString()}
									</span>
									<span class="text-slate-400"> / </span>
									<span class={run.customers_failed > 0 ? 'font-medium text-red-600' : 'text-slate-600'}>
										{run.customers_failed.toLocaleString()}
									</span>
								</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">
									{run.customers_deactivated.toLocaleString()}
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
			aria-labelledby="customer-sync-logs-title"
			class="relative z-10 flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
		>
			<div class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
				<div>
					<h2 id="customer-sync-logs-title" class="text-base font-semibold text-slate-900">
						Customer Sync Logs
					</h2>
					<p class="mt-0.5 text-xs text-slate-500">
						Started {formatDateTime(drawerRun.started_at)} ·{' '}
						<span class="capitalize">{displayRunStatus(drawerRun)}</span> ·{' '}
						{drawerRun.customers_imported.toLocaleString()} imported,{' '}
						{drawerRun.customers_updated.toLocaleString()} updated,{' '}
						{drawerRun.customers_skipped.toLocaleString()} skipped,{' '}
						{drawerRun.customers_failed.toLocaleString()} failed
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
							onclick={() => changeDrawerLevel(tab.value as CustomerSyncLogLevel | 'all')}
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
									{#if entry.username}
										<span class="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-medium text-slate-800">
											@{entry.username}
										</span>
									{/if}
									{#if entry.maropost_customer_id}
										<span class="font-mono text-slate-400">
											MP #{entry.maropost_customer_id}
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
