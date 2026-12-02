<script lang="ts">
	import {
		AU_STATE_OPTIONS,
		COUNTRY_OPTIONS,
		CUSTOMER_FIELD_LIMITS,
		type ShippingAddressDraft,
		type ShippingAddressStatus
	} from '#lib/customers/constants.ts';

	interface BillingFallback {
		contactName: string;
		street_address: string;
		street_address_2: string;
		suburb_city: string;
		state: string;
		postal_code: string;
		country: string;
		phone: string;
		fax: string;
	}

	interface Props {
		open: boolean;
		initialAddress: ShippingAddressDraft | null;
		billingFallback: BillingFallback;
		onSave: (draft: ShippingAddressDraft) => void;
		onClose: () => void;
	}

	let { open, initialAddress, billingFallback, onSave, onClose }: Props = $props();

	let title = $state('');
	let contactName = $state('');
	let streetAddress = $state('');
	let streetAddress2 = $state('');
	let suburbCity = $state('');
	let stateValue = $state('');
	let postalCode = $state('');
	let country = $state('Australia');
	let phone = $state('');
	let fax = $state('');
	let status = $state<ShippingAddressStatus>('active');
	let modalError = $state<string | null>(null);

	const isEditing = $derived(initialAddress !== null);
	const countryChoices = $derived(
		COUNTRY_OPTIONS.includes(country as (typeof COUNTRY_OPTIONS)[number])
			? [...COUNTRY_OPTIONS]
			: [country, ...COUNTRY_OPTIONS]
	);

	$effect(() => {
		if (!open) return;

		modalError = null;
		if (initialAddress) {
			title = initialAddress.title;
			contactName = initialAddress.contact_name;
			streetAddress = initialAddress.street_address;
			streetAddress2 = initialAddress.street_address_2;
			suburbCity = initialAddress.suburb_city;
			stateValue = initialAddress.state;
			postalCode = initialAddress.postal_code;
			country = initialAddress.country || 'Australia';
			phone = initialAddress.phone;
			fax = initialAddress.fax;
			status = initialAddress.status;
		} else {
			title = '';
			contactName = billingFallback.contactName;
			streetAddress = '';
			streetAddress2 = '';
			suburbCity = '';
			stateValue = '';
			postalCode = '';
			country = billingFallback.country || 'Australia';
			phone = '';
			fax = '';
			status = 'active';
		}

		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			document.body.style.overflow = previousOverflow;
		};
	});

	function copyFromBilling() {
		if (!contactName.trim() && billingFallback.contactName.trim()) {
			contactName = billingFallback.contactName.trim();
		}
		if (!title.trim() && contactName.trim()) {
			title = contactName.trim();
		}
		streetAddress = billingFallback.street_address;
		streetAddress2 = billingFallback.street_address_2;
		suburbCity = billingFallback.suburb_city;
		stateValue = billingFallback.state;
		postalCode = billingFallback.postal_code;
		country = billingFallback.country || 'Australia';
		if (!phone.trim()) phone = billingFallback.phone;
		if (!fax.trim()) fax = billingFallback.fax;
	}

	function handleSave() {
		const trimmedTitle = title.trim();
		const trimmedContactName = contactName.trim();

		if (!trimmedTitle) {
			modalError = 'Shipping Address Title is required.';
			return;
		}
		if (!trimmedContactName) {
			modalError = 'Name is required.';
			return;
		}

		const clientKey =
			initialAddress?.clientKey ??
			(typeof crypto !== 'undefined' && 'randomUUID' in crypto
				? `addr-${crypto.randomUUID()}`
				: `addr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

		onSave({
			clientKey,
			id: initialAddress?.id ?? null,
			title: trimmedTitle,
			contact_name: trimmedContactName,
			street_address: streetAddress.trim(),
			street_address_2: streetAddress2.trim(),
			suburb_city: suburbCity.trim(),
			state: stateValue.trim(),
			postal_code: postalCode.trim(),
			country: country.trim() || 'Australia',
			phone: phone.trim(),
			fax: fax.trim(),
			status
		});
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (open && e.key === 'Escape') {
			e.stopPropagation();
			onClose();
		}
	}}
/>

{#if open}
	<div class="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
		<button
			type="button"
			aria-label="Close shipping address modal"
			onclick={onClose}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="shipping-modal-title"
			class="relative z-10 flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-xl sm:max-w-2xl sm:rounded-xl"
		>
			<div class="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
				<div>
					<h3 id="shipping-modal-title" class="text-base font-semibold text-slate-900">
						{isEditing ? 'Edit Shipping Address' : 'Add New Shipping Address'}
					</h3>
					<p class="mt-0.5 text-xs text-slate-500">
						Configure the delivery address and contact details for this customer.
					</p>
				</div>
				<button
					type="button"
					onclick={onClose}
					aria-label="Close"
					class="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
					</svg>
				</button>
			</div>

			<div class="flex-1 space-y-4 overflow-y-auto p-5">
				<div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
					<span class="text-xs text-slate-600">Need the same details as billing?</span>
					<button
						type="button"
						onclick={copyFromBilling}
						class="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
					>
						Copy from Billing Address
					</button>
				</div>

				{#if modalError}
					<div class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
						{modalError}
					</div>
				{/if}

				<div class="grid gap-4 sm:grid-cols-2">
					<div>
						<label for="ship-title" class="block text-sm font-medium text-slate-700">
							Shipping Address Title <span class="text-red-600">*</span>
						</label>
						<input
							id="ship-title"
							type="text"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_title}
							bind:value={title}
							placeholder="e.g. Warehouse, Head Office"
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>

					<div>
						<label for="ship-contact-name" class="block text-sm font-medium text-slate-700">
							Name <span class="text-red-600">*</span>
						</label>
						<input
							id="ship-contact-name"
							type="text"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_contact_name}
							bind:value={contactName}
							placeholder="Recipient or company name"
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>

					<div class="sm:col-span-2">
						<label for="ship-street-1" class="block text-sm font-medium text-slate-700">
							Shipping Street Address
						</label>
						<input
							id="ship-street-1"
							type="text"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_street_address}
							bind:value={streetAddress}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<p class="mt-1 text-xs text-slate-500">
							{Math.max(0, CUSTOMER_FIELD_LIMITS.shipping_street_address - streetAddress.length)} characters left.
						</p>
					</div>

					<div class="sm:col-span-2">
						<label for="ship-street-2" class="block text-sm font-medium text-slate-700">
							Street Address 2
						</label>
						<input
							id="ship-street-2"
							type="text"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_street_address_2}
							bind:value={streetAddress2}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<p class="mt-1 text-xs text-slate-500">
							{Math.max(0, CUSTOMER_FIELD_LIMITS.shipping_street_address_2 - streetAddress2.length)} characters left.
						</p>
					</div>

					<div>
						<label for="ship-suburb" class="block text-sm font-medium text-slate-700">
							Suburb / City
						</label>
						<input
							id="ship-suburb"
							type="text"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_suburb_city}
							bind:value={suburbCity}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>

					<div>
						<label for="ship-state" class="block text-sm font-medium text-slate-700">
							State
						</label>
						<input
							id="ship-state"
							type="text"
							list="shipping-au-states"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_state}
							bind:value={stateValue}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<datalist id="shipping-au-states">
							{#each AU_STATE_OPTIONS as stateCode (stateCode)}
								<option value={stateCode}></option>
							{/each}
						</datalist>
					</div>

					<div>
						<label for="ship-postal" class="block text-sm font-medium text-slate-700">
							Postal Code
						</label>
						<input
							id="ship-postal"
							type="text"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_postal_code}
							bind:value={postalCode}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>

					<div>
						<label for="ship-country" class="block text-sm font-medium text-slate-700">
							Country
						</label>
						<select
							id="ship-country"
							bind:value={country}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each countryChoices as c (c)}
								<option value={c}>{c}</option>
							{/each}
						</select>
					</div>

					<div>
						<label for="ship-phone" class="block text-sm font-medium text-slate-700">
							Phone
						</label>
						<input
							id="ship-phone"
							type="text"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_phone}
							bind:value={phone}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>

					<div>
						<label for="ship-fax" class="block text-sm font-medium text-slate-700">
							Fax
						</label>
						<input
							id="ship-fax"
							type="text"
							maxlength={CUSTOMER_FIELD_LIMITS.shipping_fax}
							bind:value={fax}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
					</div>

					<div>
						<label for="ship-status" class="block text-sm font-medium text-slate-700">
							Status
						</label>
						<select
							id="ship-status"
							bind:value={status}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							<option value="active">Active</option>
							<option value="inactive">Inactive</option>
						</select>
					</div>
				</div>
			</div>

			<div class="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
				<button
					type="button"
					onclick={onClose}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
				>
					Cancel
				</button>
				<button
					type="button"
					onclick={handleSave}
					class="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
				>
					{isEditing ? 'Update Address' : 'Add Address'}
				</button>
			</div>
		</div>
	</div>
{/if}
