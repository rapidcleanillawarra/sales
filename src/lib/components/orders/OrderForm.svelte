<script lang="ts">
	import { enhance } from '$app/forms';
	import { calculateOrderTotals } from '#lib/orders/calculations.ts';
	import {
		DEFAULT_TAX_RATE,
		ORDER_STATUS_OPTIONS,
		USER_GROUP_OPTIONS,
		applyCustomerToOrderFormValues,
		applyShippingAddressToOrderFormValues,
		createEmptyOrderLine,
		type CustomerSearchOption,
		type OrderFormValues,
		type OrderLineDraft,
		type OrderStatus,
		type OrderType
	} from '#lib/orders/constants.ts';
	import AddressDetailsSection from './AddressDetailsSection.svelte';
	import CustomerPickerSection from './CustomerPickerSection.svelte';
	import OrderLinesSection from './OrderLinesSection.svelte';
	import OrderShippingAndTotalsSection from './OrderShippingAndTotalsSection.svelte';

	interface Props {
		mode: 'create' | 'edit';
		action?: string;
		initialValues: OrderFormValues;
		initialCustomer?: CustomerSearchOption | null;
		fieldErrors?: Record<string, string>;
		formError?: string | null;
		cancelHref?: string;
	}

	let {
		mode,
		action,
		initialValues,
		initialCustomer = null,
		fieldErrors = {},
		formError = null,
		cancelHref = '/admin/orders'
	}: Props = $props();

	let selectedCustomer = $state<CustomerSearchOption | null>(null);
	let customerId = $state<number | null>(null);
	let shippingAddressId = $state<number | null>(null);
	let creatingNewCustomer = $state(false);
	let newCustomerUsername = $state('');
	let newCustomerPassword = $state('');
	let newCustomerInternalNote = $state('');
	let newCustomerUserGroup = $state<string>(USER_GROUP_OPTIONS[0]);
	let newCustomerIsActive = $state(true);
	let salesChannel = $state('Control Panel');
	let orderType = $state<OrderType>('Sales Order');
	let orderStatus = $state<OrderStatus>('New');
	let docTemplate = $state('Default');

	let billingFirstName = $state('');
	let billingLastName = $state('');
	let billingCompany = $state('');
	let billingStreetAddress = $state('');
	let billingStreetAddress2 = $state('');
	let billingCountry = $state('Australia');
	let billingPostalCode = $state('');
	let billingSuburbCity = $state('');
	let billingState = $state('');
	let billingPhone = $state('');
	let billingFax = $state('');
	let billingEmail = $state('');
	let saveToAccount = $state(false);

	let purchaseOrderNumber = $state('');
	let dateRequired = $state('');
	let shippingFirstName = $state('');
	let shippingLastName = $state('');
	let shippingCompany = $state('');
	let shippingStreetAddress = $state('');
	let shippingStreetAddress2 = $state('');
	let shippingCountry = $state('Australia');
	let shippingPostalCode = $state('');
	let shippingSuburbCity = $state('');
	let shippingState = $state('');
	let shippingPhone = $state('');
	let shippingFax = $state('');
	let saveToAddressBook = $state(false);
	let taxReference = $state('');

	let customerInstructions = $state('');
	let internalNotes = $state('');
	let taxInclusive = $state(false);
	let taxRate = $state(DEFAULT_TAX_RATE.toFixed(3));
	let shippingWeight = $state('0.0000');
	let shippingOption = $state('Special Shipping | FREE (Same Day)');
	let shippingDiscountAmount = $state('0.00');
	let shippingDiscountPercent = $state('0');
	let shippingCost = $state('0');
	let taxFreeShipping = $state(false);
	let signatureRequired = $state(true);
	let surchargePercent = $state('0.00');
	let amountPaid = $state('0.00');
	let lines = $state<OrderLineDraft[]>([createEmptyOrderLine('line-1')]);

	let submitting = $state(false);

	function applyFormValues(values: OrderFormValues) {
		customerId = values.customer_id;
		shippingAddressId = values.shipping_address_id;
		creatingNewCustomer = values.create_new_customer;
		newCustomerUsername = values.new_customer_username;
		newCustomerPassword = values.new_customer_password;
		newCustomerInternalNote = values.new_customer_internal_note;
		newCustomerUserGroup = values.new_customer_user_group || USER_GROUP_OPTIONS[0];
		newCustomerIsActive = values.new_customer_is_active;
		salesChannel = values.sales_channel;
		orderType = values.order_type;
		orderStatus = values.status;
		docTemplate = values.doc_template;
		billingFirstName = values.billing_first_name;
		billingLastName = values.billing_last_name;
		billingCompany = values.billing_company;
		billingStreetAddress = values.billing_street_address;
		billingStreetAddress2 = values.billing_street_address_2;
		billingCountry = values.billing_country || 'Australia';
		billingPostalCode = values.billing_postal_code;
		billingSuburbCity = values.billing_suburb_city;
		billingState = values.billing_state;
		billingPhone = values.billing_phone;
		billingFax = values.billing_fax;
		billingEmail = values.billing_email;
		saveToAccount = values.save_to_account;
		purchaseOrderNumber = values.purchase_order_number;
		dateRequired = values.date_required;
		shippingFirstName = values.shipping_first_name;
		shippingLastName = values.shipping_last_name;
		shippingCompany = values.shipping_company;
		shippingStreetAddress = values.shipping_street_address;
		shippingStreetAddress2 = values.shipping_street_address_2;
		shippingCountry = values.shipping_country || 'Australia';
		shippingPostalCode = values.shipping_postal_code;
		shippingSuburbCity = values.shipping_suburb_city;
		shippingState = values.shipping_state;
		shippingPhone = values.shipping_phone;
		shippingFax = values.shipping_fax;
		saveToAddressBook = values.save_to_address_book;
		taxReference = values.tax_reference;
		customerInstructions = values.customer_instructions;
		internalNotes = values.internal_notes;
		taxInclusive = values.tax_inclusive;
		taxRate = values.tax_rate;
		shippingWeight = values.shipping_weight;
		shippingOption = values.shipping_option;
		shippingDiscountAmount = values.shipping_discount_amount;
		shippingDiscountPercent = values.shipping_discount_percent;
		shippingCost = values.shipping_cost;
		taxFreeShipping = values.tax_free_shipping;
		signatureRequired = values.signature_required;
		surchargePercent = values.surcharge_percent;
		amountPaid = values.amount_paid;
		lines =
			values.lines.length > 0
				? values.lines.map((item) => ({ ...item }))
				: [createEmptyOrderLine('line-1')];
	}

	let lastSyncedValues: OrderFormValues | null = null;
	let lastSyncedCustomer: CustomerSearchOption | null | undefined = undefined;

	$effect(() => {
		const nextValues = initialValues;
		const nextCustomer = initialCustomer;

		if (nextCustomer !== lastSyncedCustomer) {
			lastSyncedCustomer = nextCustomer;
			if (nextCustomer) {
				selectedCustomer = nextCustomer;
			} else if (!nextValues.customer_id) {
				selectedCustomer = null;
			}
		}

		if (nextValues !== lastSyncedValues) {
			lastSyncedValues = nextValues;
			if (!nextCustomer && !nextValues.customer_id) {
				selectedCustomer = null;
			}
			applyFormValues(nextValues);
		}
	});

	function snapshotCurrentValues(): OrderFormValues {
		return {
			customer_id: customerId,
			shipping_address_id: shippingAddressId,
			create_new_customer: creatingNewCustomer,
			new_customer_username: newCustomerUsername,
			new_customer_password: newCustomerPassword,
			new_customer_internal_note: newCustomerInternalNote,
			new_customer_user_group: newCustomerUserGroup,
			new_customer_is_active: newCustomerIsActive,
			sales_channel: salesChannel,
			order_type: orderType,
			status: orderStatus,
			doc_template: docTemplate,
			billing_first_name: billingFirstName,
			billing_last_name: billingLastName,
			billing_company: billingCompany,
			billing_street_address: billingStreetAddress,
			billing_street_address_2: billingStreetAddress2,
			billing_country: billingCountry,
			billing_postal_code: billingPostalCode,
			billing_suburb_city: billingSuburbCity,
			billing_state: billingState,
			billing_phone: billingPhone,
			billing_fax: billingFax,
			billing_email: billingEmail,
			save_to_account: saveToAccount,
			purchase_order_number: purchaseOrderNumber,
			date_required: dateRequired,
			shipping_first_name: shippingFirstName,
			shipping_last_name: shippingLastName,
			shipping_company: shippingCompany,
			shipping_street_address: shippingStreetAddress,
			shipping_street_address_2: shippingStreetAddress2,
			shipping_country: shippingCountry,
			shipping_postal_code: shippingPostalCode,
			shipping_suburb_city: shippingSuburbCity,
			shipping_state: shippingState,
			shipping_phone: shippingPhone,
			shipping_fax: shippingFax,
			save_to_address_book: saveToAddressBook,
			tax_reference: taxReference,
			customer_instructions: customerInstructions,
			internal_notes: internalNotes,
			tax_inclusive: taxInclusive,
			tax_rate: taxRate,
			shipping_weight: shippingWeight,
			shipping_option: shippingOption,
			shipping_discount_amount: shippingDiscountAmount,
			shipping_discount_percent: shippingDiscountPercent,
			shipping_cost: shippingCost,
			tax_free_shipping: taxFreeShipping,
			signature_required: signatureRequired,
			surcharge_percent: surchargePercent,
			amount_paid: amountPaid,
			lines
		};
	}

	function handleSelectCustomer(customer: CustomerSearchOption) {
		creatingNewCustomer = false;
		selectedCustomer = customer;
		const updated = applyCustomerToOrderFormValues(snapshotCurrentValues(), customer);
		applyFormValues(updated);
	}

	function handleClearCustomer() {
		selectedCustomer = null;
		customerId = null;
		shippingAddressId = null;
		saveToAccount = false;
		saveToAddressBook = false;
	}

	function handleToggleCreateNew() {
		if (!creatingNewCustomer) {
			selectedCustomer = null;
			customerId = null;
			shippingAddressId = null;
			saveToAccount = false;
			creatingNewCustomer = true;
		} else {
			creatingNewCustomer = false;
		}
	}

	function handleSelectAddressBook(addressId: number | null) {
		const addresses = selectedCustomer?.shipping_addresses ?? [];
		const match = addressId ? (addresses.find((a) => a.id === addressId) ?? null) : null;
		const updated = applyShippingAddressToOrderFormValues(
			snapshotCurrentValues(),
			match,
			selectedCustomer?.company ?? ''
		);
		applyFormValues(updated);
	}

	function handleCopyBillingToShipping() {
		shippingFirstName = billingFirstName;
		shippingLastName = billingLastName;
		shippingCompany = billingCompany;
		shippingStreetAddress = billingStreetAddress;
		shippingStreetAddress2 = billingStreetAddress2;
		shippingCountry = billingCountry;
		shippingPostalCode = billingPostalCode;
		shippingSuburbCity = billingSuburbCity;
		shippingState = billingState;
		shippingPhone = billingPhone;
		shippingFax = billingFax;
	}

	const serializedLines = $derived(JSON.stringify(lines));

	const totals = $derived(
		calculateOrderTotals(lines, {
			taxInclusive,
			taxRate,
			shippingCost,
			shippingDiscountAmount,
			taxFreeShipping,
			surchargePercent,
			amountPaid
		})
	);

	const submitLabel = $derived(
		submitting
			? mode === 'create'
				? `Saving ${orderType}...`
				: `Updating ${orderType}...`
			: mode === 'create'
				? `Save ${orderType}`
				: `Update ${orderType}`
	);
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
	<input type="hidden" name="customer_id" value={customerId ?? ''} />
	<input type="hidden" name="shipping_address_id" value={shippingAddressId ?? ''} />
	<input type="hidden" name="create_new_customer" value={creatingNewCustomer ? 'true' : 'false'} />
	<input type="hidden" name="tax_rate" value={taxRate} />
	<input type="hidden" name="amount_paid" value={amountPaid} />
	<input type="hidden" name="orderLinesJson" value={serializedLines} />
	{#if mode === 'create'}
		<input type="hidden" name="status" value={orderStatus} />
	{/if}

	{#if formError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{formError}
		</div>
	{/if}

	{#if mode === 'edit'}
		<section class="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-xs sm:px-6">
			<div>
				<h2 class="text-sm font-semibold text-slate-900">Order Status</h2>
				<p class="text-xs text-slate-500">Update fulfillment or approval stage for this record.</p>
			</div>
			<div class="w-full sm:w-56">
				<label for="order-status-select" class="sr-only">Order Status</label>
				<select
					id="order-status-select"
					name="status"
					bind:value={orderStatus}
					class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				>
					{#each ORDER_STATUS_OPTIONS as statusOption (statusOption)}
						<option value={statusOption}>{statusOption}</option>
					{/each}
				</select>
			</div>
		</section>
	{/if}

	<CustomerPickerSection
		{selectedCustomer}
		{creatingNewCustomer}
		bind:newCustomerUsername
		bind:newCustomerPassword
		bind:newCustomerInternalNote
		bind:newCustomerUserGroup
		bind:newCustomerIsActive
		{fieldErrors}
		onSelectCustomer={handleSelectCustomer}
		onClearCustomer={handleClearCustomer}
		onToggleCreateNew={handleToggleCreateNew}
	/>

	<OrderLinesSection
		{mode}
		bind:lines
		bind:taxInclusive
		{taxRate}
		lineError={fieldErrors.lines ?? null}
	/>

	<AddressDetailsSection
		{customerId}
		{creatingNewCustomer}
		bind:shippingAddressId
		shippingAddresses={selectedCustomer?.shipping_addresses ?? []}
		bind:salesChannel
		bind:orderType
		bind:docTemplate
		bind:billingFirstName
		bind:billingLastName
		bind:billingCompany
		bind:billingStreetAddress
		bind:billingStreetAddress2
		bind:billingCountry
		bind:billingPostalCode
		bind:billingSuburbCity
		bind:billingState
		bind:billingPhone
		bind:billingFax
		bind:billingEmail
		bind:saveToAccount
		bind:purchaseOrderNumber
		bind:dateRequired
		bind:shippingFirstName
		bind:shippingLastName
		bind:shippingCompany
		bind:shippingStreetAddress
		bind:shippingStreetAddress2
		bind:shippingCountry
		bind:shippingPostalCode
		bind:shippingSuburbCity
		bind:shippingState
		bind:shippingPhone
		bind:shippingFax
		bind:saveToAddressBook
		bind:taxReference
		{fieldErrors}
		onSelectAddressBook={handleSelectAddressBook}
		onCopyBillingToShipping={handleCopyBillingToShipping}
	/>

	<OrderShippingAndTotalsSection
		bind:customerInstructions
		bind:internalNotes
		bind:shippingWeight
		bind:shippingOption
		bind:shippingDiscountAmount
		bind:shippingDiscountPercent
		bind:shippingCost
		bind:taxFreeShipping
		bind:signatureRequired
		bind:surchargePercent
		{totals}
		{fieldErrors}
	/>

	<div class="flex flex-col-reverse gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-end">
		<a
			href={cancelHref}
			class="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
		>
			Cancel
		</a>
		<button
			type="submit"
			disabled={submitting}
			class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
		>
			{submitLabel}
		</button>
	</div>
</form>
