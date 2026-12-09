<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { isSuperAdmin } from '#lib/auth/rbac.ts';
	import MaropostCustomerLookupModal from '#lib/components/customers/MaropostCustomerLookupModal.svelte';
	import {
		MAROPOST_SYNC_STATUS_LABELS,
		USER_GROUP_OPTIONS,
		formatCustomerDisplayName,
		type MaropostSyncStatus
	} from '#lib/customers/constants.ts';
	import type { PageProps } from './$types';

	type CustomerRow = PageProps['data']['customers'][number];

	let { data, form }: PageProps = $props();

	const superadmin = $derived(isSuperAdmin(data.role));

	let customerPendingDelete = $state<CustomerRow | null>(null);
	let deleting = $state(false);
	let retryingCustomerId = $state<number | null>(null);
	let lookupModalOpen = $state(false);
	let syncErrorsExpanded = $state(true);
	let importedNotice = $state<{
		customerId: number;
		mode: 'imported' | 'refreshed';
		username: string;
	} | null>(null);

	const totalPages = $derived(Math.max(1, Math.ceil(data.totalCount / data.pageSize)));
	const hasActiveFilters = $derived(
		Boolean(data.filters.q || data.filters.group || data.filters.manager || data.filters.sync)
	);

	function buildPageHref(targetPage: number): string {
		const params = new URLSearchParams();
		if (data.filters.q) params.set('q', data.filters.q);
		if (data.filters.group) params.set('group', data.filters.group);
		if (data.filters.manager) params.set('manager', data.filters.manager);
		if (data.filters.sync) params.set('sync', data.filters.sync);
		if (targetPage > 1) params.set('page', String(targetPage));
		const qs = params.toString();
		return qs ? `/admin/customers?${qs}` : '/admin/customers';
	}

	function managerDisplay(customer: CustomerRow): string {
		if (!customer.account_manager) return 'Unassigned';
		return (
			customer.account_manager.full_name?.trim() || customer.account_manager.email
		);
	}

	function syncBadgeClass(status: MaropostSyncStatus): string {
		switch (status) {
			case 'synced':
				return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
			case 'failed':
				return 'bg-red-50 text-red-700 ring-red-600/20';
			case 'pending':
				return 'bg-amber-50 text-amber-800 ring-amber-600/20';
			default:
				return 'bg-slate-100 text-slate-600 ring-slate-500/20';
		}
	}

	function formatDateTime(iso: string): string {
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

	async function handleMaropostImported(result: {
		customerId: number;
		mode: 'imported' | 'refreshed';
		username: string;
	}) {
		importedNotice = result;
		await invalidateAll();
	}
</script>

<svelte:head>
	<title>Customers — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && customerPendingDelete && !deleting) {
			customerPendingDelete = null;
		}
	}}
/>

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<div class="flex items-center gap-2.5">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Customers</h1>
				<span class="inline-flex items-center rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-700">
					{data.totalCount}
				</span>
			</div>
			<p class="mt-1 text-sm text-slate-600">
				Manage customer accounts, billing details, shipping addresses, and invoice terms.
			</p>
		</div>

		<div class="flex flex-wrap items-center gap-2">
			{#if superadmin}
				<a
					href="/admin/customers/fetch"
					class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-10"
				>
					<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
						<path stroke-linecap="round" stroke-linejoin="round" d="M3 3v5h5" />
						<path stroke-linecap="round" stroke-linejoin="round" d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
						<path stroke-linecap="round" stroke-linejoin="round" d="M16 16h5v5" />
					</svg>
					<span>Fetch Customers</span>
				</a>
				<button
					type="button"
					onclick={() => (lookupModalOpen = true)}
					class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-10"
				>
					<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
					</svg>
					<span>Fetch from Maropost</span>
				</button>
			{/if}

			<a
				href="/admin/customers/new"
				class="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 sm:min-h-10"
			>
				<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
					<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
				</svg>
				<span>Add Customer</span>
			</a>
		</div>
	</div>

	{#if data.loadError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{data.loadError}
		</div>
	{/if}

	{#if importedNotice}
		<div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900" role="status">
			<p>
				Customer <code class="rounded bg-emerald-100 px-1 py-0.5 text-xs">@{importedNotice.username}</code>{' '}
				{importedNotice.mode === 'imported' ? 'imported from' : 'refreshed from'} Maropost.
			</p>
			<div class="flex items-center gap-3">
				<a
					href={`/admin/customers/${importedNotice.customerId}`}
					class="font-semibold underline hover:text-emerald-700"
				>
					Open Customer
				</a>
				<button
					type="button"
					onclick={() => (importedNotice = null)}
					class="text-xs font-medium text-emerald-700 hover:text-emerald-900"
				>
					Dismiss
				</button>
			</div>
		</div>
	{/if}

	{#if form && 'error' in form && form.error}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{form.error}
		</div>
	{:else if form && 'retrySuccess' in form && form.retrySuccess}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Customer synced to Maropost successfully.
		</div>
	{:else if (form && 'deleted' in form && form.deleted) || data.deleted}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Customer deleted successfully.
		</div>
	{/if}

	{#if data.failedSyncCount > 0}
		<section
			aria-labelledby="customer-sync-errors-heading"
			class="overflow-hidden rounded-xl border border-red-200 bg-red-50/70 shadow-xs"
		>
			<div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
				<div class="flex items-start gap-3">
					<span
						class="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-700"
						aria-hidden="true"
					>
						<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
						</svg>
					</span>
					<div>
						<div class="flex flex-wrap items-center gap-2">
							<h2 id="customer-sync-errors-heading" class="text-sm font-semibold text-red-950">
								Maropost Sync Errors
							</h2>
							<span class="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-red-800 ring-1 ring-red-600/20 ring-inset">
								{data.failedSyncCount}
							</span>
						</div>
						<p class="mt-0.5 text-xs text-red-800">
							Saved locally in Supabase, but failed to sync to Maropost.
						</p>
					</div>
				</div>

				<div class="flex items-center gap-2">
					{#if data.filters.sync !== 'failed'}
						<a
							href="/admin/customers?sync=failed"
							class="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-800 transition-colors hover:bg-red-100/60"
						>
							Filter Failed
						</a>
					{:else}
						<a
							href="/admin/customers"
							class="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-800 transition-colors hover:bg-red-100/60"
						>
							Show All
						</a>
					{/if}
					<button
						type="button"
						aria-expanded={syncErrorsExpanded}
						onclick={() => (syncErrorsExpanded = !syncErrorsExpanded)}
						class="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-800 transition-colors hover:bg-red-100/60"
					>
						{syncErrorsExpanded ? 'Hide' : 'Show'}
					</button>
				</div>
			</div>

			{#if syncErrorsExpanded}
				{#if !data.isMaropostConfigured}
					<div class="border-t border-red-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 sm:px-5">
						Maropost API credentials are not configured. Configure them under Settings → Neto Maropost connection before retrying sync.
					</div>
				{/if}

				<div class="divide-y divide-red-100 border-t border-red-200 bg-white">
					{#each data.failedSyncCustomers as failedCustomer (failedCustomer.id)}
						{@const failedDisplayName = formatCustomerDisplayName(failedCustomer)}
						<div class="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:px-5">
							<div class="min-w-0 space-y-1">
								<div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
									<a
										href={`/admin/customers/${failedCustomer.id}`}
										class="text-sm font-semibold text-slate-900 hover:text-indigo-600"
									>
										{failedDisplayName}
									</a>
									<span class="text-slate-500">@{failedCustomer.username}</span>
									<span class="text-slate-400">·</span>
									<span class="break-all text-slate-600">{failedCustomer.email}</span>
									<span class="text-slate-400">·</span>
									<span class="text-slate-500">{formatDateTime(failedCustomer.updated_at)}</span>
								</div>
								<p class="text-xs break-words text-red-700">
									{failedCustomer.maropost_sync_error || 'Unknown Maropost sync error.'}
								</p>
							</div>

							<div class="flex shrink-0 items-center gap-2">
								<form
									method="POST"
									action="?/retrySync"
									use:enhance={() => {
										retryingCustomerId = failedCustomer.id;
										return async ({ update }) => {
											retryingCustomerId = null;
											await update();
										};
									}}
								>
									<input type="hidden" name="customerId" value={failedCustomer.id} />
									<button
										type="submit"
										disabled={retryingCustomerId === failedCustomer.id || !data.isMaropostConfigured}
										class="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
									>
										{retryingCustomerId === failedCustomer.id ? 'Retrying...' : 'Retry Sync'}
									</button>
								</form>
								<a
									href={`/admin/customers/${failedCustomer.id}`}
									class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
								>
									Edit
								</a>
							</div>
						</div>
					{/each}

					{#if data.failedSyncCount > data.failedSyncCustomers.length}
						<div class="flex flex-wrap items-center justify-between gap-2 bg-red-50/40 px-4 py-2.5 text-xs text-red-800 sm:px-5">
							<span>
								Showing the latest {data.failedSyncCustomers.length} of {data.failedSyncCount} failed syncs.
							</span>
							<a href="/admin/customers?sync=failed" class="font-semibold underline hover:text-red-950">
								View all failed customers
							</a>
						</div>
					{/if}
				</div>
			{/if}
		</section>
	{/if}

	<!-- Search & Filters -->
	<form
		method="GET"
		action="/admin/customers"
		class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
	>
		<div class="grid gap-3 md:grid-cols-12">
			<div class="md:col-span-4">
				<label for="customer-search" class="sr-only">Search customers</label>
				<input
					id="customer-search"
					name="q"
					type="search"
					value={data.filters.q}
					placeholder="Search name, company, username, email, phone, ABN..."
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				/>
			</div>

			<div class="md:col-span-2">
				<label for="filter-group" class="sr-only">Filter by User Group</label>
				<select
					id="filter-group"
					name="group"
					value={data.filters.group}
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				>
					<option value="">All User Groups</option>
					{#each USER_GROUP_OPTIONS as groupOption (groupOption)}
						<option value={groupOption}>{groupOption}</option>
					{/each}
				</select>
			</div>

			<div class="md:col-span-2">
				<label for="filter-manager" class="sr-only">Filter by Account Manager</label>
				<select
					id="filter-manager"
					name="manager"
					value={data.filters.manager}
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				>
					<option value="">All Managers</option>
					<option value="unassigned">Unassigned</option>
					{#each data.accountManagers as manager (manager.id)}
						<option value={manager.id}>
							{manager.full_name?.trim() || manager.email}
						</option>
					{/each}
				</select>
			</div>

			<div class="md:col-span-2">
				<label for="filter-sync" class="sr-only">Filter by Maropost Sync</label>
				<select
					id="filter-sync"
					name="sync"
					value={data.filters.sync}
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				>
					<option value="">All Sync Statuses</option>
					<option value="synced">Synced</option>
					<option value="failed">Sync Failed</option>
					<option value="local_only">Local Only</option>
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
					<a
						href="/admin/customers"
						class="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
					>
						Clear
					</a>
				{/if}
			</div>
		</div>
	</form>

	<!-- Mobile Cards -->
	<div class="space-y-3 md:hidden">
		{#if data.customers.length === 0}
			<div class="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 shadow-xs">
				{hasActiveFilters ? 'No customers match your filters.' : 'No customers yet. Add your first customer to get started.'}
			</div>
		{:else}
			{#each data.customers as customer (customer.id)}
				{@const displayName = formatCustomerDisplayName(customer)}
				<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0">
							<a
								href={`/admin/customers/${customer.id}`}
								class="block truncate text-base font-semibold text-slate-900 hover:text-indigo-600"
							>
								{displayName}
							</a>
							<p class="mt-0.5 text-xs text-slate-500">@{customer.username}</p>
						</div>
						<span class="inline-flex shrink-0 items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
							{customer.user_group}
						</span>
					</div>

					<div class="mt-3 space-y-1 text-xs text-slate-600">
						<p class="break-all">{customer.email}</p>
						{#if customer.phone}
							<p>{customer.phone}</p>
						{/if}
						<p>Manager: {managerDisplay(customer)}</p>
						<p>
							Terms: {customer.default_invoice_terms}
							{#if customer.default_discount_percentage > 0}
								· {customer.default_discount_percentage.toFixed(2)}% discount
							{/if}
						</p>
						<div class="flex flex-wrap items-center gap-2 pt-1">
							<span
								title={customer.maropost_sync_error ?? ''}
								class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset {syncBadgeClass(customer.maropost_sync_status)}"
							>
								Maropost: {MAROPOST_SYNC_STATUS_LABELS[customer.maropost_sync_status]}
							</span>
							{#if customer.maropost_sync_status === 'failed'}
								<form
									method="POST"
									action="?/retrySync"
									use:enhance={() => {
										retryingCustomerId = customer.id;
										return async ({ update }) => {
											retryingCustomerId = null;
											await update();
										};
									}}
								>
									<input type="hidden" name="customerId" value={customer.id} />
									<button
										type="submit"
										disabled={retryingCustomerId === customer.id || !data.isMaropostConfigured}
										class="rounded-md border border-red-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
									>
										{retryingCustomerId === customer.id ? 'Retrying...' : 'Retry Sync'}
									</button>
								</form>
							{/if}
						</div>
						{#if customer.maropost_sync_status === 'failed' && customer.maropost_sync_error}
							<p class="pt-0.5 text-[11px] break-words text-red-700">
								{customer.maropost_sync_error}
							</p>
						{/if}
					</div>

					<div class="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3">
						<a
							href={`/admin/customers/${customer.id}`}
							class="inline-flex min-h-10 flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
						>
							Edit
						</a>
						<button
							type="button"
							onclick={() => (customerPendingDelete = customer)}
							class="inline-flex min-h-10 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100"
						>
							Delete
						</button>
					</div>
				</div>
			{/each}
		{/if}
	</div>

	<!-- Desktop Table -->
	<div class="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:block">
		<div class="overflow-x-auto">
			<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
				<thead class="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
					<tr>
						<th class="px-6 py-3.5">Customer</th>
						<th class="px-6 py-3.5">Contact</th>
						<th class="px-6 py-3.5">User Group</th>
						<th class="px-6 py-3.5">Account Manager</th>
						<th class="px-6 py-3.5">Terms &amp; Discount</th>
						<th class="px-6 py-3.5">Maropost</th>
						<th class="px-6 py-3.5 text-right">Actions</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if data.customers.length === 0}
						<tr>
							<td colspan="7" class="px-6 py-10 text-center text-slate-500">
								{hasActiveFilters
									? 'No customers match your filters.'
									: 'No customers yet. Add your first customer to get started.'}
							</td>
						</tr>
					{:else}
						{#each data.customers as customer (customer.id)}
							{@const displayName = formatCustomerDisplayName(customer)}
							{@const contactPerson = [customer.first_name, customer.last_name].filter(Boolean).join(' ').trim()}
							<tr class="hover:bg-slate-50/60">
								<td class="px-6 py-4">
									<a
										href={`/admin/customers/${customer.id}`}
										class="font-semibold text-slate-900 hover:text-indigo-600"
									>
										{displayName}
									</a>
									<div class="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
										<span>@{customer.username}</span>
										{#if customer.company && contactPerson}
											<span>· {contactPerson}</span>
										{/if}
									</div>
								</td>
								<td class="px-6 py-4">
									<div class="text-slate-900 break-all">{customer.email}</div>
									{#if customer.phone}
										<div class="mt-0.5 text-xs text-slate-500">{customer.phone}</div>
									{/if}
								</td>
								<td class="px-6 py-4 whitespace-nowrap">
									<span class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-500/15 ring-inset">
										{customer.user_group}
									</span>
								</td>
								<td class="px-6 py-4 text-slate-700">
									{managerDisplay(customer)}
								</td>
								<td class="px-6 py-4 whitespace-nowrap">
									<div class="text-slate-900">{customer.default_invoice_terms}</div>
									{#if customer.default_discount_percentage > 0}
										<div class="mt-0.5 text-xs text-slate-500">
											{customer.default_discount_percentage.toFixed(2)}% discount
										</div>
									{/if}
								</td>
								<td class="px-6 py-4 whitespace-nowrap">
									<div class="flex items-center gap-2">
										<span
											title={customer.maropost_sync_error ?? ''}
											class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {syncBadgeClass(customer.maropost_sync_status)}"
										>
											{MAROPOST_SYNC_STATUS_LABELS[customer.maropost_sync_status]}
										</span>
										{#if customer.maropost_sync_status === 'failed'}
											<form
												method="POST"
												action="?/retrySync"
												use:enhance={() => {
													retryingCustomerId = customer.id;
													return async ({ update }) => {
														retryingCustomerId = null;
														await update();
													};
												}}
											>
												<input type="hidden" name="customerId" value={customer.id} />
												<button
													type="submit"
													disabled={retryingCustomerId === customer.id || !data.isMaropostConfigured}
													class="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
												>
													{retryingCustomerId === customer.id ? 'Retrying...' : 'Retry'}
												</button>
											</form>
										{/if}
									</div>
									{#if customer.maropost_sync_status === 'failed' && customer.maropost_sync_error}
										<p
											title={customer.maropost_sync_error}
											class="mt-1 max-w-xs truncate text-xs font-normal text-red-700"
										>
											{customer.maropost_sync_error}
										</p>
									{/if}
								</td>
								<td class="px-6 py-4 text-right whitespace-nowrap">
									<div class="inline-flex items-center gap-2">
										<a
											href={`/admin/customers/${customer.id}`}
											class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
										>
											Edit
										</a>
										<button
											type="button"
											onclick={() => (customerPendingDelete = customer)}
											class="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-100"
										>
											Delete
										</button>
									</div>
								</td>
							</tr>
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

{#if customerPendingDelete}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close delete confirmation"
			onclick={() => {
				if (!deleting) customerPendingDelete = null;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="delete-customer-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="delete-customer-title" class="text-lg font-semibold text-slate-900">
				Delete Customer
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Are you sure you want to delete{' '}
				<span class="font-semibold text-slate-900">
					{formatCustomerDisplayName(customerPendingDelete)}
				</span>{' '}
				(<code class="rounded bg-slate-100 px-1 py-0.5 text-xs">@{customerPendingDelete.username}</code>)?
				This will permanently remove the customer and all of their shipping addresses.
			</p>

			<form
				method="POST"
				action="?/delete"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					deleting = true;
					return async ({ update }) => {
						deleting = false;
						customerPendingDelete = null;
						await update();
					};
				}}
			>
				<input type="hidden" name="customerId" value={customerPendingDelete.id} />
				<button
					type="button"
					disabled={deleting}
					onclick={() => (customerPendingDelete = null)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={deleting}
					class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
				>
					{deleting ? 'Deleting...' : 'Delete Customer'}
				</button>
			</form>
		</div>
	</div>
{/if}

{#if superadmin}
	<MaropostCustomerLookupModal
		open={lookupModalOpen}
		isMaropostConfigured={data.isMaropostConfigured}
		onClose={() => (lookupModalOpen = false)}
		onImported={handleMaropostImported}
	/>
{/if}
