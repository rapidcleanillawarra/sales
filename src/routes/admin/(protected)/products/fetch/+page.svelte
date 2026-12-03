<script lang="ts">
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let syncing = $state(false);
	let activeSyncId = $state<string | null>(null);
	let cancelRequested = $state(false);
	let clearingStale = $state(false);
	let currentPage = $state(0);
	let pagesFetched = $state(0);
	let productsFetched = $state(0);
	let productsUpserted = $state(0);
	let elapsedSeconds = $state(0);
	let statusNote = $state<string | null>(null);
	let resultBanner = $state<{
		type: 'success' | 'warning' | 'error';
		title: string;
		message: string;
	} | null>(null);

	const lastCompletedRun = $derived(
		data.recentRuns.find((run) => run.status === 'completed') ?? null
	);

	const interruptedRun = $derived(
		!syncing ? (data.recentRuns.find((run) => run.status === 'running') ?? null) : null
	);

	beforeNavigate(({ cancel }) => {
		if (syncing) {
			const leave = window.confirm(
				'Product sync is still running in this tab. Leaving now will pause it (you can resume later). Leave anyway?'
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

	function displayRunStatus(run: (typeof data.recentRuns)[number]): string {
		if (run.status === 'running' && (!syncing || activeSyncId !== run.id)) {
			return 'Interrupted';
		}
		return run.status;
	}

	function runStatusBadgeClass(run: (typeof data.recentRuns)[number]): string {
		const effectiveStatus =
			run.status === 'running' && (!syncing || activeSyncId !== run.id) ? 'interrupted' : run.status;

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

	async function postSyncStep(payload: Record<string, unknown>) {
		const signal =
			typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
				? AbortSignal.timeout(40_000)
				: undefined;

		let response: Response;
		try {
			response = await fetch('/admin/products/fetch/api/sync', {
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
				statusNote = `Page ${page + 1} timed out or failed — retrying (attempt ${attempt + 1}/${maxAttempts})...`;
				await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
			}
		}

		throw lastError instanceof Error ? lastError : new Error('Failed to fetch product page.');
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

	async function runSync(resumeRun: (typeof data.recentRuns)[number] | null = null) {
		if (syncing || !data.isMaropostConfigured) return;

		syncing = true;
		cancelRequested = false;
		statusNote = null;
		elapsedSeconds = 0;
		resultBanner = null;

		let syncId: string | null = null;
		let page = 0;

		if (resumeRun) {
			syncId = resumeRun.id;
			activeSyncId = syncId;
			page = resumeRun.pages_fetched;
			currentPage = page + 1;
			pagesFetched = resumeRun.pages_fetched;
			productsFetched = resumeRun.products_fetched;
			productsUpserted = resumeRun.products_upserted;
		} else {
			activeSyncId = null;
			currentPage = 0;
			pagesFetched = 0;
			productsFetched = 0;
			productsUpserted = 0;
		}

		try {
			if (!syncId) {
				const startPayload = await postSyncStep({ step: 'start' });
				syncId = String(startPayload.syncId);
				activeSyncId = syncId;
			}

			let hasMore = true;

			while (hasMore && !cancelRequested) {
				currentPage = page + 1;
				const pageResult = await postPageWithRetry(syncId, page);

				const fetched = Number(pageResult.fetchedCount ?? 0);
				const upserted = Number(pageResult.upsertedCount ?? 0);
				hasMore = Boolean(pageResult.hasMore);

				pagesFetched += 1;
				productsFetched += fetched;
				productsUpserted += upserted;
				page += 1;
			}

			if (cancelRequested) {
				await postSyncStep({
					step: 'finalize',
					syncId,
					status: 'cancelled'
				});

				resultBanner = {
					type: 'warning',
					title: 'Sync cancelled',
					message: `Stopped after ${pagesFetched} page(s). ${productsUpserted.toLocaleString()} active products were saved, and no existing products were deactivated.`
				};
			} else {
				const finalized = await postSyncStep({
					step: 'finalize',
					syncId,
					status: 'completed'
				});

				const deactivatedCount = Number(finalized.deactivatedCount ?? 0);
				resultBanner = {
					type: 'success',
					title: 'Product sync completed',
					message: `Fetched ${productsFetched.toLocaleString()} active products across ${pagesFetched} page(s), upserted ${productsUpserted.toLocaleString()} records, and soft-deactivated ${deactivatedCount.toLocaleString()} stale product(s).`
				};
			}
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Unexpected sync failure.';

			if (syncId) {
				try {
					await postSyncStep({
						step: 'finalize',
						syncId,
						status: 'failed',
						errorMessage: message
					});
				} catch {
					// Ignore secondary finalize failure
				}
			}

			resultBanner = {
				type: 'error',
				title: 'Product sync failed',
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
	<title>Fetch Products — Products — Sales Admin</title>
</svelte:head>

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<p class="text-xs font-semibold tracking-wider text-slate-500 uppercase">Products</p>
			<h1 class="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
				Fetch Products
			</h1>
			<p class="mt-1 text-sm text-slate-600">
				Sync active catalog items from Neto / Maropost into the local database for fast order product search.
			</p>
		</div>

		<a
			href="/admin/products"
			class="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
		>
			View All Products
		</a>
	</div>

	<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Active Products</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-emerald-700">
				{data.stats.activeCount.toLocaleString()}
			</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Inactive / Stale</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-slate-700">
				{data.stats.inactiveCount.toLocaleString()}
			</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
			<p class="text-xs font-medium text-slate-500 uppercase">Total Stored</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-slate-900">
				{data.stats.totalCount.toLocaleString()}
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
				before running a product sync.
			</p>
		</div>
	{/if}

	{#if interruptedRun}
		<div
			class="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between"
			role="status"
		>
			<div>
				<p class="font-semibold">Previous sync was interrupted at page {interruptedRun.pages_fetched}</p>
				<p class="mt-1 text-amber-800">
					{interruptedRun.products_upserted.toLocaleString()} products were saved, and it is
					<strong>not</strong> currently running in the background (for example if the page was refreshed or navigated away).
				</p>
			</div>

			<div class="flex shrink-0 flex-wrap items-center gap-2">
				<button
					type="button"
					disabled={!data.isMaropostConfigured || clearingStale}
					onclick={() => runSync(interruptedRun)}
					class="inline-flex min-h-10 items-center justify-center rounded-lg bg-amber-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-60"
				>
					Resume Sync (from Page {interruptedRun.pages_fetched + 1})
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
				<h2 class="text-base font-semibold text-slate-900">Maropost Active Product Sync</h2>
				<p class="text-sm text-slate-600">
					Fetches active items (<code class="rounded bg-slate-100 px-1 py-0.5 text-xs">IsActive: true</code>)
					in batches of <span class="font-medium tabular-nums">{data.pageSize}</span> items per page.
				</p>
				<div class="flex flex-wrap gap-1.5 pt-1">
					{#each ['SKU', 'Model', 'IsActive', 'DefaultPrice', 'DefaultPurchasePrice', 'TaxFreeItem', 'Images', 'InventoryID'] as field (field)}
						<span class="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
							{field}
						</span>
					{/each}
				</div>
				<p class="text-xs text-slate-500">
					Products not present in a completed full sync are soft-deactivated (<code class="rounded bg-slate-100 px-1 py-0.5">is_active = false</code>). Cancelling mid-run preserves fetched batches without deactivating existing items.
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
						Fetch Active Products
					</button>
				{/if}
			</div>
		</div>

		{#if syncing}
			<div class="mt-5 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4">
				<div class="flex flex-wrap items-center justify-between gap-2 text-sm">
					<span class="font-semibold text-indigo-950">
						{cancelRequested
							? 'Stopping after current page...'
							: `Fetching page ${currentPage} from Maropost...`}
					</span>
					<span class="font-mono text-xs text-indigo-800 tabular-nums">
						Elapsed: {elapsedSeconds}s
					</span>
				</div>

				<div class="h-2 w-full overflow-hidden rounded-full bg-indigo-100">
					<div class="h-full w-1/2 animate-pulse rounded-full bg-indigo-600"></div>
				</div>

				<div class="grid grid-cols-3 gap-3 text-xs text-indigo-900">
					<div>
						<span class="text-indigo-700">Pages Completed:</span>
						<span class="ml-1 font-semibold tabular-nums">{pagesFetched}</span>
					</div>
					<div>
						<span class="text-indigo-700">Items Fetched:</span>
						<span class="ml-1 font-semibold tabular-nums">{productsFetched.toLocaleString()}</span>
					</div>
					<div>
						<span class="text-indigo-700">Rows Upserted:</span>
						<span class="ml-1 font-semibold tabular-nums">{productsUpserted.toLocaleString()}</span>
					</div>
				</div>

				{#if statusNote}
					<p class="text-xs font-medium text-amber-800">{statusNote}</p>
				{:else}
					<p class="text-xs text-indigo-700">Keep this tab open until the sync finishes.</p>
				{/if}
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
						<th class="px-5 py-3 text-right">Pages</th>
						<th class="px-5 py-3 text-right">Synced</th>
						<th class="px-5 py-3 text-right">Deactivated</th>
						<th class="px-5 py-3">Notes</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if data.recentRuns.length === 0}
						<tr>
							<td colspan="6" class="px-5 py-8 text-center text-slate-500">
								No product sync runs recorded yet.
							</td>
						</tr>
					{:else}
						{#each data.recentRuns as run (run.id)}
							<tr class="hover:bg-slate-50/60">
								<td class="px-5 py-3.5 whitespace-nowrap text-slate-700">
									{formatDateTime(run.started_at)}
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
								<td class="px-5 py-3.5 text-right font-medium tabular-nums text-slate-900">
									{run.products_upserted.toLocaleString()}
								</td>
								<td class="px-5 py-3.5 text-right tabular-nums text-slate-700">
									{run.products_deactivated.toLocaleString()}
								</td>
								<td class="max-w-xs truncate px-5 py-3.5 text-xs text-slate-500" title={run.error_message ?? ''}>
									{#if run.error_message}
										{run.error_message}
									{:else if run.finished_at}
										Finished {formatDateTime(run.finished_at)}
									{:else if syncing && activeSyncId === run.id}
										In progress
									{:else}
										Stopped mid-run — click Resume above to continue
									{/if}
								</td>
							</tr>
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
	</div>
</div>
