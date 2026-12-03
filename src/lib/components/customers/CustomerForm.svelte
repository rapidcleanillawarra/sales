<script lang="ts">
	import { enhance } from '$app/forms';
	import {
		AU_STATE_OPTIONS,
		COUNTRY_OPTIONS,
		CUSTOMER_FIELD_LIMITS,
		DOCUMENT_TEMPLATE_OPTIONS,
		INVOICE_TERMS_OPTIONS,
		USER_GROUP_OPTIONS,
		formatShippingAddressSummary,
		type AccountManagerOption,
		type CustomerFormValues,
		type ShippingAddressDraft
	} from '#lib/customers/constants.ts';
	import {
		generateRandomPassword,
		generateRandomUsername
	} from '#lib/customers/password-generator.ts';
	import ShippingAddressModal from './ShippingAddressModal.svelte';

	interface Props {
		mode: 'create' | 'edit';
		action?: string;
		initialValues: CustomerFormValues;
		hasPassword?: boolean;
		usernameLocked?: boolean;
		usernameMaxLength?: number;
		accountManagers: AccountManagerOption[];
		fieldErrors?: Record<string, string>;
		formError?: string | null;
		cancelHref?: string;
	}

	let {
		mode,
		action,
		initialValues,
		hasPassword = false,
		usernameLocked = false,
		usernameMaxLength = CUSTOMER_FIELD_LIMITS.username,
		accountManagers,
		fieldErrors = {},
		formError = null,
		cancelHref = '/admin/customers'
	}: Props = $props();

	let username = $state('');
	let password = $state('');
	let showPassword = $state(false);
	let passwordCopied = $state(false);
	let company = $state('');
	let firstName = $state('');
	let middleName = $state('');
	let lastName = $state('');
	let email = $state('');
	let secondaryEmails = $state('');
	let phone = $state('');
	let fax = $state('');
	let abnAcn = $state('');
	let userGroup = $state<string>(USER_GROUP_OPTIONS[0]);
	let accountManagerId = $state('');
	let internalNote = $state('');
	let billingStreetAddress = $state('');
	let billingStreetAddress2 = $state('');
	let billingCountry = $state('Australia');
	let billingPostalCode = $state('');
	let billingSuburbCity = $state('');
	let billingState = $state('');
	let defaultDocumentTemplate = $state<string>(DOCUMENT_TEMPLATE_OPTIONS[0]);
	let defaultInvoiceTerms = $state<string>(INVOICE_TERMS_OPTIONS[0]);
	let defaultDiscountPercentage = $state('0.00');
	let defaultShippingAddressKey = $state('');
	let shippingAddresses = $state<ShippingAddressDraft[]>([]);

	let submitting = $state(false);
	let addressModalOpen = $state(false);
	let editingAddress = $state<ShippingAddressDraft | null>(null);

	let lastSyncedValues: CustomerFormValues | null = null;

	// Sync local editable state whenever initialValues prop updates (e.g. page load or server validation return)
	$effect(() => {
		const nextValues = initialValues;
		if (nextValues === lastSyncedValues) return;
		lastSyncedValues = nextValues;

		username = nextValues.username;
		password = nextValues.password;
		company = nextValues.company;
		firstName = nextValues.first_name;
		middleName = nextValues.middle_name;
		lastName = nextValues.last_name;
		email = nextValues.email;
		secondaryEmails = nextValues.secondary_emails;
		phone = nextValues.phone;
		fax = nextValues.fax;
		abnAcn = nextValues.abn_acn;
		userGroup = nextValues.user_group || USER_GROUP_OPTIONS[0];
		accountManagerId = nextValues.account_manager_id;
		internalNote = nextValues.internal_note;
		billingStreetAddress = nextValues.billing_street_address;
		billingStreetAddress2 = nextValues.billing_street_address_2;
		billingCountry = nextValues.billing_country || 'Australia';
		billingPostalCode = nextValues.billing_postal_code;
		billingSuburbCity = nextValues.billing_suburb_city;
		billingState = nextValues.billing_state;
		defaultDocumentTemplate =
			nextValues.default_document_template || DOCUMENT_TEMPLATE_OPTIONS[0];
		defaultInvoiceTerms = nextValues.default_invoice_terms || INVOICE_TERMS_OPTIONS[0];
		defaultDiscountPercentage = nextValues.default_discount_percentage || '0.00';
		defaultShippingAddressKey = nextValues.defaultShippingAddressKey;
		shippingAddresses = nextValues.shippingAddresses.map((addr) => ({ ...addr }));
	});

	const userGroupOptions = $derived(
		USER_GROUP_OPTIONS.includes(userGroup as (typeof USER_GROUP_OPTIONS)[number])
			? [...USER_GROUP_OPTIONS]
			: [userGroup, ...USER_GROUP_OPTIONS]
	);

	const documentTemplateOptions = $derived(
		DOCUMENT_TEMPLATE_OPTIONS.includes(
			defaultDocumentTemplate as (typeof DOCUMENT_TEMPLATE_OPTIONS)[number]
		)
			? [...DOCUMENT_TEMPLATE_OPTIONS]
			: [defaultDocumentTemplate, ...DOCUMENT_TEMPLATE_OPTIONS]
	);

	const invoiceTermsOptions = $derived(
		INVOICE_TERMS_OPTIONS.includes(
			defaultInvoiceTerms as (typeof INVOICE_TERMS_OPTIONS)[number]
		)
			? [...INVOICE_TERMS_OPTIONS]
			: [defaultInvoiceTerms, ...INVOICE_TERMS_OPTIONS]
	);

	const billingCountryOptions = $derived(
		COUNTRY_OPTIONS.includes(billingCountry as (typeof COUNTRY_OPTIONS)[number])
			? [...COUNTRY_OPTIONS]
			: [billingCountry, ...COUNTRY_OPTIONS]
	);

	const serializedShippingAddresses = $derived(JSON.stringify(shippingAddresses));

	const billingFallback = $derived({
		contactName:
			[firstName.trim(), lastName.trim()].filter(Boolean).join(' ') || company.trim(),
		street_address: billingStreetAddress,
		street_address_2: billingStreetAddress2,
		suburb_city: billingSuburbCity,
		state: billingState,
		postal_code: billingPostalCode,
		country: billingCountry,
		phone,
		fax
	});

	function handleGenerateUsername() {
		username = generateRandomUsername(15);
	}

	function handleGeneratePassword() {
		password = generateRandomPassword(16);
		showPassword = true;
		passwordCopied = false;
	}

	async function handleCopyPassword() {
		if (!password || typeof navigator === 'undefined' || !navigator.clipboard) return;
		try {
			await navigator.clipboard.writeText(password);
			passwordCopied = true;
			setTimeout(() => {
				passwordCopied = false;
			}, 2000);
		} catch {
			// Ignore clipboard permission errors
		}
	}

	function openAddAddressModal() {
		editingAddress = null;
		addressModalOpen = true;
	}

	function openEditAddressModal(address: ShippingAddressDraft) {
		editingAddress = { ...address };
		addressModalOpen = true;
	}

	function handleSaveAddress(draft: ShippingAddressDraft) {
		const existingIndex = shippingAddresses.findIndex(
			(item) => item.clientKey === draft.clientKey
		);
		if (existingIndex >= 0) {
			shippingAddresses = shippingAddresses.map((item, idx) =>
				idx === existingIndex ? draft : item
			);
		} else {
			shippingAddresses = [...shippingAddresses, draft];
			if (!defaultShippingAddressKey) {
				defaultShippingAddressKey = draft.clientKey;
			}
		}
		addressModalOpen = false;
		editingAddress = null;
	}

	function handleRemoveAddress(clientKey: string) {
		shippingAddresses = shippingAddresses.filter((item) => item.clientKey !== clientKey);
		if (defaultShippingAddressKey === clientKey) {
			defaultShippingAddressKey = shippingAddresses[0]?.clientKey ?? '';
		}
	}

	function formatRemaining(max: number, value: string): string {
		const left = Math.max(0, max - value.length);
		return `${left} ${left === 1 ? 'character' : 'characters'} left.`;
	}

	function managerLabel(manager: AccountManagerOption): string {
		return manager.full_name?.trim()
			? `${manager.full_name.trim()} (${manager.email})`
			: manager.email;
	}
</script>

<form
	method="POST"
	{action}
	class="space-y-6"
	use:enhance={() => {
		submitting = true;
		return async ({ update }) => {
			submitting = false;
			await update({ reset: false });
		};
	}}
>
	<input type="hidden" name="shippingAddressesJson" value={serializedShippingAddresses} />

	{#if formError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{formError}
		</div>
	{/if}

	<!-- Section 1: Account & Contact Details -->
	<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="mb-5 border-b border-slate-100 pb-4">
			<h2 class="text-base font-semibold text-slate-900">Account &amp; Contact Details</h2>
			<p class="mt-0.5 text-xs text-slate-500">
				Login credentials, business identity, contact info, and sales assignment.
			</p>
		</div>

		<div class="space-y-5">
			<!-- Row 1: Username & Password -->
			<div class="grid gap-5 md:grid-cols-2">
				<div>
					<div class="flex items-center justify-between gap-2">
						<label for="customer-username" class="block text-sm font-medium text-slate-700">
							Username <span class="text-red-600">*</span>
						</label>
						{#if usernameLocked}
							<span class="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-600/20 ring-inset">
								Locked — synced with Maropost
							</span>
						{:else}
							<button
								type="button"
								onclick={handleGenerateUsername}
								class="text-xs font-medium text-indigo-600 transition-colors hover:text-indigo-800"
							>
								Generate random
							</button>
						{/if}
					</div>
					<input
						id="customer-username"
						name="username"
						type="text"
						required
						readonly={usernameLocked}
						maxlength={usernameMaxLength}
						bind:value={username}
						autocomplete="off"
						class="mt-1.5 block w-full rounded-lg border px-3 py-2 text-sm focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {usernameLocked
							? 'cursor-not-allowed bg-slate-50 text-slate-600'
							: 'bg-white text-slate-900'} {fieldErrors.username
							? 'border-red-400'
							: 'border-slate-300'}"
					/>
					<div class="mt-1 flex items-center justify-between gap-2">
						<p class="text-xs text-slate-500">
							{#if usernameLocked}
								Maropost uses Username as the permanent customer identifier.
							{:else}
								{formatRemaining(usernameMaxLength, username)}
							{/if}
						</p>
						{#if fieldErrors.username}
							<p class="text-xs text-red-600">{fieldErrors.username}</p>
						{/if}
					</div>
				</div>

				<div>
					<div class="flex items-center justify-between gap-2">
						<label for="customer-password" class="block text-sm font-medium text-slate-700">
							Password
						</label>
						{#if mode === 'edit'}
							<span
								class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium {hasPassword
									? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 ring-inset'
									: 'bg-slate-100 text-slate-600'}"
							>
								{hasPassword ? 'Password set (leave blank to keep)' : 'No password set'}
							</span>
						{/if}
					</div>
					<div class="mt-1.5 flex">
						<input
							id="customer-password"
							name="password"
							type={showPassword ? 'text' : 'password'}
							maxlength={CUSTOMER_FIELD_LIMITS.password}
							bind:value={password}
							autocomplete="new-password"
							placeholder={mode === 'edit' && hasPassword ? 'Leave blank to keep existing' : ''}
							class="block min-w-0 flex-1 rounded-l-lg border border-r-0 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.password
								? 'border-red-400'
								: 'border-slate-300'}"
						/>
						{#if password}
							<button
								type="button"
								onclick={() => (showPassword = !showPassword)}
								aria-label={showPassword ? 'Hide password' : 'Show password'}
								title={showPassword ? 'Hide password' : 'Show password'}
								class="inline-flex items-center justify-center border border-r-0 border-slate-300 bg-slate-50 px-2.5 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
							>
								{#if showPassword}
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M3 3l18 18M10.584 10.587a2 2 0 002.828 2.83M9.363 5.365A9.466 9.466 0 0112 5c4.478 0 8.268 2.943 9.543 7a9.97 9.97 0 01-1.563 3.029m-5.858.908a3 3 0 01-4.243-4.243" />
									</svg>
								{:else}
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
										<path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
									</svg>
								{/if}
							</button>
							<button
								type="button"
								onclick={handleCopyPassword}
								title="Copy password"
								class="inline-flex items-center justify-center border border-r-0 border-slate-300 bg-slate-50 px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
							>
								{passwordCopied ? 'Copied' : 'Copy'}
							</button>
						{/if}
						<button
							type="button"
							onclick={handleGeneratePassword}
							title="Generate random password"
							aria-label="Generate random password"
							class="inline-flex items-center justify-center rounded-r-lg border border-slate-300 bg-slate-100 px-3 text-slate-700 transition-colors hover:bg-slate-200 hover:text-slate-900"
						>
							<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
								<path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
							</svg>
						</button>
					</div>
					<div class="mt-1 flex items-center justify-between gap-2">
						<p class="text-xs text-slate-500">
							{formatRemaining(CUSTOMER_FIELD_LIMITS.password, password)}
						</p>
						{#if fieldErrors.password}
							<p class="text-xs text-red-600">{fieldErrors.password}</p>
						{/if}
					</div>
				</div>
			</div>

			<!-- Row 2: Company (Website URL intentionally excluded) -->
			<div>
				<label for="customer-company" class="block text-sm font-medium text-slate-700">
					Company
				</label>
				<input
					id="customer-company"
					name="company"
					type="text"
					maxlength={CUSTOMER_FIELD_LIMITS.company}
					bind:value={company}
					class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.company
						? 'border-red-400'
						: 'border-slate-300'}"
				/>
				<div class="mt-1 flex items-center justify-between gap-2">
					<p class="text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.company, company)}
					</p>
					{#if fieldErrors.company}
						<p class="text-xs text-red-600">{fieldErrors.company}</p>
					{/if}
				</div>
			</div>

			<!-- Row 3: First Name, Middle Name, Last Name -->
			<div class="grid gap-5 md:grid-cols-3">
				<div>
					<label for="customer-first-name" class="block text-sm font-medium text-slate-700">
						First Name
					</label>
					<input
						id="customer-first-name"
						name="first_name"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.first_name}
						bind:value={firstName}
						class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.first_name
							? 'border-red-400'
							: 'border-slate-300'}"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.first_name, firstName)}
					</p>
					{#if fieldErrors.first_name}
						<p class="mt-0.5 text-xs text-red-600">{fieldErrors.first_name}</p>
					{/if}
				</div>

				<div>
					<label for="customer-middle-name" class="block text-sm font-medium text-slate-700">
						Middle Name
					</label>
					<input
						id="customer-middle-name"
						name="middle_name"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.middle_name}
						bind:value={middleName}
						class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.middle_name
							? 'border-red-400'
							: 'border-slate-300'}"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.middle_name, middleName)}
					</p>
				</div>

				<div>
					<label for="customer-last-name" class="block text-sm font-medium text-slate-700">
						Last Name
					</label>
					<input
						id="customer-last-name"
						name="last_name"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.last_name}
						bind:value={lastName}
						class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.last_name
							? 'border-red-400'
							: 'border-slate-300'}"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.last_name, lastName)}
					</p>
				</div>
			</div>

			<!-- Row 4: E-mail Address & Secondary E-mail(s) -->
			<div class="grid gap-5 md:grid-cols-2">
				<div>
					<label for="customer-email" class="block text-sm font-medium text-slate-700">
						E-mail Address <span class="text-red-600">*</span>
					</label>
					<div class="mt-1.5 flex">
						<input
							id="customer-email"
							name="email"
							type="email"
							required
							maxlength={CUSTOMER_FIELD_LIMITS.email}
							bind:value={email}
							class="block min-w-0 flex-1 rounded-l-lg border border-r-0 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.email
								? 'border-red-400'
								: 'border-slate-300'}"
						/>
						{#if email.trim()}
							<a
								href={`mailto:${email.trim()}`}
								title="Compose email"
								aria-label="Compose email"
								class="inline-flex items-center justify-center rounded-r-lg border border-slate-300 bg-slate-100 px-3 text-slate-700 transition-colors hover:bg-slate-200 hover:text-slate-900"
							>
								<svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
									<path d="M1.5 8.67v8.58a3 3 0 003 3h15a3 3 0 003-3V8.67l-8.928 5.493a3 3 0 01-3.144 0L1.5 8.67z" />
									<path d="M22.5 6.908V6.75a3 3 0 00-3-3h-15a3 3 0 00-3 3v.158l9.714 5.978a1.5 1.5 0 001.572 0L22.5 6.908z" />
								</svg>
							</a>
						{:else}
							<span
								class="inline-flex items-center justify-center rounded-r-lg border border-slate-300 bg-slate-100 px-3 text-slate-400"
								aria-hidden="true"
							>
								<svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
									<path d="M1.5 8.67v8.58a3 3 0 003 3h15a3 3 0 003-3V8.67l-8.928 5.493a3 3 0 01-3.144 0L1.5 8.67z" />
									<path d="M22.5 6.908V6.75a3 3 0 00-3-3h-15a3 3 0 00-3 3v.158l9.714 5.978a1.5 1.5 0 001.572 0L22.5 6.908z" />
								</svg>
							</span>
						{/if}
					</div>
					<div class="mt-1 flex items-center justify-between gap-2">
						<p class="text-xs text-slate-500">
							{formatRemaining(CUSTOMER_FIELD_LIMITS.email, email)}
						</p>
						{#if fieldErrors.email}
							<p class="text-xs text-red-600">{fieldErrors.email}</p>
						{/if}
					</div>
				</div>

				<div>
					<label for="customer-secondary-emails" class="block text-sm font-medium text-slate-700">
						Secondary E-mail(s)
					</label>
					<input
						id="customer-secondary-emails"
						name="secondary_emails"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.secondary_emails}
						bind:value={secondaryEmails}
						placeholder="Comma-separated emails (optional)"
						class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.secondary_emails
							? 'border-red-400'
							: 'border-slate-300'}"
					/>
					<div class="mt-1 flex items-center justify-between gap-2">
						<p class="text-xs text-slate-500">
							{formatRemaining(CUSTOMER_FIELD_LIMITS.secondary_emails, secondaryEmails)}
						</p>
						{#if fieldErrors.secondary_emails}
							<p class="text-xs text-red-600">{fieldErrors.secondary_emails}</p>
						{/if}
					</div>
				</div>
			</div>

			<!-- Row 5: Phone, Fax, ABN / ACN -->
			<div class="grid gap-5 md:grid-cols-3">
				<div>
					<label for="customer-phone" class="block text-sm font-medium text-slate-700">
						Phone
					</label>
					<input
						id="customer-phone"
						name="phone"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.phone}
						bind:value={phone}
						class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.phone
							? 'border-red-400'
							: 'border-slate-300'}"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.phone, phone)}
					</p>
				</div>

				<div>
					<label for="customer-fax" class="block text-sm font-medium text-slate-700">
						Fax
					</label>
					<input
						id="customer-fax"
						name="fax"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.fax}
						bind:value={fax}
						class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.fax
							? 'border-red-400'
							: 'border-slate-300'}"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.fax, fax)}
					</p>
				</div>

				<div>
					<label for="customer-abn-acn" class="block text-sm font-medium text-slate-700">
						ABN / ACN
					</label>
					<input
						id="customer-abn-acn"
						name="abn_acn"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.abn_acn}
						bind:value={abnAcn}
						class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.abn_acn
							? 'border-red-400'
							: 'border-slate-300'}"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.abn_acn, abnAcn)}
					</p>
				</div>
			</div>

			<!-- Row 6: User Group & Account Manager (Default Order Type intentionally excluded) -->
			<div class="grid gap-5 md:grid-cols-2">
				<div>
					<label for="customer-user-group" class="block text-sm font-medium text-slate-700">
						User Group
					</label>
					<select
						id="customer-user-group"
						name="user_group"
						bind:value={userGroup}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					>
						{#each userGroupOptions as groupOption (groupOption)}
							<option value={groupOption}>{groupOption}</option>
						{/each}
					</select>
				</div>

				<div>
					<label for="customer-account-manager" class="block text-sm font-medium text-slate-700">
						Account Manager
					</label>
					<select
						id="customer-account-manager"
						name="account_manager_id"
						bind:value={accountManagerId}
						class="mt-1.5 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.account_manager_id
							? 'border-red-400'
							: 'border-slate-300'}"
					>
						<option value="">— Unassigned —</option>
						{#each accountManagers as manager (manager.id)}
							<option value={manager.id}>{managerLabel(manager)}</option>
						{/each}
					</select>
					{#if fieldErrors.account_manager_id}
						<p class="mt-1 text-xs text-red-600">{fieldErrors.account_manager_id}</p>
					{/if}
				</div>
			</div>
		</div>
	</section>

	<!-- Section 2: Internal Note -->
	<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<label for="customer-internal-note" class="block text-sm font-semibold text-slate-900">
			Internal Note
		</label>
		<p class="mt-0.5 text-xs text-slate-500">
			Visible only to internal staff; not shown to the customer.
		</p>
		<textarea
			id="customer-internal-note"
			name="internal_note"
			rows="4"
			bind:value={internalNote}
			class="mt-3 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
		></textarea>
	</section>

	<!-- Section 3: Billing Address -->
	<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="grid gap-6 lg:grid-cols-12">
			<div class="lg:col-span-3">
				<h2 class="text-base font-semibold text-slate-900">Billing Address</h2>
				<p class="mt-1 text-xs text-slate-500">
					The primary billing address associated with this customer.
				</p>
			</div>

			<div class="grid gap-5 sm:grid-cols-2 lg:col-span-9 lg:grid-cols-3">
				<div>
					<label for="billing-street-1" class="block text-sm font-medium text-slate-700">
						Billing Street Address
					</label>
					<input
						id="billing-street-1"
						name="billing_street_address"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.billing_street_address}
						bind:value={billingStreetAddress}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.billing_street_address, billingStreetAddress)}
					</p>
				</div>

				<div>
					<label for="billing-street-2" class="block text-sm font-medium text-slate-700">
						Street Address 2
					</label>
					<input
						id="billing-street-2"
						name="billing_street_address_2"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.billing_street_address_2}
						bind:value={billingStreetAddress2}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.billing_street_address_2, billingStreetAddress2)}
					</p>
				</div>

				<div>
					<label for="billing-country" class="block text-sm font-medium text-slate-700">
						Country
					</label>
					<select
						id="billing-country"
						name="billing_country"
						bind:value={billingCountry}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					>
						{#each billingCountryOptions as countryOption (countryOption)}
							<option value={countryOption}>{countryOption}</option>
						{/each}
					</select>
				</div>

				<div>
					<label for="billing-postal-code" class="block text-sm font-medium text-slate-700">
						Postal Code
					</label>
					<input
						id="billing-postal-code"
						name="billing_postal_code"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.billing_postal_code}
						bind:value={billingPostalCode}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.billing_postal_code, billingPostalCode)}
					</p>
				</div>

				<div>
					<label for="billing-suburb" class="block text-sm font-medium text-slate-700">
						Suburb / City
					</label>
					<input
						id="billing-suburb"
						name="billing_suburb_city"
						type="text"
						maxlength={CUSTOMER_FIELD_LIMITS.billing_suburb_city}
						bind:value={billingSuburbCity}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					<p class="mt-1 text-xs text-slate-500">
						{formatRemaining(CUSTOMER_FIELD_LIMITS.billing_suburb_city, billingSuburbCity)}
					</p>
				</div>

				<div>
					<label for="billing-state" class="block text-sm font-medium text-slate-700">
						State
					</label>
					<input
						id="billing-state"
						name="billing_state"
						type="text"
						list="billing-au-states"
						maxlength={CUSTOMER_FIELD_LIMITS.billing_state}
						bind:value={billingState}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					<datalist id="billing-au-states">
						{#each AU_STATE_OPTIONS as stateCode (stateCode)}
							<option value={stateCode}></option>
						{/each}
					</datalist>
				</div>
			</div>
		</div>
	</section>

	<!-- Section 4: Shipping Addresses -->
	<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="grid gap-6 lg:grid-cols-12">
			<div class="lg:col-span-3">
				<h2 class="text-base font-semibold text-slate-900">Shipping Addresses</h2>
				<p class="mt-1 text-xs text-slate-500">
					Records the addresses that the customer uses.
				</p>
			</div>

			<div class="space-y-4 lg:col-span-9">
				<div class="max-w-xs">
					<label for="default-ship-address" class="block text-sm font-medium text-slate-700">
						Default Ship Address
					</label>
					<select
						id="default-ship-address"
						name="defaultShippingAddressKey"
						bind:value={defaultShippingAddressKey}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					>
						<option value="">
							{shippingAddresses.length === 0 ? 'No shipping addresses yet' : '— None selected —'}
						</option>
						{#each shippingAddresses as address (address.clientKey)}
							<option value={address.clientKey}>
								{address.title}{address.contact_name && address.contact_name !== address.title
									? ` (${address.contact_name})`
									: ''}
							</option>
						{/each}
					</select>
				</div>

				{#if fieldErrors.shippingAddresses}
					<div class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
						{fieldErrors.shippingAddresses}
					</div>
				{/if}

				{#if shippingAddresses.length === 0}
					<div class="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
						No shipping addresses added yet.
					</div>
				{:else}
					<!-- Mobile Shipping Address Cards -->
					<div class="space-y-3 md:hidden">
						{#each shippingAddresses as address (address.clientKey)}
							{@const addressLines = formatShippingAddressSummary(address)}
							<div class="rounded-lg border border-slate-200 p-4">
								<div class="flex items-start justify-between gap-2">
									<div>
										<p class="text-sm font-semibold text-slate-900">{address.title}</p>
										<p class="text-xs text-slate-600">{address.contact_name}</p>
									</div>
									<span
										class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset {address.status === 'active'
											? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
											: 'bg-slate-100 text-slate-600 ring-slate-500/20'}"
									>
										{address.status === 'active' ? 'Active' : 'Inactive'}
									</span>
								</div>
								{#if addressLines.length > 0}
									<div class="mt-2 space-y-0.5 text-xs text-slate-600">
										{#each addressLines as line, lineIdx (lineIdx)}
											<p>{line}</p>
										{/each}
									</div>
								{/if}
								{#if address.phone || address.fax}
									<div class="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
										{#if address.phone}<span>Phone: {address.phone}</span>{/if}
										{#if address.fax}<span>Fax: {address.fax}</span>{/if}
									</div>
								{/if}
								<div class="mt-3 flex items-center gap-2 border-t border-slate-100 pt-2.5">
									<button
										type="button"
										onclick={() => openEditAddressModal(address)}
										class="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
									>
										Edit
									</button>
									<button
										type="button"
										onclick={() => handleRemoveAddress(address.clientKey)}
										class="rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
									>
										Remove
									</button>
								</div>
							</div>
						{/each}
					</div>

					<!-- Desktop Shipping Address Table -->
					<div class="hidden overflow-x-auto rounded-lg border border-slate-200 md:block">
						<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
							<thead class="bg-slate-50 text-xs font-semibold text-slate-600">
								<tr>
									<th class="px-4 py-2.5">Shipping Address Title</th>
									<th class="px-4 py-2.5">Name</th>
									<th class="px-4 py-2.5">Shipping Address</th>
									<th class="px-4 py-2.5">Phone</th>
									<th class="px-4 py-2.5">Fax</th>
									<th class="px-4 py-2.5">Status</th>
									<th class="px-4 py-2.5 text-right">Actions</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-slate-200 bg-white">
								{#each shippingAddresses as address (address.clientKey)}
									{@const addressLines = formatShippingAddressSummary(address)}
									<tr class="align-top hover:bg-slate-50/70">
										<td class="px-4 py-3 font-medium text-slate-900">
											{address.title}
											{#if defaultShippingAddressKey === address.clientKey}
												<span class="ml-1.5 inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
													Default
												</span>
											{/if}
										</td>
										<td class="px-4 py-3 text-slate-700">{address.contact_name}</td>
										<td class="px-4 py-3 text-xs text-slate-600">
											{#each addressLines as line, lineIdx (lineIdx)}
												<div>{line}</div>
											{/each}
										</td>
										<td class="px-4 py-3 whitespace-nowrap text-slate-600">
											{address.phone || '—'}
										</td>
										<td class="px-4 py-3 whitespace-nowrap text-slate-600">
											{address.fax || '—'}
										</td>
										<td class="px-4 py-3 whitespace-nowrap">
											<span
												class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset {address.status === 'active'
													? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
													: 'bg-slate-100 text-slate-600 ring-slate-500/20'}"
											>
												{address.status === 'active' ? 'Active' : 'Inactive'}
											</span>
										</td>
										<td class="px-4 py-3 text-right whitespace-nowrap">
											<div class="inline-flex items-center gap-1.5">
												<button
													type="button"
													onclick={() => openEditAddressModal(address)}
													aria-label="Edit {address.title}"
													title="Edit address"
													class="inline-flex h-8 w-8 items-center justify-center rounded-full bg-sky-50 text-sky-600 transition-colors hover:bg-sky-100 hover:text-sky-800"
												>
													<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
														<path stroke-linecap="round" stroke-linejoin="round" d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
														<path stroke-linecap="round" stroke-linejoin="round" d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
													</svg>
												</button>
												<button
													type="button"
													onclick={() => handleRemoveAddress(address.clientKey)}
													aria-label="Remove {address.title}"
													title="Remove address"
													class="inline-flex h-8 w-8 items-center justify-center rounded-full text-red-600 transition-colors hover:bg-red-50 hover:text-red-800"
												>
													<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
														<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
													</svg>
												</button>
											</div>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}

				<div>
					<button
						type="button"
						onclick={openAddAddressModal}
						class="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
					>
						<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
						</svg>
						<span>Add New Address</span>
					</button>
				</div>
			</div>
		</div>
	</section>

	<!-- Section 5: Payment details -->
	<section class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="grid gap-6 lg:grid-cols-12">
			<div class="lg:col-span-3">
				<h2 class="text-base font-semibold text-slate-900">Payment details</h2>
				<p class="mt-1 text-xs text-slate-500">
					Information related to the customer's payment method and invoice terms.
				</p>
			</div>

			<div class="grid gap-5 sm:grid-cols-3 lg:col-span-9">
				<div>
					<label for="default-doc-template" class="block text-sm font-medium text-slate-700">
						Default Document Template
					</label>
					<select
						id="default-doc-template"
						name="default_document_template"
						bind:value={defaultDocumentTemplate}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					>
						{#each documentTemplateOptions as tpl (tpl)}
							<option value={tpl}>{tpl}</option>
						{/each}
					</select>
				</div>

				<div>
					<label for="default-invoice-terms" class="block text-sm font-medium text-slate-700">
						Default Invoice Terms
					</label>
					<select
						id="default-invoice-terms"
						name="default_invoice_terms"
						bind:value={defaultInvoiceTerms}
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					>
						{#each invoiceTermsOptions as term (term)}
							<option value={term}>{term}</option>
						{/each}
					</select>
				</div>

				<div>
					<label for="default-discount" class="block text-sm font-medium text-slate-700">
						Default Discount Percentage
					</label>
					<div class="mt-1.5 flex">
						<input
							id="default-discount"
							name="default_discount_percentage"
							type="number"
							step="0.01"
							min="0"
							max="100"
							bind:value={defaultDiscountPercentage}
							class="block min-w-0 flex-1 rounded-l-lg border border-r-0 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.default_discount_percentage
								? 'border-red-400'
								: 'border-slate-300'}"
						/>
						<span class="inline-flex items-center rounded-r-lg border border-slate-300 bg-slate-100 px-3 text-sm font-medium text-slate-600">
							%
						</span>
					</div>
					{#if fieldErrors.default_discount_percentage}
						<p class="mt-1 text-xs text-red-600">{fieldErrors.default_discount_percentage}</p>
					{/if}
				</div>
			</div>
		</div>
	</section>

	<!-- Form Actions -->
	<div class="flex flex-col-reverse gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-end">
		<a
			href={cancelHref}
			class="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
		>
			Cancel
		</a>
		<button
			type="submit"
			disabled={submitting}
			class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
		>
			{#if submitting}
				{mode === 'create' ? 'Creating Customer...' : 'Saving Changes...'}
			{:else}
				{mode === 'create' ? 'Create Customer' : 'Save Changes'}
			{/if}
		</button>
	</div>
</form>

<ShippingAddressModal
	open={addressModalOpen}
	initialAddress={editingAddress}
	{billingFallback}
	onSave={handleSaveAddress}
	onClose={() => {
		addressModalOpen = false;
		editingAddress = null;
	}}
/>
