<script lang="ts">
	import { isSuperAdmin } from '#lib/auth/rbac.ts';
	import OrderForm from '#lib/components/orders/OrderForm.svelte';
	import { buildOrderDraftStorageKey } from '#lib/orders/draft-storage.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const initialValues = $derived(form?.values ?? data.initialValues);
	const initialCustomer = $derived(data.initialCustomer);
	const draftStorageKey = $derived(buildOrderDraftStorageKey(data.user?.id));
	const canManageShipping = $derived(isSuperAdmin(data.role));
</script>

<svelte:head>
	<title>Add sales order or quote — Sales Admin</title>
</svelte:head>

<div class="space-y-6">
	<div>
		<nav class="flex items-center gap-2 text-xs font-medium text-slate-500" aria-label="Breadcrumb">
			<a href="/admin/orders" class="hover:text-slate-900">Orders &amp; Quotes</a>
			<span aria-hidden="true">/</span>
			<span class="text-slate-900">Add sales order or quote</span>
		</nav>
		<h1 class="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
			Add sales order or quote
		</h1>
	</div>

	<OrderForm
		mode="create"
		{initialValues}
		{initialCustomer}
		shippingOptions={data.shippingOptions}
		{canManageShipping}
		fieldErrors={form?.fieldErrors ?? {}}
		formError={form?.error ?? null}
		initialSkipReview={form?.skipReview ?? false}
		initialSkipCustomerConfirmation={form?.skipCustomerConfirmation ?? false}
		cancelHref="/admin/orders"
		{draftStorageKey}
	/>
</div>
