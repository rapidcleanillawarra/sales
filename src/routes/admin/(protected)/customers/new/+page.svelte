<script lang="ts">
	import CustomerForm from '#lib/components/customers/CustomerForm.svelte';
	import {
		MAROPOST_USERNAME_MAX_LENGTH,
		createEmptyCustomerFormValues
	} from '#lib/customers/constants.ts';
	import { buildCustomerDraftStorageKey } from '#lib/customers/draft-storage.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const draftStorageKey = $derived(buildCustomerDraftStorageKey(data.user?.id));
	const initialValues = $derived(
		form?.values ?? {
			...createEmptyCustomerFormValues(),
			account_manager_id: data.defaultAccountManagerId
		}
	);
</script>

<svelte:head>
	<title>New Customer — Sales Admin</title>
</svelte:head>

<div class="space-y-6">
	<div>
		<nav class="flex items-center gap-2 text-xs font-medium text-slate-500" aria-label="Breadcrumb">
			<a href="/admin/customers" class="hover:text-slate-900">Customers</a>
			<span aria-hidden="true">/</span>
			<span class="text-slate-900">New Customer</span>
		</nav>
		<h1 class="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
			Add Customer
		</h1>
		<p class="mt-1 text-sm text-slate-600">
			Create a new customer profile with billing and shipping addresses.
		</p>
	</div>

	{#if !data.isMaropostConfigured}
		<div class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
			Maropost API credentials are not configured. New customers will save to the local database and be marked <strong>Sync Failed</strong> until configured.
		</div>
	{:else}
		<div class="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-xs">
			Newly created customers are saved to the local database and automatically pushed to Maropost (<code class="rounded bg-slate-100 px-1 py-0.5">AddCustomer</code>).
		</div>
	{/if}

	<CustomerForm
		mode="create"
		{initialValues}
		usernameMaxLength={MAROPOST_USERNAME_MAX_LENGTH}
		accountManagers={data.accountManagers}
		fieldErrors={form?.fieldErrors ?? {}}
		formError={form?.error ?? null}
		cancelHref={data.returnTo ?? '/admin/customers'}
		{draftStorageKey}
		defaultAccountManagerId={data.defaultAccountManagerId}
		showPaymentDetails={false}
		checkMaropostDuplicates={true}
	/>
</div>
