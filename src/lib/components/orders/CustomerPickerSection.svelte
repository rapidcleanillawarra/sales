<script lang="ts">
	import { untrack } from 'svelte';
	import {
		CUSTOMER_FIELD_LIMITS,
		MAROPOST_USERNAME_MAX_LENGTH,
		formatCustomerDisplayName
	} from '#lib/customers/constants.ts';
	import {
		buildNameBasedUsername,
		generateCustomerPassword,
		generateRandomDigits,
		generateRandomUsername
	} from '#lib/customers/password-generator.ts';
	import {
		combineAvailabilityMatches,
		type CustomerAvailabilityResult,
		type CustomerFieldAvailability
	} from '#lib/customers/availability.ts';
	import { ORDER_FIELD_LIMITS, type CustomerSearchOption } from '#lib/orders/constants.ts';

	interface Props {
		selectedCustomer: CustomerSearchOption | null;
		creatingNewCustomer: boolean;
		newCustomerUsername: string;
		newCustomerPassword: string;
		newCustomerUsernameTaken?: boolean;
		newCustomerUsernameChecking?: boolean;
		billingFirstName: string;
		billingLastName: string;
		billingPhone: string;
		billingEmail: string;
		shippingFirstName: string;
		shippingLastName: string;
		shippingPhone: string;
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
		newCustomerUsernameTaken = $bindable(false),
		newCustomerUsernameChecking = $bindable(false),
		billingFirstName = $bindable(),
		billingLastName = $bindable(),
		billingPhone = $bindable(),
		billingEmail = $bindable(),
		shippingFirstName = $bindable(),
		shippingLastName = $bindable(),
		shippingPhone = $bindable(),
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
	let usernameManuallyEdited = $state(false);
	let usernameSuffix = $state('');
	let prevCreatingNewCustomer = false;

	type FieldCheckUiState =
		| { status: 'checking'; value: string }
		| { status: 'done'; result: CustomerFieldAvailability; isMaropostConfigured: boolean }
		| { status: 'error'; value: string; message: string }
		| null;

	type DoneFieldCheckState = Extract<FieldCheckUiState, { status: 'done' }>;

	let usernameCheck = $state<FieldCheckUiState>(null);
	let emailCheck = $state<FieldCheckUiState>(null);

	let usernameCheckTimer: ReturnType<typeof setTimeout> | undefined;
	let usernameAbortController: AbortController | null = null;
	let usernameCheckSeq = 0;
	let lastUsernameResult: { value: string; state: DoneFieldCheckState } | null = null;

	let emailCheckTimer: ReturnType<typeof setTimeout> | undefined;
	let emailAbortController: AbortController | null = null;
	let emailCheckSeq = 0;
	let lastEmailResult: { value: string; state: DoneFieldCheckState } | null = null;

	const EMAIL_CHECK_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

	const usernameHasSpaces = $derived(/\s/.test(newCustomerUsername.trim()));
	const isUsernameTooLong = $derived(
		newCustomerUsername.trim().length > MAROPOST_USERNAME_MAX_LENGTH
	);
	const isUsernameChecking = $derived(usernameCheck?.status === 'checking');
	const isUsernameTaken = $derived(
		usernameCheck?.status === 'done' &&
			(usernameCheck.result.existsInMaropost || usernameCheck.result.existsLocally)
	);

	function formatRemaining(max: number, value: string): string {
		const left = Math.max(0, max - value.length);
		return `${left} ${left === 1 ? 'character' : 'characters'} left.`;
	}

	function clearPendingUsernameRequest() {
		if (usernameCheckTimer) {
			clearTimeout(usernameCheckTimer);
			usernameCheckTimer = undefined;
		}
		if (usernameAbortController) {
			usernameAbortController.abort();
			usernameAbortController = null;
		}
		usernameCheckSeq++;
	}

	function clearPendingEmailRequest() {
		if (emailCheckTimer) {
			clearTimeout(emailCheckTimer);
			emailCheckTimer = undefined;
		}
		if (emailAbortController) {
			emailAbortController.abort();
			emailAbortController = null;
		}
		emailCheckSeq++;
	}

	function resetUsernameCheck() {
		clearPendingUsernameRequest();
		lastUsernameResult = null;
		usernameCheck = null;
	}

	function resetEmailCheck() {
		clearPendingEmailRequest();
		lastEmailResult = null;
		emailCheck = null;
	}

	function resetAvailabilityChecks() {
		resetUsernameCheck();
		resetEmailCheck();
	}

	$effect(() => {
		newCustomerUsernameTaken = Boolean(
			creatingNewCustomer && (isUsernameTooLong || usernameHasSpaces || isUsernameTaken)
		);
		newCustomerUsernameChecking = Boolean(creatingNewCustomer && isUsernameChecking);
	});

	$effect(() => {
		if (creatingNewCustomer && !prevCreatingNewCustomer) {
			const currentUsername = untrack(() => newCustomerUsername);
			const currentPassword = untrack(() => newCustomerPassword);
			usernameSuffix = generateRandomDigits(4);
			usernameManuallyEdited = currentUsername.trim().length > 0;
			if (!currentPassword) {
				newCustomerPassword = generateCustomerPassword();
				passwordCopied = false;
			}
		} else if (!creatingNewCustomer && prevCreatingNewCustomer) {
			usernameManuallyEdited = false;
			usernameSuffix = '';
			showPassword = false;
			passwordCopied = false;
			resetAvailabilityChecks();
		}
		prevCreatingNewCustomer = creatingNewCustomer;
	});

	$effect(() => {
		if (!creatingNewCustomer || usernameManuallyEdited) return;
		const suffix = usernameSuffix || (usernameSuffix = generateRandomDigits(4));
		newCustomerUsername = buildNameBasedUsername(
			billingFirstName,
			billingLastName,
			suffix,
			MAROPOST_USERNAME_MAX_LENGTH
		);
	});

	$effect(() => {
		if (!creatingNewCustomer) {
			resetUsernameCheck();
			return;
		}

		const trimmedUsername = newCustomerUsername.trim();
		const usernameValid =
			trimmedUsername.length > 0 &&
			!/\s/.test(trimmedUsername) &&
			trimmedUsername.length <= MAROPOST_USERNAME_MAX_LENGTH;

		if (!usernameValid) {
			clearPendingUsernameRequest();
			usernameCheck = null;
			return;
		}

		if (lastUsernameResult && lastUsernameResult.value === trimmedUsername) {
			clearPendingUsernameRequest();
			usernameCheck = lastUsernameResult.state;
			return;
		}

		clearPendingUsernameRequest();
		usernameCheck = { status: 'checking', value: trimmedUsername };
		const seq = usernameCheckSeq;

		usernameCheckTimer = setTimeout(async () => {
			usernameCheckTimer = undefined;
			const controller = new AbortController();
			usernameAbortController = controller;

			try {
				const response = await fetch('/admin/customers/api/check', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					signal: controller.signal,
					body: JSON.stringify({ username: trimmedUsername })
				});

				if (!response.ok) {
					throw new Error(`Availability check failed (HTTP ${response.status}).`);
				}

				const payload = (await response.json()) as CustomerAvailabilityResult;
				if (seq !== usernameCheckSeq || newCustomerUsername.trim() !== trimmedUsername) {
					return;
				}

				if (payload.username) {
					const doneState: DoneFieldCheckState = {
						status: 'done',
						result: payload.username,
						isMaropostConfigured: payload.isMaropostConfigured
					};
					lastUsernameResult = { value: trimmedUsername, state: doneState };
					usernameCheck = doneState;
				} else {
					usernameCheck = null;
				}
			} catch (err) {
				if (
					controller.signal.aborted ||
					seq !== usernameCheckSeq ||
					newCustomerUsername.trim() !== trimmedUsername
				) {
					return;
				}
				const message =
					err instanceof Error ? err.message : 'Unable to check availability in Maropost.';
				usernameCheck = { status: 'error', value: trimmedUsername, message };
			} finally {
				if (usernameAbortController === controller) {
					usernameAbortController = null;
				}
			}
		}, 450);

		return () => {
			clearPendingUsernameRequest();
		};
	});

	$effect(() => {
		if (!creatingNewCustomer) {
			resetEmailCheck();
			return;
		}

		const trimmedEmail = billingEmail.trim();
		const emailValid =
			trimmedEmail.length > 0 &&
			trimmedEmail.length <= CUSTOMER_FIELD_LIMITS.email &&
			EMAIL_CHECK_PATTERN.test(trimmedEmail);

		if (!emailValid) {
			clearPendingEmailRequest();
			emailCheck = null;
			return;
		}

		if (lastEmailResult && lastEmailResult.value === trimmedEmail) {
			clearPendingEmailRequest();
			emailCheck = lastEmailResult.state;
			return;
		}

		clearPendingEmailRequest();
		emailCheck = { status: 'checking', value: trimmedEmail };
		const seq = emailCheckSeq;

		emailCheckTimer = setTimeout(async () => {
			emailCheckTimer = undefined;
			const controller = new AbortController();
			emailAbortController = controller;

			try {
				const response = await fetch('/admin/customers/api/check', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					signal: controller.signal,
					body: JSON.stringify({ email: trimmedEmail })
				});

				if (!response.ok) {
					throw new Error(`Availability check failed (HTTP ${response.status}).`);
				}

				const payload = (await response.json()) as CustomerAvailabilityResult;
				if (seq !== emailCheckSeq || billingEmail.trim() !== trimmedEmail) {
					return;
				}

				if (payload.email) {
					const doneState: DoneFieldCheckState = {
						status: 'done',
						result: payload.email,
						isMaropostConfigured: payload.isMaropostConfigured
					};
					lastEmailResult = { value: trimmedEmail, state: doneState };
					emailCheck = doneState;
				} else {
					emailCheck = null;
				}
			} catch (err) {
				if (
					controller.signal.aborted ||
					seq !== emailCheckSeq ||
					billingEmail.trim() !== trimmedEmail
				) {
					return;
				}
				const message =
					err instanceof Error ? err.message : 'Unable to check availability in Maropost.';
				emailCheck = { status: 'error', value: trimmedEmail, message };
			} finally {
				if (emailAbortController === controller) {
					emailAbortController = null;
				}
			}
		}, 450);

		return () => {
			clearPendingEmailRequest();
		};
	});

	function handleGenerateUsername() {
		const nextSuffix = generateRandomDigits(4);
		usernameSuffix = nextSuffix;
		const derived = buildNameBasedUsername(
			billingFirstName,
			billingLastName,
			nextSuffix,
			MAROPOST_USERNAME_MAX_LENGTH
		);
		if (derived) {
			usernameManuallyEdited = false;
			newCustomerUsername = derived;
		} else {
			usernameManuallyEdited = true;
			newCustomerUsername = generateRandomUsername(MAROPOST_USERNAME_MAX_LENGTH).toLowerCase();
		}
	}

	function handleCopyBillingRequiredToShipping() {
		shippingFirstName = billingFirstName;
		shippingLastName = billingLastName;
		shippingPhone = billingPhone;
	}

	function handleGeneratePassword() {
		newCustomerPassword = generateCustomerPassword();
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
				<input type="hidden" name="new_customer_is_active" value="true" />

				<!-- Required Billing & Shipping Contact Fields (synced with Address Details below) -->
				<div class="grid gap-6 lg:grid-cols-2 lg:divide-x lg:divide-slate-200">
					<!-- Billing Address Required Fields -->
					<div class="space-y-4 text-sm lg:pr-8">
						<div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
							<div class="flex items-center gap-2">
								<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
									<path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
								</svg>
								<span>Billing Address</span>
							</div>
							<span class="inline-flex items-center rounded-full bg-green-200/70 px-2 py-0.5 text-[11px] font-semibold text-green-900">
								Invoice / Accounts
							</span>
						</div>

						<div class="grid items-start gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-billing-first-name" class="flex items-center gap-2.5 pt-1 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
									</svg>
								</span>
								<span>Name <span class="text-red-600">*</span></span>
							</label>
							<div class="sm:col-span-8">
								<div class="grid grid-cols-2 gap-2.5">
									<div>
										<input
											id="new-customer-billing-first-name"
											type="text"
											required
											maxlength={ORDER_FIELD_LIMITS.first_name}
											bind:value={billingFirstName}
											placeholder="First Name"
											aria-label="New Customer Billing First Name"
											class="block w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_first_name
												? 'border-red-400'
												: 'border-slate-300'}"
										/>
										{#if fieldErrors.billing_first_name}
											<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_first_name}</p>
										{/if}
									</div>
									<div>
										<input
											id="new-customer-billing-last-name"
											type="text"
											required
											maxlength={ORDER_FIELD_LIMITS.last_name}
											bind:value={billingLastName}
											placeholder="Last Name"
											aria-label="New Customer Billing Last Name"
											class="block w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_last_name
												? 'border-red-400'
												: 'border-slate-300'}"
										/>
										{#if fieldErrors.billing_last_name}
											<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_last_name}</p>
										{/if}
									</div>
								</div>
							</div>
						</div>

						<div class="grid items-start gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-billing-phone" class="flex items-center gap-2.5 pt-1 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
									</svg>
								</span>
								<span>Phone <span class="text-red-600">*</span></span>
							</label>
							<div class="sm:col-span-8">
								<input
									id="new-customer-billing-phone"
									type="tel"
									required
									maxlength={ORDER_FIELD_LIMITS.phone}
									bind:value={billingPhone}
									placeholder="Phone number"
									class="block w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_phone
										? 'border-red-400'
										: 'border-slate-300'}"
								/>
								{#if fieldErrors.billing_phone}
									<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_phone}</p>
								{/if}
							</div>
						</div>

						<div class="grid items-start gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-billing-email" class="flex items-center gap-2.5 pt-1 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
									</svg>
								</span>
								<span>Email Address <span class="text-red-600">*</span></span>
							</label>
							<div class="sm:col-span-8">
								<input
									id="new-customer-billing-email"
									type="email"
									required
									maxlength={ORDER_FIELD_LIMITS.email}
									bind:value={billingEmail}
									placeholder="Email address"
									class="block w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_email
										? 'border-red-400'
										: 'border-slate-300'}"
								/>
								{#if fieldErrors.billing_email}
									<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_email}</p>
								{/if}
								{#if emailCheck}
									{#if emailCheck.status === 'checking'}
										<p class="mt-1.5 text-xs text-slate-500">Checking email in Maropost...</p>
									{:else if emailCheck.status === 'error'}
										<p class="mt-1.5 text-xs text-amber-700">{emailCheck.message}</p>
									{:else if emailCheck.result.existsInMaropost || emailCheck.result.existsLocally}
										{@const matches = combineAvailabilityMatches(emailCheck.result)}
										<div
											role="status"
											class="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"
										>
											<p class="font-semibold">
												A customer with this email already exists
												{#if emailCheck.result.existsInMaropost && emailCheck.result.existsLocally}
													in Maropost and locally:
												{:else if emailCheck.result.existsInMaropost}
													in Maropost:
												{:else}
													in local customers:
												{/if}
											</p>
											<ul class="mt-1 space-y-1">
												{#each matches as match (`${match.source}-${match.username}`)}
													<li class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-amber-900">
														<span class="font-medium">{match.displayName}</span>
														<span class="font-mono text-amber-800">@{match.username}</span>
														<span class="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-amber-300">
															{match.source === 'maropost' ? 'Maropost' : 'Local'}
														</span>
														{#if match.localCustomerId}
															<a
																href={`/admin/customers/${match.localCustomerId}`}
																target="_blank"
																rel="noopener noreferrer"
																class="font-semibold underline hover:text-amber-700"
															>
																Open customer
															</a>
														{/if}
													</li>
												{/each}
											</ul>
										</div>
									{:else if emailCheck.result.maropostError}
										<p class="mt-1.5 text-xs text-amber-700">
											Could not check Maropost: {emailCheck.result.maropostError}
										</p>
									{:else}
										<p class="mt-1.5 text-xs text-emerald-700">
											{emailCheck.isMaropostConfigured
												? 'No existing customer with this email in Maropost'
												: 'No existing customer with this email locally'}
										</p>
									{/if}
								{/if}
							</div>
						</div>
					</div>

					<!-- Shipping Address Required Fields -->
					<div class="space-y-4 text-sm lg:pl-8">
						<div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
							<div class="flex items-center gap-2">
								<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
									<path stroke-linecap="round" stroke-linejoin="round" d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12" />
								</svg>
								<span>Shipping Address</span>
							</div>
							<button
								type="button"
								onclick={handleCopyBillingRequiredToShipping}
								class="inline-flex items-center gap-1.5 rounded-lg border border-green-700/35 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-green-900 transition-colors hover:bg-green-50"
							>
								<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
									<path stroke-linecap="round" stroke-linejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75" />
								</svg>
								<span>Copy from Billing</span>
							</button>
						</div>

						<div class="grid items-start gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-shipping-first-name" class="flex items-center gap-2.5 pt-1 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
									</svg>
								</span>
								<span>Name <span class="text-red-600">*</span></span>
							</label>
							<div class="sm:col-span-8">
								<div class="grid grid-cols-2 gap-2.5">
									<div>
										<input
											id="new-customer-shipping-first-name"
											type="text"
											required
											maxlength={ORDER_FIELD_LIMITS.first_name}
											bind:value={shippingFirstName}
											placeholder="First Name"
											aria-label="New Customer Shipping First Name"
											class="block w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.shipping_first_name
												? 'border-red-400'
												: 'border-slate-300'}"
										/>
										{#if fieldErrors.shipping_first_name}
											<p class="mt-1 text-xs text-red-600">{fieldErrors.shipping_first_name}</p>
										{/if}
									</div>
									<div>
										<input
											id="new-customer-shipping-last-name"
											type="text"
											required
											maxlength={ORDER_FIELD_LIMITS.last_name}
											bind:value={shippingLastName}
											placeholder="Last Name"
											aria-label="New Customer Shipping Last Name"
											class="block w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.shipping_last_name
												? 'border-red-400'
												: 'border-slate-300'}"
										/>
										{#if fieldErrors.shipping_last_name}
											<p class="mt-1 text-xs text-red-600">{fieldErrors.shipping_last_name}</p>
										{/if}
									</div>
								</div>
							</div>
						</div>

						<div class="grid items-start gap-2 sm:grid-cols-12 sm:gap-3">
							<label for="new-customer-shipping-phone" class="flex items-center gap-2.5 pt-1 text-xs font-semibold text-slate-800 sm:col-span-4">
								<span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700 ring-1 ring-green-100" aria-hidden="true">
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
										<path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
									</svg>
								</span>
								<span>Phone <span class="text-red-600">*</span></span>
							</label>
							<div class="sm:col-span-8">
								<input
									id="new-customer-shipping-phone"
									type="tel"
									required
									maxlength={ORDER_FIELD_LIMITS.phone}
									bind:value={shippingPhone}
									placeholder="Phone number"
									class="block w-full rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.shipping_phone
										? 'border-red-400'
										: 'border-slate-300'}"
								/>
								{#if fieldErrors.shipping_phone}
									<p class="mt-1 text-xs text-red-600">{fieldErrors.shipping_phone}</p>
								{/if}
							</div>
						</div>
					</div>
				</div>

				<!-- Account Credentials: Username & Password -->
				<div class="mt-6 border-t border-slate-200 pt-6">
					<div class="mb-4 flex items-center gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
						<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
							<path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
						</svg>
						<span>Account Credentials</span>
					</div>

					<div class="grid gap-6 lg:grid-cols-2 lg:divide-x lg:divide-slate-200">
						<!-- Left Column: Username -->
						<div class="text-sm lg:pr-8">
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
											maxlength={MAROPOST_USERNAME_MAX_LENGTH}
											bind:value={newCustomerUsername}
											oninput={() => (usernameManuallyEdited = true)}
											placeholder="e.g. jandoe4821"
											autocomplete="off"
											class="block min-w-0 flex-1 rounded-xl border bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.new_customer_username ||
											isUsernameTooLong ||
											usernameHasSpaces ||
											isUsernameTaken
												? 'border-red-400'
												: 'border-slate-300'}"
										/>
										<button
											type="button"
											onclick={handleGenerateUsername}
											title="Generate username"
											aria-label="Generate username"
											class="inline-flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:bg-green-50 hover:text-green-700"
										>
											<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
												<path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
											</svg>
										</button>
									</div>
									<p class="mt-1 text-xs {isUsernameTooLong ? 'text-red-600' : 'text-slate-500'}">
										{formatRemaining(MAROPOST_USERNAME_MAX_LENGTH, newCustomerUsername)}
									</p>
									{#if usernameHasSpaces && !fieldErrors.new_customer_username}
										<p class="mt-1 text-xs text-red-600">Username cannot contain spaces.</p>
									{/if}
									{#if fieldErrors.new_customer_username}
										<p class="mt-1 text-xs text-red-600">{fieldErrors.new_customer_username}</p>
									{/if}
									{#if usernameCheck}
										{#if usernameCheck.status === 'checking'}
											<p class="mt-1.5 text-xs text-slate-500">Checking username in Maropost...</p>
										{:else if usernameCheck.status === 'error'}
											<p class="mt-1.5 text-xs text-amber-700">{usernameCheck.message}</p>
										{:else if usernameCheck.result.existsInMaropost || usernameCheck.result.existsLocally}
											{@const matches = combineAvailabilityMatches(usernameCheck.result)}
											<div
												role="alert"
												class="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
											>
												<div class="flex flex-wrap items-center justify-between gap-2">
													<p class="font-semibold">
														Username already exists
														{#if usernameCheck.result.existsInMaropost && usernameCheck.result.existsLocally}
															in Maropost and locally.
														{:else if usernameCheck.result.existsInMaropost}
															in Maropost.
														{:else}
															in local customers.
														{/if}
													</p>
													<button
														type="button"
														onclick={handleGenerateUsername}
														class="rounded border border-red-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-100"
													>
														Generate another
													</button>
												</div>
												<ul class="mt-1 space-y-1">
													{#each matches as match (`${match.source}-${match.username}`)}
														<li class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-red-700">
															<span class="font-medium">{match.displayName}</span>
															<span class="font-mono text-red-900">@{match.username}</span>
															{#if match.email}
																<span>· {match.email}</span>
															{/if}
															<span class="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-red-300">
																{match.source === 'maropost' ? 'Maropost' : 'Local'}
															</span>
															{#if match.localCustomerId}
																<a
																	href={`/admin/customers/${match.localCustomerId}`}
																	target="_blank"
																	rel="noopener noreferrer"
																	class="font-semibold underline hover:text-red-900"
																>
																	Open customer
																</a>
															{/if}
														</li>
													{/each}
												</ul>
											</div>
										{:else if usernameCheck.result.maropostError}
											<p class="mt-1.5 text-xs text-amber-700">
												Could not check Maropost: {usernameCheck.result.maropostError}
											</p>
										{:else}
											<p class="mt-1.5 text-xs text-emerald-700">
												{usernameCheck.isMaropostConfigured
													? 'Available in Maropost'
													: 'Available locally'}
											</p>
										{/if}
									{/if}
								</div>
							</div>
						</div>

						<!-- Right Column: Password -->
						<div class="text-sm lg:pl-8">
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
						</div>
					</div>
				</div>

				<div class="mt-6 flex items-center gap-2.5 rounded-xl border border-green-100 bg-green-50/90 px-4 py-3 text-xs text-green-950">
					<svg class="h-4.5 w-4.5 shrink-0 text-green-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
					</svg>
					<p>
						Required billing and shipping contact fields stay synced with Address Details below.
						Company, Fax, and street address fields from Address Details will also be saved to this
						new customer when you save the order.
					</p>
				</div>
			</div>
		</div>
	{/if}
</section>
