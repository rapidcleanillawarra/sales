<script lang="ts">
	import { flushSync } from 'svelte';
	import {
		AU_STATE_OPTIONS,
		COUNTRY_OPTIONS,
		DOCUMENT_TEMPLATE_OPTIONS,
		ORDER_FIELD_LIMITS,
		ORDER_TYPE_OPTIONS,
		SALES_CHANNEL_OPTIONS,
		type CustomerShippingAddressOption,
		type OrderType
	} from '#lib/orders/constants.ts';

	interface Props {
		customerId: number | null;
		creatingNewCustomer?: boolean;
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
		onSelectAddressBook: (addressId: number | null) => void;
		onCopyBillingToShipping: () => void;
	}

	let {
		customerId,
		creatingNewCustomer = false,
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
		onSelectAddressBook,
		onCopyBillingToShipping
	}: Props = $props();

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

	let minimized = $state(false);
	let bodyEl: HTMLDivElement | undefined = $state();

	const minimizedSummary = $derived.by(() => {
		const billingName = [billingFirstName.trim(), billingLastName.trim()]
			.filter(Boolean)
			.join(' ');
		const shippingName = [shippingFirstName.trim(), shippingLastName.trim()]
			.filter(Boolean)
			.join(' ');
		const billingLabel = billingName || billingCompany.trim();
		const shippingLabel = shippingName || shippingCompany.trim();
		const parts = [
			billingLabel ? `Billing: ${billingLabel}` : '',
			shippingLabel ? `Shipping: ${shippingLabel}` : ''
		].filter(Boolean);

		return parts.length > 0
			? parts.join(' · ')
			: 'Minimized — click Maximize to view or edit billing and shipping details.';
	});

	$effect(() => {
		const hasAddressError = Object.keys(fieldErrors).some(
			(key) =>
				key.startsWith('billing_') ||
				key.startsWith('shipping_') ||
				key === 'date_required' ||
				key === 'purchase_order_number' ||
				key === 'tax_reference'
		);
		if (hasAddressError) {
			minimized = false;
		}
	});

	$effect(() => {
		const el = bodyEl;
		if (!el) return;
		const handleInvalid = () => {
			if (minimized) {
				flushSync(() => {
					minimized = false;
				});
			}
		};
		el.addEventListener('invalid', handleInvalid, true);
		return () => {
			el.removeEventListener('invalid', handleInvalid, true);
		};
	});

	function handleAddressBookChange(e: Event) {
		const raw = (e.currentTarget as HTMLSelectElement).value;
		const parsed = raw ? Number.parseInt(raw, 10) : null;
		onSelectAddressBook(parsed && Number.isInteger(parsed) ? parsed : null);
	}
</script>

<section class="rounded-2xl border border-slate-200 bg-white shadow-xs">
	<!-- Green Gradient Banner -->
	<div
		class="relative overflow-hidden bg-gradient-to-r from-green-900 via-green-700 to-green-600 px-5 py-4 text-white sm:px-6 {minimized
			? 'rounded-2xl'
			: 'rounded-t-2xl'}"
	>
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

		<div class="relative flex flex-wrap items-center justify-between gap-3.5">
			<div class="flex min-w-0 items-center gap-3.5">
				<div
					class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/20"
					aria-hidden="true"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
						<path stroke-linecap="round" stroke-linejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
						<path stroke-linecap="round" stroke-linejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
					</svg>
				</div>
				<div class="min-w-0">
					<h2 class="text-lg font-bold tracking-tight text-white">Address Details</h2>
					<p class="truncate text-xs text-green-100">
						{minimized
							? minimizedSummary
							: 'Enter the billing and shipping information for this order.'}
					</p>
				</div>
			</div>

			<button
				type="button"
				onclick={() => (minimized = !minimized)}
				aria-expanded={!minimized}
				aria-controls="address-details-body"
				class="inline-flex min-h-9.5 shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-white py-1.5 pr-3.5 pl-2 text-xs font-bold text-green-950 shadow-sm ring-1 ring-green-950/15 transition-all hover:bg-green-50 hover:shadow active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-green-700 focus-visible:outline-none"
			>
				<span
					class="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-green-100 text-green-800"
					aria-hidden="true"
				>
					{#if minimized}
						<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
						</svg>
					{:else}
						<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
							<path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14" />
						</svg>
					{/if}
				</span>
				<span>{minimized ? 'Maximize' : 'Minimize'}</span>
			</button>
		</div>
	</div>

	<div
		id="address-details-body"
		bind:this={bodyEl}
		class={minimized ? 'hidden' : 'grid gap-5 p-4 sm:p-5 lg:grid-cols-2'}
	>
		<!-- Billing Address Card -->
		<div class="overflow-hidden rounded-xl border border-slate-200 bg-white">
			<div class="flex flex-wrap items-center justify-between gap-2 border-b border-green-200/70 bg-green-100/75 px-4 py-3">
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

			<div class="space-y-4 p-4 text-sm">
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
		</div>

		<!-- Shipping Address Card -->
		<div class="overflow-hidden rounded-xl border border-slate-200 bg-white">
			<div class="flex flex-wrap items-center justify-between gap-2 border-b border-green-200/70 bg-green-100/75 px-4 py-2.5">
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

			<div class="space-y-4 p-4 text-sm">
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
		</div>
	</div>
</section>
