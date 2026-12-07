<script lang="ts">
	import { enhance } from '$app/forms';
	import { isSuperAdmin } from '#lib/auth/rbac.ts';
	import OrderForm from '#lib/components/orders/OrderForm.svelte';
	import { isOrderLockedForRole, type OrderFormValues } from '#lib/orders/constants.ts';
	import { buildOrderDraftStorageKey, clearOrderDraft } from '#lib/orders/draft-storage.ts';
	import { clearLocalLineImagesForScope } from '#lib/orders/local-image-storage.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let deleteModalOpen = $state(false);
	let deleting = $state(false);
	let reviewModalOpen = $state(false);
	let reviewModalDismissedForOrderId = $state<number | null>(null);
	let startingReview = $state(false);

	const canManageShipping = $derived(isSuperAdmin(data.role));
	const isSuperadminUser = $derived(isSuperAdmin(data.role));
	const isReadOnlyForSales = $derived(isOrderLockedForRole(data.status, data.role));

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

	const formError: string | null = $derived(
		form && 'error' in form && typeof form.error === 'string' ? form.error : null
	);

	const updateSucceeded = $derived(Boolean(form && 'success' in form && form.success));
	const reviewJustStarted = $derived(Boolean(form && 'reviewStarted' in form && form.reviewStarted));
	const reviewAction = $derived(
		form && 'reviewAction' in form && typeof form.reviewAction === 'string'
			? form.reviewAction
			: null
	);
	const quoteReadyNotification = $derived(
		form &&
			'quoteReadyNotification' in form &&
			form.quoteReadyNotification &&
			typeof form.quoteReadyNotification === 'object'
			? (form.quoteReadyNotification as {
					attempted?: boolean;
					sent?: boolean;
					recipientEmail?: string | null;
					warning?: string | null;
				})
			: null
	);

	$effect(() => {
		if (data.created) {
			const storageKey = buildOrderDraftStorageKey(data.user?.id);
			clearOrderDraft(storageKey);
			void clearLocalLineImagesForScope(storageKey);
		}
	});

	$effect(() => {
		if (
			isSuperadminUser &&
			data.status === 'For Review' &&
			reviewModalDismissedForOrderId !== data.orderId
		) {
			reviewModalOpen = true;
		} else if (data.status !== 'For Review') {
			reviewModalOpen = false;
		}
	});

	function dismissReviewModal() {
		if (startingReview) return;
		reviewModalDismissedForOrderId = data.orderId;
		reviewModalOpen = false;
	}

	function statusBadgeClass(status: string): string {
		switch (status) {
			case 'Completed':
			case 'Dispatched':
				return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
			case 'Cancelled':
				return 'bg-red-50 text-red-700 ring-red-600/20';
			case 'Under Review':
				return 'bg-sky-50 text-sky-700 ring-sky-600/20';
			case 'Quote Ready':
				return 'bg-teal-50 text-teal-700 ring-teal-600/20';
			case 'For Review':
			case 'Pending':
				return 'bg-amber-50 text-amber-800 ring-amber-600/20';
			default:
				return 'bg-indigo-50 text-indigo-700 ring-indigo-600/20';
		}
	}
</script>

<svelte:head>
	<title>{data.orderNumber} — Orders &amp; Quotes — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			if (reviewModalOpen && !startingReview) {
				dismissReviewModal();
			} else if (deleteModalOpen && !deleting) {
				deleteModalOpen = false;
			}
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
				<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {statusBadgeClass(data.status)}">
					{data.status}
				</span>
			</div>
			<p class="mt-1 text-sm text-slate-600">{data.displayName}</p>
		</div>

		<div class="flex flex-wrap items-center gap-2">
			{#if isSuperadminUser && data.status === 'For Review'}
				<button
					type="button"
					onclick={() => (reviewModalOpen = true)}
					class="inline-flex min-h-10 items-center justify-center rounded-lg bg-sky-600 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-700"
				>
					Start Review
				</button>
			{/if}

			{#if !isReadOnlyForSales}
				<button
					type="button"
					onclick={() => (deleteModalOpen = true)}
					class="inline-flex min-h-10 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-100"
				>
					Delete {data.orderType}
				</button>
			{/if}
		</div>
	</div>

	{#if isReadOnlyForSales}
		<div class="rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900" role="status">
			This order is currently <strong>Under Review</strong> by an administrator. Editing is locked for sales users.
		</div>
	{/if}

	{#if reviewJustStarted}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Review started. This order is now <strong>Under Review</strong> and locked for sales users.
		</div>
	{:else if updateSucceeded && reviewAction === 'quote_ready'}
		<div class="space-y-2">
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				Status changed to <strong>Quote Ready</strong>.
				{#if quoteReadyNotification?.sent && quoteReadyNotification.recipientEmail}
					Notification email sent to <strong>{quoteReadyNotification.recipientEmail}</strong>.
				{:else if quoteReadyNotification?.sent}
					Notification email sent to the order creator.
				{/if}
			</div>
			{#if quoteReadyNotification && !quoteReadyNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Order saved as <strong>Quote Ready</strong>, but the notification email could not be sent:
					{quoteReadyNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if updateSucceeded && reviewAction === 'save_draft'}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Draft saved. This order remains <strong>Under Review</strong>.
		</div>
	{:else if updateSucceeded && reviewAction === 'cancel'}
		<div class="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800" role="status">
			Order marked as <strong>Cancelled</strong>.
		</div>
	{:else if updateSucceeded}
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
		orderId={data.orderId}
		isSuperadmin={isSuperadminUser}
		action="?/update"
		{initialValues}
		{initialCustomer}
		creatorSummary={data.creatorSummary}
		shippingOptions={data.shippingOptions}
		{canManageShipping}
		readOnly={isReadOnlyForSales}
		canSetUnderReview={isSuperadminUser}
		{fieldErrors}
		{formError}
		cancelHref="/admin/orders"
	/>
</div>

{#if reviewModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close start review confirmation"
			onclick={dismissReviewModal}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="start-review-order-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="start-review-order-title" class="text-lg font-semibold text-slate-900">
				Start Reviewing {data.orderNumber}?
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Clicking <span class="font-semibold text-slate-900">Start Reviewing</span> will change the
				order status from <span class="font-semibold text-amber-800">For Review</span> to{' '}
				<span class="font-semibold text-sky-700">Under Review</span> and lock editing for all
				sales users while you review it.
			</p>

			<form
				method="POST"
				action="?/startReview"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					startingReview = true;
					return async ({ result, update }) => {
						startingReview = false;
						if (result.type === 'success') {
							reviewModalOpen = false;
							await update();
							toast.success('Review started', {
								message: `${data.orderNumber} is now Under Review.`
							});
							return;
						}
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to start reviewing this order.';
							toast.error('Unable to start review', { message: errMsg });
						} else if (result.type === 'error') {
							toast.error('Unable to start review', {
								message: 'An unexpected error occurred while starting review.'
							});
						}
						await update();
					};
				}}
			>
				<button
					type="button"
					disabled={startingReview}
					onclick={dismissReviewModal}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Not Now
				</button>
				<button
					type="submit"
					disabled={startingReview}
					class="min-h-10 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
				>
					{startingReview ? 'Starting Review...' : 'Start Reviewing'}
				</button>
			</form>
		</div>
	</div>
{/if}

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
