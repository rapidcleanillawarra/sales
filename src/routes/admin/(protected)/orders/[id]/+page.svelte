<script lang="ts">
	import { enhance } from '$app/forms';
	import { isSuperAdmin } from '#lib/auth/rbac.ts';
	import OrderForm from '#lib/components/orders/OrderForm.svelte';
	import type { OrderFormValues } from '#lib/orders/constants.ts';
	import { buildOrderDraftStorageKey, clearOrderDraft } from '#lib/orders/draft-storage.ts';
	import { clearLocalLineImagesForScope } from '#lib/orders/local-image-storage.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let deleteModalOpen = $state(false);
	let deleting = $state(false);

	const canManageShipping = $derived(isSuperAdmin(data.role));

	const initialValues: OrderFormValues = $derived(
		form && 'values' in form && form.values
			? (form.values as OrderFormValues)
			: data.initialValues
	);
	const initialCustomer = $derived(data.initialCustomer);

	const fieldErrors: Record<string, string> = $derived(
		form && 'fieldErrors' in form && form.fieldErrors
			? (form.fieldErrors as Record<string, string>)
			: {}
	);

	$effect(() => {
		if (data.created) {
			const storageKey = buildOrderDraftStorageKey(data.user?.id);
			clearOrderDraft(storageKey);
			void clearLocalLineImagesForScope(storageKey);
		}
	});
</script>

<svelte:head>
	<title>{data.orderNumber} — Orders &amp; Quotes — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && deleteModalOpen && !deleting) {
			deleteModalOpen = false;
		}
	}}
/>

<div class="space-y-6">
	<div class="flex flex-wrap items-start justify-between gap-4">
		<div>
			<nav class="flex items-center gap-2 text-xs font-medium text-slate-500" aria-label="Breadcrumb">
				<a href="/admin/orders" class="hover:text-slate-900">Orders &amp; Quotes</a>
				<span aria-hidden="true">/</span>
				<span class="text-slate-900">{data.orderNumber}</span>
			</nav>

			<div class="mt-2 flex flex-wrap items-center gap-2.5">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
					{data.orderNumber}
				</h1>
				<span class="inline-flex items-center rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-medium text-slate-700">
					{data.orderType}
				</span>
				<span class="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-600/20 ring-inset">
					{data.status}
				</span>
			</div>
			<p class="mt-1 text-sm text-slate-600">{data.displayName}</p>
		</div>

		<button
			type="button"
			onclick={() => (deleteModalOpen = true)}
			class="inline-flex min-h-10 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-100"
		>
			Delete {data.orderType}
		</button>
	</div>

	{#if form?.success}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			{data.orderType} updated successfully.
		</div>
	{:else if data.created}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			{data.status === 'For Review'
				? `${data.orderType} submitted for review.`
				: `${data.orderType} created successfully.`}
		</div>
	{/if}

	<OrderForm
		mode="edit"
		action="?/update"
		{initialValues}
		{initialCustomer}
		shippingOptions={data.shippingOptions}
		{canManageShipping}
		{fieldErrors}
		formError={form?.error ?? null}
		cancelHref="/admin/orders"
	/>
</div>

{#if deleteModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close delete confirmation"
			onclick={() => {
				if (!deleting) deleteModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="edit-delete-order-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="edit-delete-order-title" class="text-lg font-semibold text-slate-900">
				Delete {data.orderType}
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Are you sure you want to delete{' '}
				<span class="font-semibold text-slate-900">{data.orderNumber}</span>?
				This will permanently remove the order and all associated line items.
			</p>

			<form
				method="POST"
				action="?/delete"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					deleting = true;
					return async ({ update }) => {
						deleting = false;
						deleteModalOpen = false;
						await update();
					};
				}}
			>
				<button
					type="button"
					disabled={deleting}
					onclick={() => (deleteModalOpen = false)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={deleting}
					class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
				>
					{deleting ? 'Deleting...' : `Delete ${data.orderType}`}
				</button>
			</form>
		</div>
	</div>
{/if}
