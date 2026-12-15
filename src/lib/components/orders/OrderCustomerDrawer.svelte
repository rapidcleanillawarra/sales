<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import {
		combineAvailabilityMatches,
		type CustomerAvailabilityResult,
		type CustomerFieldAvailability
	} from '#lib/customers/availability.ts';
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
		AU_STATE_OPTIONS,
		COUNTRY_OPTIONS,
		DOCUMENT_TEMPLATE_OPTIONS,
		ORDER_FIELD_LIMITS,
		ORDER_TYPE_OPTIONS,
		SALES_CHANNEL_OPTIONS,
		type CustomerSearchOption,
		type CustomerShippingAddressOption,
		type OrderType
	} from '#lib/orders/constants.ts';
	import { countCustomerAddressFieldErrors } from '#lib/orders/customer-drawer.ts';

	interface Props {
		open?: boolean;
		readOnly?: boolean;
		escapeDisabled?: boolean;
		selectedCustomer: CustomerSearchOption | null;
		customerId: number | null;
		creatingNewCustomer: boolean;
		newCustomerUsername: string;
		newCustomerPassword: string;
		newCustomerUsernameTaken?: boolean;
		newCustomerUsernameChecking?: boolean;
		shippingAddressId: number | null;
		shippingAddresses: CustomerShippingAddressOption[];
		salesChannel: string;
		orderType: OrderType;
		docTemplate: string;
		billingFirstName: string;
		billingLastName: string;
		billingCompany: string;
		billingStreetAddress: string;
		billingStreetAddress2: string;
		billingCountry: string;
		billingPostalCode: string;
		billingSuburbCity: string;
		billingState: string;
		billingPhone: string;
		billingFax: string;
		billingEmail: string;
		saveToAccount: boolean;
		purchaseOrderNumber: string;
		dateRequired: string;
		shippingFirstName: string;
		shippingLastName: string;
		shippingCompany: string;
		shippingStreetAddress: string;
		shippingStreetAddress2: string;
		shippingCountry: string;
		shippingPostalCode: string;
		shippingSuburbCity: string;
		shippingState: string;
		shippingPhone: string;
		shippingFax: string;
		saveToAddressBook: boolean;
		taxReference: string;
		fieldErrors?: Record<string, string>;
		onCancelCreateNew: () => void;
		onSelectAddressBook: (addressId: number | null) => void;
		onCopyBillingToShipping: () => void;
	}

	let {
		open = $bindable(false),
		readOnly = false,
		escapeDisabled = false,
		selectedCustomer,
		customerId,
		creatingNewCustomer,
		newCustomerUsername = $bindable(),
		newCustomerPassword = $bindable(),
		newCustomerUsernameTaken = $bindable(false),
		newCustomerUsernameChecking = $bindable(false),
		shippingAddressId = $bindable(),
		shippingAddresses,
		salesChannel = $bindable(),
		orderType = $bindable(),
		docTemplate = $bindable(),
		billingFirstName = $bindable(),
		billingLastName = $bindable(),
		billingCompany = $bindable(),
		billingStreetAddress = $bindable(),
		billingStreetAddress2 = $bindable(),
		billingCountry = $bindable(),
		billingPostalCode = $bindable(),
		billingSuburbCity = $bindable(),
		billingState = $bindable(),
		billingPhone = $bindable(),
		billingFax = $bindable(),
		billingEmail = $bindable(),
		saveToAccount = $bindable(),
		purchaseOrderNumber = $bindable(),
		dateRequired = $bindable(),
		shippingFirstName = $bindable(),
		shippingLastName = $bindable(),
		shippingCompany = $bindable(),
		shippingStreetAddress = $bindable(),
		shippingStreetAddress2 = $bindable(),
		shippingCountry = $bindable(),
		shippingPostalCode = $bindable(),
		shippingSuburbCity = $bindable(),
		shippingState = $bindable(),
		shippingPhone = $bindable(),
		shippingFax = $bindable(),
		saveToAddressBook = $bindable(),
		taxReference = $bindable(),
		fieldErrors = {},
		onCancelCreateNew,
		onSelectAddressBook,
		onCopyBillingToShipping
	}: Props = $props();

	let drawerBodyEl: HTMLDivElement | undefined = $state();
	let showPassword = $state(false);
	let passwordCopied = $state(false);
	let usernameManuallyEdited = $state(false);
	let usernameSuffix = $state('');
	let prevCreatingNewCustomer = false;
	let prevOpen = false;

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
	const drawerErrorCount = $derived(countCustomerAddressFieldErrors(fieldErrors));

	const salesChannelOptions = $derived(
		SALES_CHANNEL_OPTIONS.includes(salesChannel as (typeof SALES_CHANNEL_OPTIONS)[number])
			? [...SALES_CHANNEL_OPTIONS]
			: [salesChannel, ...SALES_CHANNEL_OPTIONS]
	);

	const docTemplateOptions = $derived(
		DOCUMENT_TEMPLATE_OPTIONS.includes(docTemplate as (typeof DOCUMENT_TEMPLATE_OPTIONS)[number])
			? [...DOCUMENT_TEMPLATE_OPTIONS]
			: [docTemplate, ...DOCUMENT_TEMPLATE_OPTIONS]
	);

	const billingCountryOptions = $derived(
		COUNTRY_OPTIONS.includes(billingCountry as (typeof COUNTRY_OPTIONS)[number])
			? [...COUNTRY_OPTIONS]
			: [billingCountry, ...COUNTRY_OPTIONS]
	);

	const shippingCountryOptions = $derived(
		COUNTRY_OPTIONS.includes(shippingCountry as (typeof COUNTRY_OPTIONS)[number])
			? [...COUNTRY_OPTIONS]
			: [shippingCountry, ...COUNTRY_OPTIONS]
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

	$effect(() => {
		if (!open) return;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			document.body.style.overflow = previousOverflow;
		};
	});

	$effect(() => {
		if (open && !prevOpen && creatingNewCustomer && drawerErrorCount === 0) {
			void tick().then(() => {
				if (drawerBodyEl) {
					drawerBodyEl.scrollTop = 0;
				}
			});
		}
		prevOpen = open;
	});

	export async function focusFirstInvalidOrError() {
		await tick();
		if (!drawerBodyEl) return;
		const target = drawerBodyEl.querySelector<HTMLElement>(
			'input.border-red-400, select.border-red-400, input:invalid, select:invalid, .border-red-400, [role="alert"]'
		);
		if (!target) return;
		target.scrollIntoView({ behavior: 'smooth', block: 'center' });
		if (
			target instanceof HTMLInputElement ||
			target instanceof HTMLSelectElement ||
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLButtonElement
		) {
			target.focus({ preventScroll: true });
		}
	}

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

	function handleAddressBookChange(e: Event) {
		const raw = (e.currentTarget as HTMLSelectElement).value;
		const parsed = raw ? Number.parseInt(raw, 10) : null;
		onSelectAddressBook(parsed && Number.isInteger(parsed) ? parsed : null);
	}

	function closeDrawer() {
		open = false;
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && open && !escapeDisabled) {
			e.preventDefault();
			closeDrawer();
		}
	}}
/>

{#if open}
	<div class="fixed inset-0 z-50 overflow-hidden">
		<button
			type="button"
			aria-label="Close customer and address drawer"
			onclick={closeDrawer}
			transition:fade={{ duration: 150 }}
			class="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="customer-address-drawer-title"
			transition:fly={{ x: 520, duration: 220, opacity: 1 }}
			class="fixed inset-y-0 right-0 z-10 flex w-full max-w-3xl flex-col border-l border-slate-200 bg-white shadow-2xl"
		>
			<!-- Drawer Header -->
			<div class="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
				<div class="min-w-0">
					<div class="flex flex-wrap items-center gap-2">
						<h2 id="customer-address-drawer-title" class="text-base font-semibold text-slate-900">
							{creatingNewCustomer
								? 'New Customer & Address Details'
								: 'Customer & Address Details'}
						</h2>
						{#if creatingNewCustomer}
							<span class="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-600/20 ring-inset">
								Creating New Account
							</span>
						{:else if selectedCustomer}
							<span class="inline-flex items-center rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-medium text-green-800 ring-1 ring-green-200 ring-inset">
								{formatCustomerDisplayName(selectedCustomer)} (@{selectedCustomer.username})
							</span>
						{/if}
						{#if readOnly}
							<span class="inline-flex items-center rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700 ring-1 ring-sky-600/20 ring-inset">
								Read-Only
							</span>
						{/if}
					</div>
					<p class="mt-1 text-xs text-slate-500">
						{#if readOnly}
							Order is Under Review and locked for editing. You can inspect customer and address details below.
						{:else if creatingNewCustomer}
							Enter billing &amp; shipping details and review the auto-filled account credentials below. Everything saves together when you save the order.
						{:else}
							Edit order metadata, billing address, and shipping address details. Changes save when you save the order.
						{/if}
					</p>
				</div>

				<button
					type="button"
					onclick={closeDrawer}
					aria-label="Close drawer"
					class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700"
				>
					<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
					</svg>
				</button>
			</div>

			<!-- Drawer Scrollable Body -->
			<div bind:this={drawerBodyEl} class="flex-1 space-y-5 overflow-y-auto bg-slate-50/70 p-5">
				<fieldset disabled={readOnly} class="space-y-5">
					<!-- Card 1: Billing Address & Order Metadata -->
					<section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
						<div class="flex flex-wrap items-center justify-between gap-2 border-b border-green-200/70 bg-green-100/75 px-4 py-3 sm:px-5">
							<div class="flex items-center gap-2">
								<svg class="h-4.5 w-4.5 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
									<path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
								</svg>
								<h3 class="text-sm font-bold text-green-950">Billing Address</h3>
							</div>

							<span class="inline-flex items-center rounded-full bg-green-200/70 px-2.5 py-0.5 text-[11px] font-semibold text-green-900">
								Invoice / Accounts
							</span>
						</div>

						<div class="space-y-4 p-4 text-sm sm:p-5">
							<!-- Channel / Order Type / Template -->
							<div class="space-y-2.5">
								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="order-sales-channel" class="text-xs font-semibold text-slate-700">
										Sales Channel
									</label>
									<div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] sm:items-center sm:gap-2.5">
										<select
											id="order-sales-channel"
											name="sales_channel"
											bind:value={salesChannel}
											class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										>
											{#each salesChannelOptions as option (option)}
												<option value={option}>{option}</option>
											{/each}
										</select>
										<label for="order-type" class="text-xs font-semibold text-slate-700 sm:text-right">
											Order Type
										</label>
										<select
											id="order-type"
											name="order_type"
											bind:value={orderType}
											class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										>
											{#each ORDER_TYPE_OPTIONS as option (option)}
												<option value={option}>{option}</option>
											{/each}
										</select>
									</div>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="order-doc-template" class="text-xs font-semibold text-slate-700">
										Doc Template
									</label>
									<select
										id="order-doc-template"
										name="doc_template"
										bind:value={docTemplate}
										class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
									>
										{#each docTemplateOptions as option (option)}
											<option value={option}>{option}</option>
										{/each}
									</select>
								</div>
							</div>

							<!-- Subsection: Customer Details -->
							<div class="space-y-3">
								<div class="flex items-center gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
									<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0z" />
									</svg>
									<span>Customer Details</span>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="billing-first-name" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Name <span class="text-red-600">*</span>
									</label>
									<div class="grid grid-cols-2 gap-2.5">
										<div>
											<input
												id="billing-first-name"
												name="billing_first_name"
												type="text"
												required
												maxlength={ORDER_FIELD_LIMITS.first_name}
												bind:value={billingFirstName}
												placeholder="First Name"
												aria-label="Billing First Name"
												class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_first_name
													? 'border-red-400'
													: 'border-slate-300'}"
											/>
											{#if fieldErrors.billing_first_name}
												<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_first_name}</p>
											{/if}
										</div>
										<div>
											<input
												id="billing-last-name"
												name="billing_last_name"
												type="text"
												required
												maxlength={ORDER_FIELD_LIMITS.last_name}
												bind:value={billingLastName}
												placeholder="Last Name"
												aria-label="Billing Last Name"
												class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_last_name
													? 'border-red-400'
													: 'border-slate-300'}"
											/>
											{#if fieldErrors.billing_last_name}
												<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_last_name}</p>
											{/if}
										</div>
									</div>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="billing-company" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Company
									</label>
									<div>
										<input
											id="billing-company"
											name="billing_company"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.company}
											bind:value={billingCompany}
											placeholder="Company name"
											class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_company
												? 'border-red-400'
												: 'border-slate-300'}"
										/>
										{#if fieldErrors.billing_company}
											<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_company}</p>
										{/if}
									</div>
								</div>
							</div>

							<!-- Subsection: Address -->
							<div class="space-y-3">
								<div class="flex items-center gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
									<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
										<path stroke-linecap="round" stroke-linejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
									</svg>
									<span>Address</span>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="billing-street-1" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Address
									</label>
									<div class="space-y-2">
										<input
											id="billing-street-1"
											name="billing_street_address"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.street_address}
											bind:value={billingStreetAddress}
											placeholder="Street address"
											aria-label="Billing Street Address"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
										<input
											id="billing-street-2"
											name="billing_street_address_2"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.street_address_2}
											bind:value={billingStreetAddress2}
											placeholder="Apartment, suite, unit, etc."
											aria-label="Billing Street Address Line 2"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
									</div>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="billing-country" class="text-xs font-semibold text-slate-700">
										Country
									</label>
									<div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] sm:items-center sm:gap-2.5">
										<select
											id="billing-country"
											name="billing_country"
											bind:value={billingCountry}
											class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										>
											{#each billingCountryOptions as option (option)}
												<option value={option}>{option}</option>
											{/each}
										</select>
										<label for="billing-postal-code" class="text-xs font-semibold text-slate-700 sm:text-right">
											Post Code
										</label>
										<input
											id="billing-postal-code"
											name="billing_postal_code"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.postal_code}
											bind:value={billingPostalCode}
											placeholder="Post Code"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
									</div>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="billing-city" class="text-xs font-semibold text-slate-700">
										Suburb
									</label>
									<div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] sm:items-center sm:gap-2.5">
										<input
											id="billing-city"
											name="billing_suburb_city"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.suburb_city}
											bind:value={billingSuburbCity}
											placeholder="Suburb / City"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
										<label for="billing-state" class="text-xs font-semibold text-slate-700 sm:text-right">
											State
										</label>
										{#if billingCountry === 'Australia'}
											<select
												id="billing-state"
												name="billing_state"
												bind:value={billingState}
												class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
											>
												<option value="">Select State</option>
												{#each AU_STATE_OPTIONS as stateOption (stateOption)}
													<option value={stateOption}>{stateOption}</option>
												{/each}
											</select>
										{:else}
											<input
												id="billing-state"
												name="billing_state"
												type="text"
												maxlength={ORDER_FIELD_LIMITS.state}
												bind:value={billingState}
												placeholder="State / Region"
												class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
											/>
										{/if}
									</div>
								</div>
							</div>

							<!-- Subsection: Contact & Account -->
							<div class="space-y-3">
								<div class="flex items-center gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
									<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
									</svg>
									<span>Contact &amp; Account</span>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="billing-phone" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Phone <span class="text-red-600">*</span>
									</label>
									<div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] sm:items-start sm:gap-2.5">
										<div>
											<input
												id="billing-phone"
												name="billing_phone"
												type="tel"
												required
												maxlength={ORDER_FIELD_LIMITS.phone}
												bind:value={billingPhone}
												placeholder="Phone number"
												class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_phone
													? 'border-red-400'
													: 'border-slate-300'}"
											/>
											{#if fieldErrors.billing_phone}
												<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_phone}</p>
											{/if}
										</div>
										<label for="billing-fax" class="text-xs font-semibold text-slate-700 sm:pt-2 sm:text-right">
											Fax
										</label>
										<input
											id="billing-fax"
											name="billing_fax"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.fax}
											bind:value={billingFax}
											placeholder="Fax number"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
									</div>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="billing-email" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Email Address <span class="text-red-600">*</span>
									</label>
									<div>
										<div class="relative">
											{#if billingEmail.trim()}
												<a
													href={`mailto:${billingEmail.trim()}`}
													title="Send email"
													aria-label="Send email to billing address"
													class="absolute inset-y-0 left-2.5 inline-flex items-center text-green-700 hover:text-green-900"
												>
													<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
														<path stroke-linecap="round" stroke-linejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
													</svg>
												</a>
											{:else}
												<span
													aria-hidden="true"
													class="pointer-events-none absolute inset-y-0 left-2.5 inline-flex items-center text-slate-400"
												>
													<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
														<path stroke-linecap="round" stroke-linejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
													</svg>
												</span>
											{/if}
											<input
												id="billing-email"
												name="billing_email"
												type="email"
												required
												maxlength={ORDER_FIELD_LIMITS.email}
												bind:value={billingEmail}
												placeholder="Email address"
												class="block w-full rounded-lg border bg-white py-1.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.billing_email
													? 'border-red-400'
													: 'border-slate-300'}"
											/>
										</div>
										{#if fieldErrors.billing_email}
											<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_email}</p>
										{/if}
										{#if creatingNewCustomer && emailCheck}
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

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="save-to-account" class="text-xs font-semibold text-slate-700">
										Save to Account
									</label>
									<div class="flex items-center gap-2">
										{#if creatingNewCustomer}
											<span
												class="inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded bg-green-600 text-white"
												aria-hidden="true"
											>
												<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
													<path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
												</svg>
											</span>
											<span class="text-xs text-slate-600">Automatically saved with new customer</span>
										{:else}
											<input
												id="save-to-account"
												name="save_to_account"
												type="checkbox"
												bind:checked={saveToAccount}
												disabled={!customerId}
												class="h-4.5 w-4.5 rounded border-slate-300 text-green-600 accent-green-600 focus:ring-green-600 disabled:opacity-50"
											/>
											{#if !customerId}
												<span class="text-xs text-slate-400">Select a customer to enable</span>
											{/if}
										{/if}
									</div>
								</div>
							</div>
						</div>
					</section>

					<!-- Card 2: Shipping Address -->
					<section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
						<div class="flex flex-wrap items-center justify-between gap-2 border-b border-green-200/70 bg-green-100/75 px-4 py-2.5 sm:px-5">
							<div class="flex items-center gap-2">
								<svg class="h-4.5 w-4.5 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
									<path stroke-linecap="round" stroke-linejoin="round" d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12" />
								</svg>
								<h3 class="text-sm font-bold text-green-950">Shipping Address</h3>
							</div>

							<button
								type="button"
								onclick={onCopyBillingToShipping}
								class="inline-flex items-center gap-1.5 rounded-lg border border-green-700/35 bg-white px-2.5 py-1 text-xs font-semibold text-green-900 transition-colors hover:bg-green-50"
							>
								<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
									<path stroke-linecap="round" stroke-linejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75" />
								</svg>
								<span>Copy from Billing</span>
							</button>
						</div>

						<div class="space-y-4 p-4 text-sm sm:p-5">
							<!-- Address Book / PO # / Date Required -->
							<div class="space-y-2.5">
								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="shipping-address-book" class="text-xs font-semibold text-slate-700">
										Address Book
									</label>
									<select
										id="shipping-address-book"
										value={shippingAddressId ? String(shippingAddressId) : ''}
										onchange={handleAddressBookChange}
										disabled={shippingAddresses.length === 0}
										class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
									>
										<option value="">--- Select Address ---</option>
										{#each shippingAddresses as addr (addr.id)}
											<option value={String(addr.id)}>
												{addr.title} — {addr.contact_name}
												{addr.suburb_city ? ` (${addr.suburb_city})` : ''}
											</option>
										{/each}
									</select>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="purchase-order-number" class="text-xs font-semibold text-slate-700">
										Purchase Order #
									</label>
									<input
										id="purchase-order-number"
										name="purchase_order_number"
										type="text"
										maxlength={ORDER_FIELD_LIMITS.purchase_order_number}
										bind:value={purchaseOrderNumber}
										placeholder="Purchase order number"
										class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
									/>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="date-required" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Date Required
									</label>
									<div>
										<input
											id="date-required"
											name="date_required"
											type="date"
											bind:value={dateRequired}
											class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.date_required
												? 'border-red-400'
												: 'border-slate-300'}"
										/>
										{#if fieldErrors.date_required}
											<p class="mt-1 text-xs text-red-600">{fieldErrors.date_required}</p>
										{/if}
									</div>
								</div>
							</div>

							<!-- Subsection: Recipient Details -->
							<div class="space-y-3">
								<div class="flex items-center gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
									<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
									</svg>
									<span>Recipient Details</span>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="shipping-first-name" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Name <span class="text-red-600">*</span>
									</label>
									<div class="grid grid-cols-2 gap-2.5">
										<div>
											<input
												id="shipping-first-name"
												name="shipping_first_name"
												type="text"
												required
												maxlength={ORDER_FIELD_LIMITS.first_name}
												bind:value={shippingFirstName}
												placeholder="First Name"
												aria-label="Shipping First Name"
												class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.shipping_first_name
													? 'border-red-400'
													: 'border-slate-300'}"
											/>
											{#if fieldErrors.shipping_first_name}
												<p class="mt-1 text-xs text-red-600">{fieldErrors.shipping_first_name}</p>
											{/if}
										</div>
										<div>
											<input
												id="shipping-last-name"
												name="shipping_last_name"
												type="text"
												required
												maxlength={ORDER_FIELD_LIMITS.last_name}
												bind:value={shippingLastName}
												placeholder="Last Name"
												aria-label="Shipping Last Name"
												class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.shipping_last_name
													? 'border-red-400'
													: 'border-slate-300'}"
											/>
											{#if fieldErrors.shipping_last_name}
												<p class="mt-1 text-xs text-red-600">{fieldErrors.shipping_last_name}</p>
											{/if}
										</div>
									</div>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="shipping-company" class="text-xs font-semibold text-slate-700">
										Company
									</label>
									<input
										id="shipping-company"
										name="shipping_company"
										type="text"
										maxlength={ORDER_FIELD_LIMITS.company}
										bind:value={shippingCompany}
										placeholder="Company name"
										class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
									/>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="shipping-phone" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Phone <span class="text-red-600">*</span>
									</label>
									<div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] sm:items-start sm:gap-2.5">
										<div>
											<input
												id="shipping-phone"
												name="shipping_phone"
												type="tel"
												required
												maxlength={ORDER_FIELD_LIMITS.phone}
												bind:value={shippingPhone}
												placeholder="Phone number"
												class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.shipping_phone
													? 'border-red-400'
													: 'border-slate-300'}"
											/>
											{#if fieldErrors.shipping_phone}
												<p class="mt-1 text-xs text-red-600">{fieldErrors.shipping_phone}</p>
											{/if}
										</div>
										<label for="shipping-fax" class="text-xs font-semibold text-slate-700 sm:pt-2 sm:text-right">
											Fax
										</label>
										<input
											id="shipping-fax"
											name="shipping_fax"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.fax}
											bind:value={shippingFax}
											placeholder="Fax number"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
									</div>
								</div>
							</div>

							<!-- Subsection: Address -->
							<div class="space-y-3">
								<div class="flex items-center gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
									<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
										<path stroke-linecap="round" stroke-linejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
									</svg>
									<span>Address</span>
								</div>

								<div class="grid items-start gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="shipping-street-1" class="text-xs font-semibold text-slate-700 sm:pt-2">
										Address
									</label>
									<div class="space-y-2">
										<input
											id="shipping-street-1"
											name="shipping_street_address"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.street_address}
											bind:value={shippingStreetAddress}
											placeholder="Street address"
											aria-label="Shipping Street Address"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
										<input
											id="shipping-street-2"
											name="shipping_street_address_2"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.street_address_2}
											bind:value={shippingStreetAddress2}
											placeholder="Apartment, suite, unit, etc."
											aria-label="Shipping Street Address Line 2"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
									</div>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="shipping-country" class="text-xs font-semibold text-slate-700">
										Country
									</label>
									<div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] sm:items-center sm:gap-2.5">
										<select
											id="shipping-country"
											name="shipping_country"
											bind:value={shippingCountry}
											class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										>
											{#each shippingCountryOptions as option (option)}
												<option value={option}>{option}</option>
											{/each}
										</select>
										<label for="shipping-postal-code" class="text-xs font-semibold text-slate-700 sm:text-right">
											Post Code
										</label>
										<input
											id="shipping-postal-code"
											name="shipping_postal_code"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.postal_code}
											bind:value={shippingPostalCode}
											placeholder="Post Code"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
									</div>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="shipping-city" class="text-xs font-semibold text-slate-700">
										Suburb
									</label>
									<div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] sm:items-center sm:gap-2.5">
										<input
											id="shipping-city"
											name="shipping_suburb_city"
											type="text"
											maxlength={ORDER_FIELD_LIMITS.suburb_city}
											bind:value={shippingSuburbCity}
											placeholder="Suburb / City"
											class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
										/>
										<label for="shipping-state" class="text-xs font-semibold text-slate-700 sm:text-right">
											State
										</label>
										{#if shippingCountry === 'Australia'}
											<select
												id="shipping-state"
												name="shipping_state"
												bind:value={shippingState}
												class="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
											>
												<option value="">Select State</option>
												{#each AU_STATE_OPTIONS as stateOption (stateOption)}
													<option value={stateOption}>{stateOption}</option>
												{/each}
											</select>
										{:else}
											<input
												id="shipping-state"
												name="shipping_state"
												type="text"
												maxlength={ORDER_FIELD_LIMITS.state}
												bind:value={shippingState}
												placeholder="State / Region"
												class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
											/>
										{/if}
									</div>
								</div>
							</div>

							<!-- Subsection: Additional -->
							<div class="space-y-3">
								<div class="flex items-center gap-2 rounded-lg bg-green-100/70 px-3 py-1.5 text-xs font-bold text-green-950">
									<svg class="h-4 w-4 text-green-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H8.25m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H12m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z" />
									</svg>
									<span>Additional</span>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="save-to-address-book" class="text-xs font-semibold text-slate-700">
										Save to Address Book
									</label>
									<div class="flex items-center gap-2">
										<input
											id="save-to-address-book"
											name="save_to_address_book"
											type="checkbox"
											bind:checked={saveToAddressBook}
											disabled={!customerId && !creatingNewCustomer}
											class="h-4.5 w-4.5 rounded border-slate-300 text-green-600 accent-green-600 focus:ring-green-600 disabled:opacity-50"
										/>
										<span class="text-xs {customerId || creatingNewCustomer ? 'text-slate-600' : 'text-slate-400'}">
											{customerId || creatingNewCustomer
												? 'Save this shipping address for future use'
												: 'Select or create a customer to enable'}
										</span>
									</div>
								</div>

								<div class="grid items-center gap-1.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
									<label for="tax-reference" class="text-xs font-semibold text-slate-700">
										Tax Reference
									</label>
									<input
										id="tax-reference"
										name="tax_reference"
										type="text"
										maxlength={ORDER_FIELD_LIMITS.tax_reference}
										bind:value={taxReference}
										placeholder="Tax reference (optional)"
										class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none"
									/>
								</div>
							</div>
						</div>
					</section>

					{#if creatingNewCustomer}
						<!-- Card 3: New Customer Account Credentials -->
						<section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
							<div class="flex flex-wrap items-center justify-between gap-3 border-b border-green-100 bg-green-50/90 px-4 py-3 sm:px-5">
								<div class="flex items-center gap-3">
									<div
										class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-green-600 text-white shadow-2xs"
										aria-hidden="true"
									>
										<svg class="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
											<path
												stroke-linecap="round"
												stroke-linejoin="round"
												d="M19 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zM4 19.235v-.11a6.375 6.375 0 0112.75 0v.109A12.318 12.318 0 0110.374 21c-2.331 0-4.512-.645-6.374-1.766z"
											/>
										</svg>
									</div>
									<div>
										<h3 class="text-sm font-bold text-green-950">New Customer Account</h3>
										<p class="text-xs text-slate-600">
											Username and password for the new customer profile.
										</p>
									</div>
								</div>
							</div>

							<div class="space-y-4 p-4 sm:p-5">
								<input type="hidden" name="new_customer_is_active" value="true" />

								<div class="grid gap-4 sm:grid-cols-2">
									<!-- Username -->
									<div class="space-y-1.5 text-sm">
										<label for="new-customer-username" class="block text-xs font-semibold text-slate-800">
											Username <span class="text-red-600">*</span>
										</label>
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
												class="block min-w-0 flex-1 rounded-xl border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.new_customer_username ||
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
										<p class="text-xs {isUsernameTooLong ? 'text-red-600' : 'text-slate-500'}">
											{formatRemaining(MAROPOST_USERNAME_MAX_LENGTH, newCustomerUsername)}
										</p>
										{#if usernameHasSpaces && !fieldErrors.new_customer_username}
											<p class="text-xs text-red-600">Username cannot contain spaces.</p>
										{/if}
										{#if fieldErrors.new_customer_username}
											<p class="text-xs text-red-600">{fieldErrors.new_customer_username}</p>
										{/if}
										{#if usernameCheck}
											{#if usernameCheck.status === 'checking'}
												<p class="text-xs text-slate-500">Checking username in Maropost...</p>
											{:else if usernameCheck.status === 'error'}
												<p class="text-xs text-amber-700">{usernameCheck.message}</p>
											{:else if usernameCheck.result.existsInMaropost || usernameCheck.result.existsLocally}
												{@const matches = combineAvailabilityMatches(usernameCheck.result)}
												<div
													role="alert"
													class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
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
												<p class="text-xs text-amber-700">
													Could not check Maropost: {usernameCheck.result.maropostError}
												</p>
											{:else}
												<p class="text-xs text-emerald-700">
													{usernameCheck.isMaropostConfigured
														? 'Available in Maropost'
														: 'Available locally'}
												</p>
											{/if}
										{/if}
									</div>

									<!-- Password -->
									<div class="space-y-1.5 text-sm">
										<label for="new-customer-password" class="block text-xs font-semibold text-slate-800">
											Password <span class="text-red-600">*</span>
										</label>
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
													class="block min-w-0 flex-1 rounded-xl border bg-white py-2 pr-10 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:ring-2 focus:ring-green-600/15 focus:outline-none {fieldErrors.new_customer_password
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
											<p class="text-xs text-red-600">{fieldErrors.new_customer_password}</p>
										{/if}
									</div>
								</div>

								<div class="flex items-center gap-2.5 rounded-xl border border-green-100 bg-green-50/90 px-3.5 py-2.5 text-xs text-green-950">
									<svg class="h-4 w-4 shrink-0 text-green-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
									</svg>
									<p>
										Billing &amp; shipping details above (name, phone, email, company, fax, and addresses) will be saved to this new customer when you save the order.
									</p>
								</div>
							</div>
						</section>
					{/if}
				</fieldset>
			</div>

			<!-- Sticky Drawer Footer -->
			<div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5">
				<p class="text-xs {drawerErrorCount > 0 ? 'font-medium text-red-600' : 'text-slate-500'}">
					{#if readOnly}
						Read-only view while order is Under Review.
					{:else if drawerErrorCount > 0}
						Please review {drawerErrorCount} {drawerErrorCount === 1 ? 'highlighted field' : 'highlighted fields'} above.
					{:else}
						Changes stay staged and are saved when you save the order.
					{/if}
				</p>

				<div class="flex flex-wrap items-center gap-2">
					{#if creatingNewCustomer && !readOnly}
						<button
							type="button"
							onclick={onCancelCreateNew}
							class="inline-flex min-h-9.5 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
						>
							<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
								<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
							</svg>
							<span>Cancel New Customer</span>
						</button>
					{/if}

					<button
						type="button"
						onclick={closeDrawer}
						class="inline-flex min-h-9.5 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
					>
						{readOnly ? 'Close' : 'Done'}
					</button>
				</div>
			</div>
		</div>
	</div>
{:else}
	<!-- Hidden mirrors keep drawer fields in FormData when the drawer is closed -->
	<input type="hidden" name="sales_channel" value={salesChannel} />
	<input type="hidden" name="order_type" value={orderType} />
	<input type="hidden" name="doc_template" value={docTemplate} />
	<input type="hidden" name="billing_first_name" value={billingFirstName} />
	<input type="hidden" name="billing_last_name" value={billingLastName} />
	<input type="hidden" name="billing_company" value={billingCompany} />
	<input type="hidden" name="billing_street_address" value={billingStreetAddress} />
	<input type="hidden" name="billing_street_address_2" value={billingStreetAddress2} />
	<input type="hidden" name="billing_country" value={billingCountry} />
	<input type="hidden" name="billing_postal_code" value={billingPostalCode} />
	<input type="hidden" name="billing_suburb_city" value={billingSuburbCity} />
	<input type="hidden" name="billing_state" value={billingState} />
	<input type="hidden" name="billing_phone" value={billingPhone} />
	<input type="hidden" name="billing_fax" value={billingFax} />
	<input type="hidden" name="billing_email" value={billingEmail} />
	{#if saveToAccount && !creatingNewCustomer}
		<input type="hidden" name="save_to_account" value="true" />
	{/if}
	<input type="hidden" name="purchase_order_number" value={purchaseOrderNumber} />
	<input type="hidden" name="date_required" value={dateRequired} />
	<input type="hidden" name="shipping_first_name" value={shippingFirstName} />
	<input type="hidden" name="shipping_last_name" value={shippingLastName} />
	<input type="hidden" name="shipping_company" value={shippingCompany} />
	<input type="hidden" name="shipping_street_address" value={shippingStreetAddress} />
	<input type="hidden" name="shipping_street_address_2" value={shippingStreetAddress2} />
	<input type="hidden" name="shipping_country" value={shippingCountry} />
	<input type="hidden" name="shipping_postal_code" value={shippingPostalCode} />
	<input type="hidden" name="shipping_suburb_city" value={shippingSuburbCity} />
	<input type="hidden" name="shipping_state" value={shippingState} />
	<input type="hidden" name="shipping_phone" value={shippingPhone} />
	<input type="hidden" name="shipping_fax" value={shippingFax} />
	{#if saveToAddressBook}
		<input type="hidden" name="save_to_address_book" value="true" />
	{/if}
	<input type="hidden" name="tax_reference" value={taxReference} />
	{#if creatingNewCustomer}
		<input type="hidden" name="new_customer_username" value={newCustomerUsername} />
		<input type="hidden" name="new_customer_password" value={newCustomerPassword} />
		<input type="hidden" name="new_customer_is_active" value="true" />
	{/if}
{/if}
