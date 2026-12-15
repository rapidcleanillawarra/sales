<script lang="ts">
	import { formatCustomerDisplayName } from '#lib/customers/constants.ts';
	import type { CustomerSearchOption, OrderStatus } from '#lib/orders/constants.ts';
	import type {
		OrderFooterPrimaryAction,
		OrderFooterSaveButton,
		OrderFooterSecondaryAction
	} from '#lib/orders/footer-actions.ts';
	import { getOrderStatusBadgeClass } from '#lib/orders/status-flow.ts';
	import OrderActionSplitButton from './OrderActionSplitButton.svelte';

	interface Props {
		selectedCustomer: CustomerSearchOption | null;
		creatingNewCustomer: boolean;
		newCustomerUsername: string;
		newCustomerUsernameTaken?: boolean;
		newCustomerUsernameChecking?: boolean;
		billingFirstName: string;
		billingLastName: string;
		billingCompany: string;
		billingPhone?: string;
		billingEmail: string;
		shippingSuburbCity: string;
		shippingState: string;
		readOnly?: boolean;
		customerAddressErrorCount?: number;
		showStatusControl?: boolean;
		orderStatus?: OrderStatus;
		saveButton?: OrderFooterSaveButton | null;
		primaryAction?: OrderFooterPrimaryAction | null;
		secondaryActions?: readonly OrderFooterSecondaryAction[];
		historyCount?: number | null;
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
		billingPhone = '',
		billingEmail,
		shippingSuburbCity,
		shippingState,
		readOnly = false,
		customerAddressErrorCount = 0,
		showStatusControl = false,
		orderStatus = 'For Review',
		saveButton = null,
		primaryAction = null,
		secondaryActions = [],
		historyCount = null,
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
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;
	let containerEl: HTMLDivElement | undefined = $state();
	let requestSeq = 0;

	$effect(() => {
		if (readOnly) {
			dropdownOpen = false;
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
	const displayPhone = $derived(
		billingPhone.trim() || selectedCustomer?.phone?.trim() || ''
	);
	const displayEmail = $derived(
		billingEmail.trim() || selectedCustomer?.email?.trim() || ''
	);
	const customerCardTitle = $derived(
		creatingNewCustomer
			? newCustomerPreviewName
			: selectedCustomer
				? formatCustomerDisplayName(selectedCustomer)
				: billingCompany.trim() || contactFullName || 'No customer linked'
	);
	const showCustomerCard = $derived(
		creatingNewCustomer || Boolean(selectedCustomer) || readOnly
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
		onSelectCustomer(customer);
	}

	function handleKeydown(e: KeyboardEvent) {
		if (!dropdownOpen) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				void fetchCustomers(searchQuery.trim());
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
	class="relative z-30 -mx-4 mt-6 -mb-[max(1.5rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-white/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_-4px_rgba(15,23,42,0.06)] backdrop-blur-xs sm:-mx-6 sm:-mb-6 sm:px-6 md:sticky md:bottom-0"
>
	<div class="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
		<div class="flex min-w-0 flex-[1_1_280px] items-center">
			{#if showCustomerCard}
				<div class="relative block w-full min-w-0 max-w-lg">
					{#if !readOnly && (selectedCustomer || creatingNewCustomer)}
						<button
							type="button"
							onclick={creatingNewCustomer ? onCancelCreateNew : onClearCustomer}
							aria-label={creatingNewCustomer ? 'Cancel new customer' : 'Unlink customer'}
							title={creatingNewCustomer ? 'Cancel new customer' : 'Unlink customer'}
							class="absolute -top-2 -left-2 z-10 flex h-5.5 w-5.5 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-600 shadow-xs transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600"
						>
							<svg class="h-3 w-3" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
								<path
									d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z"
								/>
							</svg>
						</button>
					{/if}

					<button
						type="button"
						onclick={onOpenDrawer}
						title={readOnly ? 'View customer & address details' : 'Edit customer & address details'}
						class="flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-xl border px-3.5 py-2 text-left transition-colors {customerAddressErrorCount > 0
							? 'border-red-300 bg-red-50/50 hover:bg-red-50'
							: 'border-emerald-200/90 bg-emerald-50/45 hover:border-emerald-300 hover:bg-emerald-50/80'}"
					>
						<span
							class="shrink-0 {customerAddressErrorCount > 0 ? 'text-red-600' : 'text-emerald-700'}"
							aria-hidden="true"
						>
							<svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z"
								/>
							</svg>
						</span>

						<div class="min-w-0 flex-1">
							<div class="flex flex-wrap items-center gap-1.5">
								<span class="truncate text-sm font-bold text-slate-900">
									{customerCardTitle}
								</span>
								{#if creatingNewCustomer}
									<span class="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
										New
									</span>
								{/if}
								{#if newCustomerUsernameChecking}
									<span class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
										Checking username...
									</span>
								{:else if newCustomerUsernameTaken}
									<span class="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700">
										Username taken
									</span>
								{/if}
								{#if customerAddressErrorCount > 0}
									<span class="inline-flex items-center rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
										{customerAddressErrorCount} {customerAddressErrorCount === 1 ? 'issue' : 'issues'}
									</span>
								{/if}
							</div>

							<div class="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-600">
								{#if displayPhone}
									<span class="inline-flex items-center gap-1.5">
										<svg class="h-3.5 w-3.5 shrink-0 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
											<path
												stroke-linecap="round"
												stroke-linejoin="round"
												d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z"
											/>
										</svg>
										<span>{displayPhone}</span>
									</span>
								{/if}
								{#if displayPhone && displayEmail}
									<span class="text-slate-300" aria-hidden="true">|</span>
								{/if}
								{#if displayEmail}
									<span class="inline-flex max-w-full min-w-0 items-center gap-1.5">
										<svg class="h-3.5 w-3.5 shrink-0 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
											<path
												stroke-linecap="round"
												stroke-linejoin="round"
												d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75"
											/>
										</svg>
										<span class="break-all sm:truncate">{displayEmail}</span>
									</span>
								{/if}
								{#if !displayPhone && !displayEmail}
									<span class="text-slate-500">
										{readOnly ? 'No contact details recorded' : 'Click to add contact & address details'}
									</span>
								{/if}
							</div>
						</div>

						<svg
							class="h-4 w-4 shrink-0 {customerAddressErrorCount > 0 ? 'text-red-600' : 'text-emerald-700'}"
							viewBox="0 0 20 20"
							fill="currentColor"
							aria-hidden="true"
						>
							<path
								fill-rule="evenodd"
								d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
								clip-rule="evenodd"
							/>
						</svg>
					</button>
				</div>
			{:else}
				<div class="flex w-full min-w-0 max-w-lg items-center gap-2">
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
								class="block min-h-10 w-full rounded-xl border border-slate-300 bg-white py-2 pr-9 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/15 focus:outline-none"
							/>
							{#if loading}
								<span
									class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-emerald-700"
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
								class="absolute right-0 bottom-full left-0 z-40 mb-2 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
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
												? 'bg-emerald-50 text-slate-900'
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
											<span class="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-emerald-200">
												{customer.user_group}
											</span>
										</button>
									{/each}
								{/if}
							</div>
						{/if}
					</div>

					<button
						type="button"
						onclick={onStartCreateNew}
						aria-label="New Customer"
						title="New Customer"
						class="inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-xl bg-emerald-700 px-3 text-white shadow-xs transition-colors hover:bg-emerald-800"
					>
						<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
						</svg>
						<svg class="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z"
							/>
						</svg>
					</button>
				</div>
			{/if}
		</div>

		{#if showStatusControl || onOpenHistory || saveButton || primaryAction || secondaryActions.length > 0}
			{@const hasFooterActions = Boolean(saveButton || primaryAction || secondaryActions.length > 0)}
			<div class="ml-auto flex w-full min-w-0 max-w-full flex-[0_1_auto] flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end sm:gap-2.5">
				{#if showStatusControl || onOpenHistory}
					<div class="flex min-w-0 flex-wrap items-center gap-2">
						{#if showStatusControl}
							<span
								title={`Order Status: ${orderStatus}`}
								class="inline-flex min-h-8 items-center rounded-full px-3.5 py-1 text-xs font-semibold ring-1 ring-inset {getOrderStatusBadgeClass(orderStatus)}"
							>
								{orderStatus}
							</span>
						{/if}

						{#if showStatusControl && onOpenHistory}
							<span class="hidden h-6 w-px bg-slate-200 sm:block" aria-hidden="true"></span>
						{/if}

						{#if onOpenHistory}
							<button
								type="button"
								onclick={onOpenHistory}
								class="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-2.5 py-1.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100"
							>
								<svg class="h-4.5 w-4.5 text-slate-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
									<path
										stroke-linecap="round"
										stroke-linejoin="round"
										d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5"
									/>
								</svg>
								<span>History</span>
								<span class="inline-flex items-center rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700 tabular-nums">
									{historyCount ?? 0}
								</span>
							</button>
						{/if}
					</div>
				{/if}

				{#if (showStatusControl || onOpenHistory) && hasFooterActions}
					<span class="hidden h-6 w-px bg-slate-200 sm:block" aria-hidden="true"></span>
				{/if}

				{#if hasFooterActions}
					<div class="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
						{#if saveButton}
							<button
								type="submit"
								data-submit-intent={saveButton.submitIntent}
								formnovalidate={saveButton.formNoValidate ? true : undefined}
								disabled={saveButton.disabled}
								class="inline-flex min-h-10.5 max-w-full min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold shadow-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none {saveButton.tone === 'white'
									? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
									: 'bg-blue-600 text-white hover:bg-blue-700'}"
							>
								<svg class="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
									<path
										stroke-linecap="round"
										stroke-linejoin="round"
										d="M17.25 3H5.25A2.25 2.25 0 003 5.25v13.5A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V6.75L17.25 3z"
									/>
									<path stroke-linecap="round" stroke-linejoin="round" d="M16.5 21v-7.5h-9V21M7.5 3v4.5h7.5" />
								</svg>
								<span class="truncate">{saveButton.label}</span>
							</button>
						{/if}

						<OrderActionSplitButton {primaryAction} {secondaryActions} />
					</div>
				{/if}
			</div>
		{/if}
	</div>
</div>
