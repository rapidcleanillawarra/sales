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
	<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="mb-4">
			<h2 class="text-base font-semibold text-slate-900">Customer Information</h2>
			<p class="mt-0.5 text-xs text-slate-500">
				Search for an existing customer or create a new one.
			</p>
		</div>

		<div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-center">
				<div bind:this={containerEl} class="relative flex-1">
					<label for="order-customer-search" class="sr-only">Search existing customer</label>
					<div class="relative">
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
							placeholder="'John Smith' or 'john@example.com'"
							class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white py-2 pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						{#if loading}
							<span
								class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-400"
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
							class="absolute right-0 left-0 z-30 mt-1.5 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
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
										class="flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-sm transition-colors {activeIndex ===
										idx
											? 'bg-slate-100 text-slate-900'
											: 'text-slate-700 hover:bg-slate-50'}"
									>
										<div class="min-w-0">
											<p class="truncate font-medium text-slate-900">{displayName}</p>
											<p class="truncate text-xs text-slate-500">
												@{customer.username} · {customer.email}
												{#if customer.company && contactName}
													· {contactName}
												{/if}
											</p>
										</div>
										<span class="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
											{customer.user_group}
										</span>
									</button>
								{/each}
							{/if}
						</div>
					{/if}
				</div>

				<span class="text-center text-xs font-medium text-slate-500 sm:px-1">or</span>

				<button
					type="button"
					onclick={onToggleCreateNew}
					aria-expanded={creatingNewCustomer}
					class="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
				>
					Create new customer
				</button>
			</div>

			{#if selectedCustomer && !creatingNewCustomer}
				{@const displayName = formatCustomerDisplayName(selectedCustomer)}
				<div class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
					<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
						<span class="font-semibold">Selected Customer:</span>
						<a
							href={`/admin/customers/${selectedCustomer.id}`}
							target="_blank"
							rel="noopener noreferrer"
							class="font-medium text-emerald-800 underline hover:text-emerald-950"
						>
							{displayName}
						</a>
						<span class="text-emerald-700">(@{selectedCustomer.username})</span>
						<span class="rounded bg-white px-1.5 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-emerald-200">
							{selectedCustomer.user_group}
						</span>
						{#if selectedCustomer.default_discount_percentage > 0}
							<span class="text-emerald-800">
								· Default discount: {selectedCustomer.default_discount_percentage.toFixed(2)}%
							</span>
						{/if}
					</div>
					<button
						type="button"
						onclick={onClearCustomer}
						class="rounded border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-100"
					>
						Unlink Customer
					</button>
				</div>
			{/if}
		</div>
	</div>

	{#if creatingNewCustomer}
		<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
			<div class="mb-4 flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
				<h3 class="text-sm font-semibold text-slate-900">New customer details</h3>
				<button
					type="button"
					onclick={onToggleCreateNew}
					class="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
				>
					Cancel
				</button>
			</div>

			<div class="grid gap-6 lg:grid-cols-2">
				<!-- Left Column: Username, Password, Internal Notes -->
				<div class="space-y-4 text-sm">
					<div class="grid items-start gap-1.5 sm:grid-cols-12 sm:gap-3">
						<label for="new-customer-username" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
							Username <span class="text-red-600">*</span>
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
									autocomplete="off"
									class="block min-w-0 flex-1 rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.new_customer_username
										? 'border-red-400'
										: 'border-slate-300'}"
								/>
								<button
									type="button"
									onclick={handleGenerateUsername}
									title="Generate random username"
									aria-label="Generate random username"
									class="inline-flex h-8.5 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 text-slate-700 transition-colors hover:bg-slate-200 hover:text-slate-900"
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

					<div class="grid items-start gap-1.5 sm:grid-cols-12 sm:gap-3">
						<label for="new-customer-password" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
							Password <span class="text-red-600">*</span>
						</label>
						<div class="sm:col-span-8">
							<div class="flex gap-1.5">
								<div class="flex min-w-0 flex-1">
									<input
										id="new-customer-password"
										name="new_customer_password"
										type={showPassword ? 'text' : 'password'}
										required
										maxlength={CUSTOMER_FIELD_LIMITS.password}
										bind:value={newCustomerPassword}
										autocomplete="new-password"
										class="block min-w-0 flex-1 border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {newCustomerPassword
											? 'rounded-l-lg border-r-0'
											: 'rounded-lg'} {fieldErrors.new_customer_password
											? 'border-red-400'
											: 'border-slate-300'}"
									/>
									{#if newCustomerPassword}
										<button
											type="button"
											onclick={() => (showPassword = !showPassword)}
											aria-label={showPassword ? 'Hide password' : 'Show password'}
											title={showPassword ? 'Hide password' : 'Show password'}
											class="inline-flex items-center justify-center border border-r-0 border-slate-300 bg-slate-50 px-2 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
										>
											{#if showPassword}
												<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
													<path stroke-linecap="round" stroke-linejoin="round" d="M3 3l18 18M10.584 10.587a2 2 0 002.828 2.83M9.363 5.365A9.466 9.466 0 0112 5c4.478 0 8.268 2.943 9.543 7a9.97 9.97 0 01-1.563 3.029m-5.858.908a3 3 0 01-4.243-4.243" />
												</svg>
											{:else}
												<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
													<path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
													<path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
												</svg>
											{/if}
										</button>
										<button
											type="button"
											onclick={handleCopyPassword}
											title="Copy password"
											class="inline-flex items-center justify-center rounded-r-lg border border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
										>
											{passwordCopied ? 'Copied' : 'Copy'}
										</button>
									{/if}
								</div>
								<button
									type="button"
									onclick={handleGeneratePassword}
									title="Generate random password"
									aria-label="Generate random password"
									class="inline-flex h-8.5 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 text-slate-700 transition-colors hover:bg-slate-200 hover:text-slate-900"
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

					<div class="grid items-start gap-1.5 sm:grid-cols-12 sm:gap-3">
						<label for="new-customer-internal-note" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
							Internal Notes
						</label>
						<div class="sm:col-span-8">
							<textarea
								id="new-customer-internal-note"
								name="new_customer_internal_note"
								rows="4"
								maxlength={ORDER_FIELD_LIMITS.internal_notes}
								bind:value={newCustomerInternalNote}
								class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.new_customer_internal_note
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
				<div class="space-y-4 text-sm">
					<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
						<label for="new-customer-user-group" class="text-xs font-medium text-slate-700 sm:col-span-4">
							User Group
						</label>
						<div class="sm:col-span-8">
							<select
								id="new-customer-user-group"
								name="new_customer_user_group"
								bind:value={newCustomerUserGroup}
								class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							>
								{#each userGroupOptions as groupOption (groupOption)}
									<option value={groupOption}>{groupOption}</option>
								{/each}
							</select>
						</div>
					</div>

					<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
						<label for="new-customer-active" class="text-xs font-medium text-slate-700 sm:col-span-4">
							Active Customer
						</label>
						<div class="sm:col-span-8">
							<input
								id="new-customer-active"
								name="new_customer_is_active"
								type="checkbox"
								bind:checked={newCustomerIsActive}
								class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
							/>
						</div>
					</div>
				</div>
			</div>

			<p class="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
				Name, Company, Email Address (required), Phone, Fax, and Billing Address from Address
				Details below will be saved to this new customer when you save the order.
			</p>
		</div>
	{/if}
</section>
