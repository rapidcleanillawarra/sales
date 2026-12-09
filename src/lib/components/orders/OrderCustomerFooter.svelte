<script lang="ts">
	import { tick } from 'svelte';
	import { formatCustomerDisplayName } from '#lib/customers/constants.ts';
	import type { CustomerSearchOption, OrderStatus } from '#lib/orders/constants.ts';

	interface Props {
		selectedCustomer: CustomerSearchOption | null;
		creatingNewCustomer: boolean;
		newCustomerUsername: string;
		newCustomerUsernameTaken?: boolean;
		newCustomerUsernameChecking?: boolean;
		billingFirstName: string;
		billingLastName: string;
		billingCompany: string;
		billingEmail: string;
		shippingSuburbCity: string;
		shippingState: string;
		readOnly?: boolean;
		customerAddressErrorCount?: number;
		showStatusControl?: boolean;
		orderStatus?: OrderStatus;
		orderStatusOptions?: readonly OrderStatus[];
		statusError?: string | null;
		emailCount?: number | null;
		historyCount?: number | null;
		onOpenEmails?: (() => void) | null;
		onOpenHistory?: (() => void) | null;
		onSelectCustomer: (customer: CustomerSearchOption) => void;
		onClearCustomer: () => void;
		onStartCreateNew: () => void;
		onCancelCreateNew: () => void;
		onOpenDrawer: () => void;
	}

	let {
		selectedCustomer,
		creatingNewCustomer,
		newCustomerUsername,
		newCustomerUsernameTaken = false,
		newCustomerUsernameChecking = false,
		billingFirstName,
		billingLastName,
		billingCompany,
		billingEmail,
		shippingSuburbCity,
		shippingState,
		readOnly = false,
		customerAddressErrorCount = 0,
		showStatusControl = false,
		orderStatus = $bindable<OrderStatus>('For Review'),
		orderStatusOptions = [],
		statusError = null,
		emailCount = null,
		historyCount = null,
		onOpenEmails = null,
		onOpenHistory = null,
		onSelectCustomer,
		onClearCustomer,
		onStartCreateNew,
		onCancelCreateNew,
		onOpenDrawer
	}: Props = $props();

	let searchQuery = $state('');
	let results = $state<CustomerSearchOption[]>([]);
	let loading = $state(false);
	let dropdownOpen = $state(false);
	let searchError = $state<string | null>(null);
	let activeIndex = $state(-1);
	let switchingCustomer = $state(false);
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;
	let containerEl: HTMLDivElement | undefined = $state();
	let searchInputEl: HTMLInputElement | undefined = $state();
	let requestSeq = 0;

	$effect(() => {
		if (!selectedCustomer || creatingNewCustomer) {
			switchingCustomer = false;
		}
	});

	$effect(() => {
		if (readOnly) {
			dropdownOpen = false;
			switchingCustomer = false;
		}
	});

	$effect(() => {
		return () => {
			if (debounceTimer) clearTimeout(debounceTimer);
		};
	});

	const contactFullName = $derived(
		[billingFirstName.trim(), billingLastName.trim()].filter(Boolean).join(' ')
	);
	const newCustomerPreviewName = $derived(
		billingCompany.trim() || contactFullName || 'Enter customer details...'
	);
	const shippingLocationLabel = $derived(
		[shippingSuburbCity.trim(), shippingState.trim()].filter(Boolean).join(', ')
	);
	const secondaryInfoText = $derived(
		[billingEmail.trim(), shippingLocationLabel].filter(Boolean).join(' · ')
	);
	const readOnlyDisplayName = $derived(
		selectedCustomer
			? formatCustomerDisplayName(selectedCustomer)
			: billingCompany.trim() || contactFullName || 'No customer linked'
	);

	async function fetchCustomers(query: string) {
		const seq = ++requestSeq;
		loading = true;
		searchError = null;
		try {
			const res = await fetch(`/admin/orders/api/customers?q=${encodeURIComponent(query)}`);
			if (!res.ok) {
				throw new Error('Failed to search customers.');
			}
			const payload = (await res.json()) as { customers?: CustomerSearchOption[] };
			if (seq !== requestSeq) return;
			results = payload.customers ?? [];
			dropdownOpen = true;
			activeIndex = results.length > 0 ? 0 : -1;
		} catch (err) {
			if (seq !== requestSeq) return;
			searchError = err instanceof Error ? err.message : 'Unable to load customers.';
			results = [];
		} finally {
			if (seq === requestSeq) {
				loading = false;
			}
		}
	}

	function handleInput(e: Event) {
		const value = (e.currentTarget as HTMLInputElement).value;
		searchQuery = value;
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			void fetchCustomers(value.trim());
		}, 220);
	}

	function handleFocus() {
		if (!dropdownOpen && results.length === 0) {
			void fetchCustomers(searchQuery.trim());
		} else {
			dropdownOpen = true;
		}
	}

	function selectCustomer(customer: CustomerSearchOption) {
		dropdownOpen = false;
		searchQuery = '';
		activeIndex = -1;
		switchingCustomer = false;
		onSelectCustomer(customer);
	}

	async function startSwitchingCustomer() {
		switchingCustomer = true;
		searchQuery = '';
		await tick();
		searchInputEl?.focus();
		if (results.length === 0) {
			void fetchCustomers('');
		} else {
			dropdownOpen = true;
		}
	}

	function cancelSwitchingCustomer() {
		dropdownOpen = false;
		searchQuery = '';
		activeIndex = -1;
		switchingCustomer = false;
	}

	function handleKeydown(e: KeyboardEvent) {
		if (!dropdownOpen) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				void fetchCustomers(searchQuery.trim());
			} else if (e.key === 'Escape' && switchingCustomer) {
				e.preventDefault();
				cancelSwitchingCustomer();
			}
			return;
		}

		if (e.key === 'Escape') {
			e.preventDefault();
			dropdownOpen = false;
			activeIndex = -1;
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (results.length > 0) {
				activeIndex = (activeIndex + 1) % results.length;
			}
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (results.length > 0) {
				activeIndex = (activeIndex - 1 + results.length) % results.length;
			}
		} else if (e.key === 'Enter' && activeIndex >= 0 && results[activeIndex]) {
			e.preventDefault();
			selectCustomer(results[activeIndex]);
		}
	}

	function handleDocumentClick(e: MouseEvent) {
		if (containerEl && !containerEl.contains(e.target as Node)) {
			dropdownOpen = false;
		}
	}
</script>

<svelte:document onclick={handleDocumentClick} />

<div
	id="customer-information-footer"
	class="sticky bottom-0 z-30 -mx-4 mt-6 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-6px_18px_-6px_rgba(15,23,42,0.1)] backdrop-blur-xs sm:-mx-6 sm:px-6"
>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div class="flex min-w-0 flex-1 flex-wrap items-center gap-3">
			{#if creatingNewCustomer}
				<div class="flex min-w-0 items-center gap-3">
					<span
						class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700"
						aria-hidden="true"
					>
						<svg class="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M19 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zM4 19.235v-.11a6.375 6.375 0 0112.75 0v.109A12.318 12.318 0 0110.374 21c-2.331 0-4.512-.645-6.374-1.766z"
							/>
						</svg>
					</span>

					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-center gap-1.5">
							<span class="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-600/20 ring-inset">
								New Customer
							</span>
							<span class="truncate text-sm font-semibold text-slate-900">
								{newCustomerPreviewName}
							</span>
							{#if newCustomerUsername.trim()}
								<span class="font-mono text-xs text-slate-500">
									@{newCustomerUsername.trim()}
								</span>
							{/if}
							{#if newCustomerUsernameChecking}
								<span class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
									Checking username...
								</span>
							{:else if newCustomerUsernameTaken}
								<span class="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
									Username taken
								</span>
							{/if}
							{#if !readOnly}
								<button
									type="button"
									onclick={onCancelCreateNew}
									class="ml-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50"
								>
									Cancel
								</button>
							{/if}
						</div>
						<p class="mt-0.5 truncate text-xs text-slate-500">
							{#if secondaryInfoText}
								{secondaryInfoText}
							{:else}
								Account &amp; address details will be saved when you save this order
							{/if}
						</p>
					</div>
				</div>
			{:else if selectedCustomer && !switchingCustomer}
				{@const displayName = formatCustomerDisplayName(selectedCustomer)}
				<div class="flex min-w-0 items-center gap-3">
					<span
						class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-green-200 bg-green-50 text-green-700"
						aria-hidden="true"
					>
						<svg class="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z"
							/>
						</svg>
					</span>

					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-center gap-1.5">
							<a
								href={`/admin/customers/${selectedCustomer.id}`}
								target="_blank"
								rel="noopener noreferrer"
								class="truncate text-sm font-semibold text-green-800 underline decoration-green-300 underline-offset-2 hover:text-green-950"
							>
								{displayName}
							</a>
							<span class="font-mono text-xs text-slate-500">(@{selectedCustomer.username})</span>
							<span class="inline-flex items-center rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-800 ring-1 ring-green-200 ring-inset">
								{selectedCustomer.user_group}
							</span>
							{#if selectedCustomer.default_discount_percentage > 0}
								<span class="hidden items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 md:inline-flex">
									{selectedCustomer.default_discount_percentage.toFixed(2)}% default disc.
								</span>
							{/if}
							{#if !readOnly}
								<button
									type="button"
									onclick={() => void startSwitchingCustomer()}
									class="ml-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50"
								>
									Change
								</button>
								<button
									type="button"
									onclick={onClearCustomer}
									class="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-red-50 hover:border-red-200 hover:text-red-700"
								>
									Unlink
								</button>
							{/if}
						</div>
						{#if secondaryInfoText}
							<p class="mt-0.5 truncate text-xs text-slate-500">{secondaryInfoText}</p>
						{/if}
					</div>
				</div>
			{:else if readOnly}
				<div class="flex min-w-0 items-center gap-3">
					<span
						class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600"
						aria-hidden="true"
					>
						<svg class="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z"
							/>
						</svg>
					</span>
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-semibold text-slate-900">{readOnlyDisplayName}</p>
						{#if secondaryInfoText}
							<p class="mt-0.5 truncate text-xs text-slate-500">{secondaryInfoText}</p>
						{/if}
					</div>
				</div>
			{:else}
				<div class="flex min-w-[220px] flex-1 max-w-md items-center gap-2">
					<div bind:this={containerEl} class="relative min-w-0 flex-1">
						<label for="order-customer-search" class="sr-only">Search existing customer</label>
						<div class="relative">
							<span
								class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400"
								aria-hidden="true"
							>
								<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
									<path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z" />
								</svg>
							</span>
							<input
								bind:this={searchInputEl}
								id="order-customer-search"
								type="search"
								value={searchQuery}
								oninput={handleInput}
								onfocus={handleFocus}
								onkeydown={handleKeydown}
								autocomplete="off"
								role="combobox"
								aria-expanded={dropdownOpen}
								aria-controls="order-customer-listbox"
								aria-autocomplete="list"
								placeholder="Search existing customer (name, email, or username)..."
								class="block min-h-10 w-full rounded-xl border border-green-700/35 bg-white py-2 pr-9 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
							/>
							{#if loading}
								<span
									class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-green-700"
									aria-hidden="true"
								>
									<svg class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
										<circle
											class="opacity-25"
											cx="12"
											cy="12"
											r="10"
											stroke="currentColor"
											stroke-width="3"
										></circle>
										<path
											class="opacity-75"
											fill="currentColor"
											d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
										></path>
									</svg>
								</span>
							{/if}
						</div>

						{#if dropdownOpen}
							<div
								id="order-customer-listbox"
								role="listbox"
								class="absolute right-0 bottom-full left-0 z-40 mb-1.5 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
							>
								{#if searchError}
									<p class="px-3 py-2 text-xs text-red-600">{searchError}</p>
								{:else if results.length === 0 && !loading}
									<p class="px-3 py-2.5 text-xs text-slate-500">
										No matching customers found.
									</p>
								{:else}
									{#each results as customer, idx (customer.id)}
										{@const displayName = formatCustomerDisplayName(customer)}
										{@const contactName = [customer.first_name, customer.last_name]
											.filter(Boolean)
											.join(' ')
											.trim()}
										<button
											type="button"
											role="option"
											aria-selected={activeIndex === idx}
											onclick={() => selectCustomer(customer)}
											class="flex w-full items-start justify-between gap-3 px-3.5 py-2.5 text-left text-sm transition-colors {activeIndex ===
											idx
												? 'bg-green-50 text-slate-900'
												: 'text-slate-700 hover:bg-slate-50'}"
										>
											<div class="min-w-0">
												<p class="truncate font-semibold text-slate-900">{displayName}</p>
												<p class="truncate text-xs text-slate-500">
													@{customer.username} · {customer.email}
													{#if customer.company && contactName}
														· {contactName}
													{/if}
												</p>
											</div>
											<span class="shrink-0 rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-800 ring-1 ring-green-200">
												{customer.user_group}
											</span>
										</button>
									{/each}
								{/if}
							</div>
						{/if}
					</div>

					{#if switchingCustomer}
						<button
							type="button"
							onclick={cancelSwitchingCustomer}
							class="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
						>
							Cancel
						</button>
					{:else if secondaryInfoText}
						<span class="hidden max-w-xs truncate text-xs text-slate-500 xl:inline">
							{secondaryInfoText}
						</span>
					{/if}
				</div>
			{/if}

			<div class="flex shrink-0 flex-wrap items-center gap-2">
				{#if readOnly}
					<button
						type="button"
						onclick={onOpenDrawer}
						class="inline-flex min-h-9.5 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50"
					>
						<span>View Customer &amp; Address</span>
						<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
							<path
								fill-rule="evenodd"
								d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
								clip-rule="evenodd"
							/>
						</svg>
					</button>
				{:else}
					{#if !creatingNewCustomer && !selectedCustomer}
						<button
							type="button"
							onclick={onStartCreateNew}
							class="inline-flex min-h-9.5 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-green-600 to-green-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-all hover:from-green-700 hover:to-green-800"
						>
							<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
								<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
							</svg>
							<span>New Customer</span>
						</button>
					{/if}

					<button
						type="button"
						onclick={onOpenDrawer}
						class="inline-flex min-h-9.5 items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors {customerAddressErrorCount > 0
							? 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100'
							: 'border-slate-300 bg-slate-900 text-white hover:bg-slate-800'}"
					>
						<span>{creatingNewCustomer ? 'Edit Customer & Address' : 'Address Details'}</span>
						{#if customerAddressErrorCount > 0}
							<span class="inline-flex items-center rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
								{customerAddressErrorCount} {customerAddressErrorCount === 1 ? 'issue' : 'issues'}
							</span>
						{:else}
							<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
								<path
									fill-rule="evenodd"
									d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
									clip-rule="evenodd"
								/>
							</svg>
						{/if}
					</button>
				{/if}
			</div>
		</div>

		{#if showStatusControl || onOpenEmails || onOpenHistory}
			<div class="flex shrink-0 flex-wrap items-center gap-2">
				{#if showStatusControl}
					<div class="flex items-center gap-1.5">
						<label for="order-status-select" class="sr-only">Order Status</label>
						<select
							id="order-status-select"
							name="status"
							bind:value={orderStatus}
							disabled={readOnly}
							aria-label="Order Status"
							title={statusError ?? 'Order Status'}
							class="min-h-9.5 rounded-xl border bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 {statusError
								? 'border-red-400'
								: 'border-slate-300'}"
						>
							{#each orderStatusOptions as statusOption (statusOption)}
								<option value={statusOption}>{statusOption}</option>
							{/each}
						</select>
					</div>
				{/if}

				{#if showStatusControl && (onOpenEmails || onOpenHistory)}
					<span class="hidden h-5 w-px bg-slate-200 sm:block" aria-hidden="true"></span>
				{/if}

				{#if onOpenEmails || onOpenHistory}
					<div class="flex items-center gap-1.5">
						{#if onOpenEmails}
							<button
								type="button"
								onclick={onOpenEmails}
								class="inline-flex min-h-9.5 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
							>
								<svg class="h-3.5 w-3.5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
									<path
										stroke-linecap="round"
										stroke-linejoin="round"
										d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75"
									/>
								</svg>
								<span>Emails</span>
								<span class="inline-flex items-center rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 tabular-nums">
									{emailCount ?? 0}
								</span>
							</button>
						{/if}

						{#if onOpenHistory}
							<button
								type="button"
								onclick={onOpenHistory}
								class="inline-flex min-h-9.5 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
							>
								<svg class="h-3.5 w-3.5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
									<path
										stroke-linecap="round"
										stroke-linejoin="round"
										d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
									/>
								</svg>
								<span>History</span>
								<span class="inline-flex items-center rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 tabular-nums">
									{historyCount ?? 0}
								</span>
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	{#if statusError}
		<p class="mt-1.5 text-xs font-medium text-red-600" role="alert">{statusError}</p>
	{/if}
</div>
