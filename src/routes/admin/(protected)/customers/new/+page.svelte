<script lang="ts">
	import CustomerForm from '#lib/components/customers/CustomerForm.svelte';
	import { createEmptyCustomerFormValues } from '#lib/customers/constants.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const initialValues = $derived(form?.values ?? createEmptyCustomerFormValues());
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
			Create a new customer profile with billing, shipping addresses, and payment defaults.
		</p>
	</div>

	<CustomerForm
		mode="create"
		{initialValues}
		accountManagers={data.accountManagers}
		fieldErrors={form?.fieldErrors ?? {}}
		formError={form?.error ?? null}
		cancelHref={data.returnTo ?? '/admin/customers'}
	/>
</div>
