<script lang="ts">
	import type {
		MaropostLookupCustomerItem,
		MaropostLookupMode
	} from '#lib/server/customer-maropost.ts';

	interface Props {
		open: boolean;
		isMaropostConfigured: boolean;
		onClose: () => void;
		onImported: (result: {
			customerId: number;
			mode: 'imported' | 'refreshed';
			username: string;
		}) => void;
	}

	let { open, isMaropostConfigured, onClose, onImported }: Props = $props();

	let searchMode = $state<MaropostLookupMode>('username');
	let searchQuery = $state('');
	let searching = $state(false);
	let importingUsername = $state<string | null>(null);
	let hasSearched = $state(false);
	let errorMessage = $state<string | null>(null);
	let results = $state<MaropostLookupCustomerItem[]>([]);

	const isBusy = $derived(searching || importingUsername !== null);

	$effect(() => {
		if (!open) {
			errorMessage = null;
			return;
		}
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			document.body.style.overflow = previousOverflow;
		};
	});

	function displayCustomerName(item: MaropostLookupCustomerItem): string {
		const fullName = [item.firstName, item.lastName].filter(Boolean).join(' ').trim();
		return item.company || fullName || item.username;
	}

	function formatLocation(item: MaropostLookupCustomerItem): string {
		return [item.billingCity, item.billingState, item.billingCountry]
			.filter(Boolean)
			.join(', ');
	}

	async function handleSearch(event: SubmitEvent) {
		event.preventDefault();
		if (isBusy || !isMaropostConfigured) return;

		const trimmed = searchQuery.trim();
		if (!trimmed) {
			errorMessage = 'Please enter a value to search.';
			return;
		}

		searching = true;
		errorMessage = null;
		hasSearched = false;

		try {
			const response = await fetch('/admin/customers/api/maropost', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'lookup',
					mode: searchMode,
					query: trimmed
				})
			});

			const payload = (await response.json()) as {
				customers?: MaropostLookupCustomerItem[];
				error?: string;
			};

			if (!response.ok) {
				errorMessage = payload.error || `Search failed (HTTP ${response.status}).`;
				results = [];
			} else {
				results = payload.customers ?? [];
				hasSearched = true;
			}
		} catch (err) {
			errorMessage =
				err instanceof Error ? err.message : 'Network error while searching Maropost.';
			results = [];
		} finally {
			searching = false;
		}
	}

	async function handleImport(username: string) {
		if (isBusy || !isMaropostConfigured) return;

		importingUsername = username;
		errorMessage = null;

		try {
			const response = await fetch('/admin/customers/api/maropost', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'import',
					username
				})
			});

			const payload = (await response.json()) as {
				ok?: boolean;
				customerId?: number;
				mode?: 'imported' | 'refreshed';
				username?: string;
				error?: string;
			};

			if (!response.ok || !payload.ok || !payload.customerId || !payload.mode) {
				errorMessage = payload.error || `Import failed (HTTP ${response.status}).`;
				return;
			}

			results = results.map((item) =>
				item.username.toLowerCase() === username.toLowerCase()
					? {
							...item,
							localCustomerId: payload.customerId ?? item.localCustomerId,
							localSyncStatus: 'synced'
						}
					: item
			);

			onImported({
				customerId: payload.customerId,
				mode: payload.mode,
				username: payload.username || username
			});
		} catch (err) {
			errorMessage =
				err instanceof Error ? err.message : 'Network error while importing customer.';
		} finally {
			importingUsername = null;
		}
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (open && e.key === 'Escape' && !isBusy) {
			onClose();
		}
	}}
/>

{#if open}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close Maropost customer lookup"
			onclick={() => {
				if (!isBusy) onClose();
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="maropost-lookup-title"
			class="relative z-10 flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
		>
			<div class="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 sm:px-6">
				<div>
					<h2 id="maropost-lookup-title" class="text-lg font-semibold text-slate-900">
						Fetch Customer from Maropost
					</h2>
					<p class="mt-0.5 text-xs text-slate-500">
						Search Maropost using GetCustomer to import an individual customer or refresh a local record.
					</p>
				</div>
				<button
					type="button"
					disabled={isBusy}
					onclick={onClose}
					aria-label="Close modal"
					class="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
					</svg>
				</button>
			</div>

			<div class="flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
				{#if !isMaropostConfigured}
					<div class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
						<p class="font-semibold">Maropost API credentials are not configured</p>
						<p class="mt-1 text-xs text-amber-800">
							Configure <code class="rounded bg-amber-100 px-1 py-0.5">MAROPOST_API_URL</code> and{' '}
							<code class="rounded bg-amber-100 px-1 py-0.5">MAROPOST_API_KEY</code> in{' '}
							<a href="/admin/settings/neto-maropost" class="font-semibold underline">
								Settings &rarr; Neto Maropost connection
							</a>{' '}
							before searching Maropost.
						</p>
					</div>
				{/if}

				<form onsubmit={handleSearch} class="flex flex-col gap-2.5 sm:flex-row">
					<div class="sm:w-36">
						<label for="mp-search-mode" class="sr-only">Search field</label>
						<select
							id="mp-search-mode"
							bind:value={searchMode}
							disabled={isBusy || !isMaropostConfigured}
							class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none disabled:bg-slate-50"
						>
							<option value="username">Username</option>
							<option value="email">Email</option>
							<option value="company">Company</option>
						</select>
					</div>

					<div class="flex-1">
						<label for="mp-search-query" class="sr-only">Search value</label>
						<input
							id="mp-search-query"
							type="search"
							bind:value={searchQuery}
							disabled={isBusy || !isMaropostConfigured}
							placeholder={searchMode === 'username'
								? 'Enter exact Maropost username...'
								: searchMode === 'email'
									? 'Enter customer email address...'
									: 'Enter company name...'}
							class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none disabled:bg-slate-50"
						/>
					</div>

					<button
						type="submit"
						disabled={isBusy || !isMaropostConfigured}
						class="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
					>
						{searching ? 'Searching...' : 'Search'}
					</button>
				</form>

				{#if errorMessage}
					<div class="rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700" role="alert">
						{errorMessage}
					</div>
				{/if}

				{#if searching}
					<div class="rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
						Querying Maropost GetCustomer...
					</div>
				{:else if hasSearched && results.length === 0}
					<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
						No matching customers found in Maropost.
					</div>
				{:else if results.length > 0}
					<div class="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
						{#each results as item (item.username)}
							{@const location = formatLocation(item)}
							{@const isImportingThis = importingUsername === item.username}
							<div class="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
								<div class="min-w-0 space-y-1">
									<div class="flex flex-wrap items-center gap-2">
										<p class="truncate text-sm font-semibold text-slate-900">
											{displayCustomerName(item)}
										</p>
										<span class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700">
											@{item.username}
										</span>
										<span
											class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset {item.active
												? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
												: 'bg-slate-100 text-slate-600 ring-slate-500/20'}"
										>
											{item.active ? 'Active' : 'Inactive'}
										</span>
										{#if item.localCustomerId !== null}
											<span class="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-600/20 ring-inset">
												In Local DB
											</span>
										{/if}
									</div>

									<div class="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
										{#if item.email}
											<span class="break-all">{item.email}</span>
										{:else}
											<span class="text-amber-700">No email on Maropost record</span>
										{/if}
										{#if item.userGroup}
											<span>· {item.userGroup}</span>
										{/if}
										{#if location}
											<span>· {location}</span>
										{/if}
									</div>
								</div>

								<div class="flex shrink-0 items-center gap-2">
									{#if item.localCustomerId !== null}
										<button
											type="button"
											disabled={isBusy || !item.email}
											onclick={() => handleImport(item.username)}
											class="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
										>
											{isImportingThis ? 'Refreshing...' : 'Refresh Local'}
										</button>
										<a
											href={`/admin/customers/${item.localCustomerId}`}
											class="inline-flex min-h-9 items-center justify-center rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
										>
											Open
										</a>
									{:else}
										<button
											type="button"
											disabled={isBusy || !item.email}
											onclick={() => handleImport(item.username)}
											class="inline-flex min-h-9 items-center justify-center rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
										>
											{isImportingThis ? 'Importing...' : 'Import'}
										</button>
									{/if}
								</div>
							</div>
						{/each}
					</div>
				{:else}
					<div class="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-7 text-center text-xs text-slate-500">
						Search by exact username, email address, or company name to inspect and import individual customers.
					</div>
				{/if}
			</div>

			<div class="flex items-center justify-end border-t border-slate-200 bg-slate-50 px-5 py-3 sm:px-6">
				<button
					type="button"
					disabled={isBusy}
					onclick={onClose}
					class="min-h-9 rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Close
				</button>
			</div>
		</div>
	</div>
{/if}
