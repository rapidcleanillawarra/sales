<script lang="ts">
	import {
		CUSTOMER_FIELD_LIMITS,
		USER_GROUP_OPTIONS,
		formatCustomerDisplayName
	} from '#lib/customers/constants.ts';
	import {
		generateRandomPassword,
		generateRandomUsername
	} from '#lib/customers/password-generator.ts';
	import { ORDER_FIELD_LIMITS, type CustomerSearchOption } from '#lib/orders/constants.ts';

	interface Props {
		selectedCustomer: CustomerSearchOption | null;
		creatingNewCustomer: boolean;
		newCustomerUsername: string;
		newCustomerPassword: string;
		newCustomerInternalNote: string;
		newCustomerUserGroup: string;
		newCustomerIsActive: boolean;
		fieldErrors?: Record<string, string>;
		onSelectCustomer: (customer: CustomerSearchOption) => void;
		onClearCustomer: () => void;
		onToggleCreateNew: () => void;
	}

	let {
		selectedCustomer,
		creatingNewCustomer,
		newCustomerUsername = $bindable(),
		newCustomerPassword = $bindable(),
		newCustomerInternalNote = $bindable(),
		newCustomerUserGroup = $bindable(),
		newCustomerIsActive = $bindable(),
		fieldErrors = {},
		onSelectCustomer,
		onClearCustomer,
		onToggleCreateNew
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

	let showPassword = $state(false);
	let passwordCopied = $state(false);

	const userGroupOptions = $derived(
		USER_GROUP_OPTIONS.includes(newCustomerUserGroup as (typeof USER_GROUP_OPTIONS)[number])
			? [...USER_GROUP_OPTIONS]
			: [newCustomerUserGroup, ...USER_GROUP_OPTIONS]
	);

	function handleGenerateUsername() {
		newCustomerUsername = generateRandomUsername(15);
	}

	function handleGeneratePassword() {
		newCustomerPassword = generateRandomPassword(16);
		showPassword = true;
		passwordCopied = false;
	}

	async function handleCopyPassword() {
		if (!newCustomerPassword || typeof navigator === 'undefined' || !navigator.clipboard) return;
		try {
			await navigator.clipboard.writeText(newCustomerPassword);
			passwordCopied = true;
			setTimeout(() => {
				passwordCopied = false;
			}, 2000);
		} catch {
			// Ignore clipboard permission errors
		}
	}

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

	$effect(() => {
		return () => {
			if (debounceTimer) clearTimeout(debounceTimer);
		};
	});
</script>

<svelte:document onclick={handleDocumentClick} />

<section class="space-y-4">
	<!-- Customer Information Search Card -->
	<div class="rounded-2xl border border-slate-200 bg-white shadow-xs">
		<div class="relative overflow-hidden rounded-t-2xl bg-gradient-to-r from-green-900 via-green-700 to-green-600 px-5 py-4 text-white sm:px-6">
			<svg
				class="pointer-events-none absolute top-0 right-0 h-full w-64 text-lime-400/25"
				viewBox="0 0 260 80"
				preserveAspectRatio="none"
				fill="currentColor"
				aria-hidden="true"
			>
				<path d="M90 80C140 52 175 18 260 0v80H90z" />
				<path d="M145 80C188 55 215 34 260 22v58H145z" class="text-green-400/25" />
			</svg>

			<div class="relative flex items-center gap-3.5">
				<div
					class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/20"
					aria-hidden="true"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z"
						/>
					</svg>
				</div>

				<div>
					<h2 class="text-lg font-bold tracking-tight text-white">Customer Information</h2>
					<p class="text-xs text-green-100">
						Search for an existing customer or create a new one.
					</p>
				</div>
			</div>
		</div>

		<div class="p-4 sm:p-5">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-center">
				<div bind:this={containerEl} class="relative flex-1">
					<label for="order-customer-search" class="sr-only">Search existing customer</label>
					<div class="relative">
						<span
							class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate-500"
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
							class="block min-h-11 w-full rounded-xl border border-green-700/35 bg-white py-2 pr-9 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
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
							class="absolute right-0 left-0 z-30 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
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

				<span class="text-center text-sm font-semibold text-slate-700 sm:px-1">or</span>

				<button
					type="button"
					onclick={onToggleCreateNew}
					aria-expanded={creatingNewCustomer}
					class="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-green-600 to-green-700 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-all hover:from-green-700 hover:to-green-800"
				>
					<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
					</svg>
					<span>Create New Customer</span>
				</button>
			</div>

			{#if selectedCustomer && !creatingNewCustomer}
				{@const displayName = formatCustomerDisplayName(selectedCustomer)}
				<div class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-green-200 bg-green-50/80 px-3.5 py-2.5 text-xs text-green-950">
					<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
						<span class="font-semibold">Selected Customer:</span>
						<a
							href={`/admin/customers/${selectedCustomer.id}`}
							target="_blank"
							rel="noopener noreferrer"
							class="font-semibold text-green-800 underline hover:text-green-950"
						>
							{displayName}
						</a>
						<span class="text-green-700">(@{selectedCustomer.username})</span>
						<span class="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-medium text-green-800 ring-1 ring-green-200">
							{selectedCustomer.user_group}
						</span>
						{#if selectedCustomer.default_discount_percentage > 0}
							<span class="text-green-800">
								· Default discount: {selectedCustomer.default_discount_percentage.toFixed(2)}%
							</span>
						{/if}
					</div>
					<button
						type="button"
						onclick={onClearCustomer}
						class="rounded-lg border border-green-300 bg-white px-2.5 py-1 text-xs font-medium text-green-800 transition-colors hover:bg-green-100"
					>
						Unlink Customer
					</button>
				</div>
			{/if}
		</div>
	</div>

	<!-- Inline New Customer Details Card -->
	{#if creatingNewCustomer}
		<div class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
			<div class="flex flex-wrap items-center justify-between gap-3 border-b border-green-100 bg-green-50/90 px-5 py-4 sm:px-6">
				<div class="flex items-center gap-3">
					<div
						class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-green-600 text-white shadow-2xs"
						aria-hidden="true"
					>
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M19 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zM4 19.235v-.11a6.375 6.375 0 0112.75 0v.109A12.318 12.318 0 0110.374 21c-2.331 0-4.512-.645-6.374-1.766z"
							/>
						</svg>
					</div>
					<div>
						<h3 class="text-base font-bold text-green-950">New Customer Details</h3>
						<p class="text-xs text-slate-600">
							Enter the customer information below to create a new account.
						</p>
					</div>
				</div>

				<button
					type="button"
					onclick={onToggleCreateNew}
					class="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-green-700/30 bg-white px-3.5 py-1.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-green-50"
				>
					<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
					</svg>
					<span>Cancel</span>
				</button>
			</div>

			<div class="p-5 sm:p-6">
				<div class="grid gap-6 lg:grid-cols-2 lg:divide-x lg:divide-slate-200">
					<!-- Left Column: Username, Password, Internal Notes -->
					<div class="space-y-4 text-sm lg:pr-8">
						<div class="grid items-start gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-username" class="flex items-center gap-2.5 pt-1 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
									</svg>
								</span>
								<span>Username <span class="text-red-600">*</span></span>
							</label>
							<div class="sm:col-span-8">
								<div class="flex gap-1.5">
									<input
										id="new-customer-username"
										name="new_customer_username"
										type="text"
										required
										maxlength={CUSTOMER_FIELD_LIMITS.username}
										bind:value={newCustomerUsername}
										placeholder="Enter username"
										autocomplete="off"
										class="block min-w-0 flex-1 rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.new_customer_username
											? 'border-red-400'
											: 'border-slate-300'}"
									/>
									<button
										type="button"
										onclick={handleGenerateUsername}
										title="Generate random username"
										aria-label="Generate random username"
										class="inline-flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:bg-green-50 hover:text-green-700"
									>
										<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
											<path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
										</svg>
									</button>
								</div>
								{#if fieldErrors.new_customer_username}
									<p class="mt-1 text-xs text-red-600">{fieldErrors.new_customer_username}</p>
								{/if}
							</div>
						</div>

						<div class="grid items-start gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-password" class="flex items-center gap-2.5 pt-1 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
									</svg>
								</span>
								<span>Password <span class="text-red-600">*</span></span>
							</label>
							<div class="sm:col-span-8">
								<div class="flex gap-1.5">
									<div class="relative flex min-w-0 flex-1">
										<input
											id="new-customer-password"
											name="new_customer_password"
											type={showPassword ? 'text' : 'password'}
											required
											maxlength={CUSTOMER_FIELD_LIMITS.password}
											bind:value={newCustomerPassword}
											placeholder="Enter password"
											autocomplete="new-password"
											class="block min-w-0 flex-1 rounded-xl border bg-white py-2 pr-10 pl-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.new_customer_password
												? 'border-red-400'
												: 'border-slate-300'}"
										/>
										<button
											type="button"
											onclick={() => (showPassword = !showPassword)}
											aria-label={showPassword ? 'Hide password' : 'Show password'}
											title={showPassword ? 'Hide password' : 'Show password'}
											class="absolute inset-y-0 right-1.5 inline-flex items-center justify-center px-2 text-slate-500 transition-colors hover:text-slate-800"
										>
											{#if showPassword}
												<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
													<path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
													<path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
												</svg>
											{:else}
												<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
													<path stroke-linecap="round" stroke-linejoin="round" d="M3 3l18 18M10.584 10.587a2 2 0 002.828 2.83M9.363 5.365A9.466 9.466 0 0112 5c4.478 0 8.268 2.943 9.543 7a9.97 9.97 0 01-1.563 3.029m-5.858.908a3 3 0 01-4.243-4.243" />
												</svg>
											{/if}
										</button>
									</div>
									{#if newCustomerPassword}
										<button
											type="button"
											onclick={handleCopyPassword}
											title="Copy password"
											class="inline-flex h-9.5 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-green-50 hover:text-green-700"
										>
											{passwordCopied ? 'Copied' : 'Copy'}
										</button>
									{/if}
									<button
										type="button"
										onclick={handleGeneratePassword}
										title="Generate random password"
										aria-label="Generate random password"
										class="inline-flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:bg-green-50 hover:text-green-700"
									>
										<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
											<path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
										</svg>
									</button>
								</div>
								{#if fieldErrors.new_customer_password}
									<p class="mt-1 text-xs text-red-600">{fieldErrors.new_customer_password}</p>
								{/if}
							</div>
						</div>

						<div class="grid items-start gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-internal-note" class="flex items-center gap-2.5 pt-1 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
									</svg>
								</span>
								<span>Internal Notes</span>
							</label>
							<div class="sm:col-span-8">
								<textarea
									id="new-customer-internal-note"
									name="new_customer_internal_note"
									rows="4"
									maxlength={ORDER_FIELD_LIMITS.internal_notes}
									bind:value={newCustomerInternalNote}
									placeholder="Add notes (optional)..."
									class="block w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.new_customer_internal_note
										? 'border-red-400'
										: 'border-slate-300'}"
								></textarea>
								{#if fieldErrors.new_customer_internal_note}
									<p class="mt-1 text-xs text-red-600">{fieldErrors.new_customer_internal_note}</p>
								{/if}
							</div>
						</div>
					</div>

					<!-- Right Column: User Group, Active Customer -->
					<div class="space-y-5 text-sm lg:pl-8">
						<div class="grid items-center gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-user-group" class="flex items-center gap-2.5 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M18 18.72a9.094 9.094 0 003.741-.479 3 3 0 00-4.682-2.72m.94 3.198l.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0112 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 016 18.719m12 0a5.971 5.971 0 00-.941-3.197m0 0A5.995 5.995 0 0012 12.75a5.995 5.995 0 00-5.058 2.772m0 0a3 3 0 00-4.681 2.72 8.986 8.986 0 003.74.477m.94-3.197a5.971 5.971 0 00-.94 3.197M15 6.75a3 3 0 11-6 0 3 3 0 016 0zm6 3a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zm-13.5 0a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z" />
									</svg>
								</span>
								<span>User Group</span>
							</label>
							<div class="sm:col-span-8">
								<select
									id="new-customer-user-group"
									name="new_customer_user_group"
									bind:value={newCustomerUserGroup}
									class="block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
								>
									{#each userGroupOptions as groupOption (groupOption)}
										<option value={groupOption}>{groupOption}</option>
									{/each}
								</select>
							</div>
						</div>

						<div class="flex items-start gap-3 pt-1">
							<input
								id="new-customer-active"
								name="new_customer_is_active"
								type="checkbox"
								bind:checked={newCustomerIsActive}
								class="mt-0.5 h-5 w-5 rounded-md border-slate-300 text-green-600 accent-green-600 focus:ring-green-600"
							/>
							<label for="new-customer-active" class="cursor-pointer select-none">
								<span class="block text-sm font-semibold text-slate-900">Active Customer</span>
								<span class="block text-xs text-slate-500">
									Customer can log in and place orders.
								</span>
							</label>
						</div>
					</div>
				</div>

				<div class="mt-6 flex items-center gap-2.5 rounded-xl border border-green-100 bg-green-50/90 px-4 py-3 text-xs text-green-950">
					<svg class="h-4.5 w-4.5 shrink-0 text-green-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
					</svg>
					<p>
						Name, Company, Email Address (required), Phone, Fax, and Billing Address from Address
						Details below will be saved to this new customer when you save the order.
					</p>
				</div>
			</div>
		</div>
	{/if}
</section>
