<script lang="ts">
	import {
		AU_STATE_OPTIONS,
		COUNTRY_OPTIONS,
		DOCUMENT_TEMPLATE_OPTIONS,
		ORDER_FIELD_LIMITS,
		SALES_CHANNEL_OPTIONS,
		ORDER_TYPE_OPTIONS,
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

	function handleAddressBookChange(e: Event) {
		const raw = (e.currentTarget as HTMLSelectElement).value;
		const parsed = raw ? Number.parseInt(raw, 10) : null;
		onSelectAddressBook(parsed && Number.isInteger(parsed) ? parsed : null);
	}
</script>

<section class="space-y-4">
	<div>
		<h2 class="text-base font-semibold text-slate-900">Address Details</h2>
		<p class="mt-0.5 text-xs text-slate-500">
			Address details are required for all orders. The shipping address entered determines the
			shipping costs calculated.
		</p>
	</div>

	<div class="grid gap-6 lg:grid-cols-2">
		<!-- Billing Address -->
		<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
			<h3 class="mb-4 border-b border-slate-100 pb-3 text-sm font-semibold text-slate-900">
				Billing Address
			</h3>

			<div class="space-y-3.5 text-sm">
				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="order-sales-channel" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Sales Channel
					</label>
					<div class="sm:col-span-8">
						<select
							id="order-sales-channel"
							name="sales_channel"
							bind:value={salesChannel}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each salesChannelOptions as option (option)}
								<option value={option}>{option}</option>
							{/each}
						</select>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="order-type" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Order Type
					</label>
					<div class="sm:col-span-8">
						<select
							id="order-type"
							name="order_type"
							bind:value={orderType}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each ORDER_TYPE_OPTIONS as option (option)}
								<option value={option}>{option}</option>
							{/each}
						</select>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="order-doc-template" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Doc Template
					</label>
					<div class="sm:col-span-8">
						<select
							id="order-doc-template"
							name="doc_template"
							bind:value={docTemplate}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each docTemplateOptions as option (option)}
								<option value={option}>{option}</option>
							{/each}
						</select>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-first-name" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Name
					</label>
					<div class="grid grid-cols-2 gap-2 sm:col-span-8">
						<input
							id="billing-first-name"
							name="billing_first_name"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.first_name}
							bind:value={billingFirstName}
							placeholder="First Name"
							aria-label="Billing First Name"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<input
							id="billing-last-name"
							name="billing_last_name"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.last_name}
							bind:value={billingLastName}
							placeholder="Last Name"
							aria-label="Billing Last Name"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-start gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-company" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
						Company
					</label>
					<div class="sm:col-span-8">
						<input
							id="billing-company"
							name="billing_company"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.company}
							bind:value={billingCompany}
							class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.billing_company
								? 'border-red-400'
								: 'border-slate-300'}"
						/>
						{#if fieldErrors.billing_company}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_company}</p>
						{/if}
					</div>
				</div>

				<div class="grid items-start gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-street-1" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
						Address
					</label>
					<div class="space-y-2 sm:col-span-8">
						<input
							id="billing-street-1"
							name="billing_street_address"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.street_address}
							bind:value={billingStreetAddress}
							placeholder="Street address"
							aria-label="Billing Street Address"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<input
							id="billing-street-2"
							name="billing_street_address_2"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.street_address_2}
							bind:value={billingStreetAddress2}
							placeholder="Apartment, suite, unit, etc."
							aria-label="Billing Street Address Line 2"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-country" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Country
					</label>
					<div class="sm:col-span-8">
						<select
							id="billing-country"
							name="billing_country"
							bind:value={billingCountry}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each billingCountryOptions as option (option)}
								<option value={option}>{option}</option>
							{/each}
						</select>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-postal-code" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Post Code
					</label>
					<div class="sm:col-span-4">
						<input
							id="billing-postal-code"
							name="billing_postal_code"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.postal_code}
							bind:value={billingPostalCode}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<span class="text-xs font-medium text-slate-700 sm:col-span-4">Suburb Selector</span>
					<p class="text-xs italic text-slate-500 sm:col-span-8">
						Enter city / suburb manually below.
					</p>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-city" class="text-xs font-medium text-slate-700 sm:col-span-4">
						City
					</label>
					<div class="sm:col-span-8">
						<input
							id="billing-city"
							name="billing_suburb_city"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.suburb_city}
							bind:value={billingSuburbCity}
							placeholder="Suburb / City"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-state" class="text-xs font-medium text-slate-700 sm:col-span-4">
						State
					</label>
					<div class="sm:col-span-8">
						{#if billingCountry === 'Australia'}
							<select
								id="billing-state"
								name="billing_state"
								bind:value={billingState}
								class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							>
								<option value="">-- Select State --</option>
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
								class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
						{/if}
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-phone" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Phone
					</label>
					<div class="sm:col-span-8">
						<input
							id="billing-phone"
							name="billing_phone"
							type="tel"
							maxlength={ORDER_FIELD_LIMITS.phone}
							bind:value={billingPhone}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-fax" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Fax
					</label>
					<div class="sm:col-span-8">
						<input
							id="billing-fax"
							name="billing_fax"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.fax}
							bind:value={billingFax}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-start gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="billing-email" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
						Email Address {#if creatingNewCustomer}<span class="text-red-600">*</span>{/if}
					</label>
					<div class="sm:col-span-8">
						<div class="flex gap-2">
							<input
								id="billing-email"
								name="billing_email"
								type="email"
								required={creatingNewCustomer}
								maxlength={ORDER_FIELD_LIMITS.email}
								bind:value={billingEmail}
								class="block min-w-0 flex-1 rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.billing_email
									? 'border-red-400'
									: 'border-slate-300'}"
							/>
							{#if billingEmail.trim()}
								<a
									href={`mailto:${billingEmail.trim()}`}
									title="Send email"
									aria-label="Send email to billing address"
									class="inline-flex h-8.5 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50"
								>
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
										<path d="M2 6.5A2.5 2.5 0 014.5 4h15A2.5 2.5 0 0122 6.5v11a2.5 2.5 0 01-2.5 2.5h-15A2.5 2.5 0 012 17.5v-11zm2.2-.5L12 11.45 19.8 6H4.2z" />
									</svg>
								</a>
							{:else}
								<span
									aria-hidden="true"
									class="inline-flex h-8.5 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400"
								>
									<svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
										<path d="M2 6.5A2.5 2.5 0 014.5 4h15A2.5 2.5 0 0122 6.5v11a2.5 2.5 0 01-2.5 2.5h-15A2.5 2.5 0 012 17.5v-11zm2.2-.5L12 11.45 19.8 6H4.2z" />
									</svg>
								</span>
							{/if}
						</div>
						{#if fieldErrors.billing_email}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.billing_email}</p>
						{/if}
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="save-to-account" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Save to Account
					</label>
					<div class="flex items-center gap-2 sm:col-span-8">
						{#if creatingNewCustomer}
							<input
								id="save-to-account"
								type="checkbox"
								checked
								disabled
								class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 disabled:opacity-50"
							/>
							<span class="text-xs text-slate-500">Automatically saved with new customer</span>
						{:else}
							<input
								id="save-to-account"
								name="save_to_account"
								type="checkbox"
								bind:checked={saveToAccount}
								disabled={!customerId}
								class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 disabled:opacity-50"
							/>
							{#if !customerId}
								<span class="text-xs text-slate-400">Select a customer to enable</span>
							{/if}
						{/if}
					</div>
				</div>
			</div>
		</div>

		<!-- Shipping Address -->
		<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
			<div class="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
				<h3 class="text-sm font-semibold text-slate-900">Shipping Address</h3>
				<button
					type="button"
					onclick={onCopyBillingToShipping}
					class="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
				>
					Copy from Billing
				</button>
			</div>

			<div class="space-y-3.5 text-sm">
				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-address-book" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Address Book
					</label>
					<div class="sm:col-span-8">
						<select
							id="shipping-address-book"
							value={shippingAddressId ? String(shippingAddressId) : ''}
							onchange={handleAddressBookChange}
							disabled={shippingAddresses.length === 0}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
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
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="purchase-order-number" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Purchase Order #
					</label>
					<div class="sm:col-span-8">
						<input
							id="purchase-order-number"
							name="purchase_order_number"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.purchase_order_number}
							bind:value={purchaseOrderNumber}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-start gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="date-required" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
						Date Required
					</label>
					<div class="sm:col-span-8">
						<input
							id="date-required"
							name="date_required"
							type="date"
							bind:value={dateRequired}
							class="block w-full rounded-lg border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {fieldErrors.date_required
								? 'border-red-400'
								: 'border-slate-300'}"
						/>
						{#if fieldErrors.date_required}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.date_required}</p>
						{/if}
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-first-name" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Name
					</label>
					<div class="grid grid-cols-2 gap-2 sm:col-span-8">
						<input
							id="shipping-first-name"
							name="shipping_first_name"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.first_name}
							bind:value={shippingFirstName}
							placeholder="First Name"
							aria-label="Shipping First Name"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<input
							id="shipping-last-name"
							name="shipping_last_name"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.last_name}
							bind:value={shippingLastName}
							placeholder="Last Name"
							aria-label="Shipping Last Name"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-company" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Company
					</label>
					<div class="sm:col-span-8">
						<input
							id="shipping-company"
							name="shipping_company"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.company}
							bind:value={shippingCompany}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-start gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-street-1" class="pt-1.5 text-xs font-medium text-slate-700 sm:col-span-4">
						Address
					</label>
					<div class="space-y-2 sm:col-span-8">
						<input
							id="shipping-street-1"
							name="shipping_street_address"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.street_address}
							bind:value={shippingStreetAddress}
							placeholder="Street address"
							aria-label="Shipping Street Address"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<input
							id="shipping-street-2"
							name="shipping_street_address_2"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.street_address_2}
							bind:value={shippingStreetAddress2}
							placeholder="Apartment, suite, unit, etc."
							aria-label="Shipping Street Address Line 2"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-country" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Country
					</label>
					<div class="sm:col-span-8">
						<select
							id="shipping-country"
							name="shipping_country"
							bind:value={shippingCountry}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each shippingCountryOptions as option (option)}
								<option value={option}>{option}</option>
							{/each}
						</select>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-postal-code" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Post Code
					</label>
					<div class="sm:col-span-4">
						<input
							id="shipping-postal-code"
							name="shipping_postal_code"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.postal_code}
							bind:value={shippingPostalCode}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<span class="text-xs font-medium text-slate-700 sm:col-span-4">Suburb Selector</span>
					<p class="text-xs italic text-slate-500 sm:col-span-8">
						Enter city / suburb manually below.
					</p>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-city" class="text-xs font-medium text-slate-700 sm:col-span-4">
						City
					</label>
					<div class="sm:col-span-8">
						<input
							id="shipping-city"
							name="shipping_suburb_city"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.suburb_city}
							bind:value={shippingSuburbCity}
							placeholder="Suburb / City"
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-state" class="text-xs font-medium text-slate-700 sm:col-span-4">
						State
					</label>
					<div class="sm:col-span-8">
						{#if shippingCountry === 'Australia'}
							<select
								id="shipping-state"
								name="shipping_state"
								bind:value={shippingState}
								class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							>
								<option value="">-- Select State --</option>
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
								class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
						{/if}
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-phone" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Phone
					</label>
					<div class="sm:col-span-8">
						<input
							id="shipping-phone"
							name="shipping_phone"
							type="tel"
							maxlength={ORDER_FIELD_LIMITS.phone}
							bind:value={shippingPhone}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="shipping-fax" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Fax
					</label>
					<div class="sm:col-span-8">
						<input
							id="shipping-fax"
							name="shipping_fax"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.fax}
							bind:value={shippingFax}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="save-to-address-book" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Save to Address Book
					</label>
					<div class="flex items-center gap-2 sm:col-span-8">
						<input
							id="save-to-address-book"
							name="save_to_address_book"
							type="checkbox"
							bind:checked={saveToAddressBook}
							disabled={!customerId && !creatingNewCustomer}
							class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 disabled:opacity-50"
						/>
						{#if !customerId && !creatingNewCustomer}
							<span class="text-xs text-slate-400">Select or create a customer to enable</span>
						{/if}
					</div>
				</div>

				<div class="grid items-center gap-1.5 sm:grid-cols-12 sm:gap-3">
					<label for="tax-reference" class="text-xs font-medium text-slate-700 sm:col-span-4">
						Tax Reference
					</label>
					<div class="sm:col-span-4">
						<input
							id="tax-reference"
							name="tax_reference"
							type="text"
							maxlength={ORDER_FIELD_LIMITS.tax_reference}
							bind:value={taxReference}
							class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>
				</div>
			</div>
		</div>
	</div>
</section>
