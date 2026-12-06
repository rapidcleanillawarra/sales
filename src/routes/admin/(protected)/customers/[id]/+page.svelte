<script lang="ts">
	import { enhance } from '$app/forms';
	import CustomerForm from '#lib/components/customers/CustomerForm.svelte';
	import {
		CUSTOMER_FIELD_LIMITS,
		MAROPOST_SYNC_STATUS_LABELS,
		MAROPOST_USERNAME_MAX_LENGTH,
		type CustomerFormValues,
		type MaropostSyncStatus
	} from '#lib/customers/constants.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let deleteModalOpen = $state(false);
	let deleting = $state(false);
	let syncActionPending = $state(false);

	const initialValues: CustomerFormValues = $derived(
		form && 'values' in form && form.values
			? (form.values as CustomerFormValues)
			: data.initialValues
	);
	const fieldErrors: Record<string, string> = $derived(
		form && 'fieldErrors' in form && form.fieldErrors
			? (form.fieldErrors as Record<string, string>)
			: {}
	);
	const formError: string | null = $derived(
		form && 'error' in form && typeof form.error === 'string' ? form.error : null
	);
	const usernameMaxLength = $derived(
		data.maropostLinked || data.maropostSyncStatus === 'local_only'
			? CUSTOMER_FIELD_LIMITS.username
			: MAROPOST_USERNAME_MAX_LENGTH
	);

	function syncBadgeClass(status: MaropostSyncStatus): string {
		switch (status) {
			case 'synced':
				return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
			case 'failed':
				return 'bg-red-50 text-red-700 ring-red-600/20';
			case 'pending':
				return 'bg-amber-50 text-amber-800 ring-amber-600/20';
			default:
				return 'bg-slate-100 text-slate-600 ring-slate-500/20';
		}
	}

	function formatDateTime(iso: string | null): string {
		if (!iso) return 'Never';
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return iso;
		return date.toLocaleString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}
</script>

<svelte:head>
	<title>{data.displayName} — Customers — Sales Admin</title>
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
				<a href="/admin/customers" class="hover:text-slate-900">Customers</a>
				<span aria-hidden="true">/</span>
				<span class="text-slate-900">{data.displayName}</span>
			</nav>

			<div class="mt-2 flex flex-wrap items-center gap-2.5">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
					{data.displayName}
				</h1>
				<span class="inline-flex items-center rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-medium text-slate-700">
					@{data.username}
				</span>
			</div>
		</div>

		<button
			type="button"
			onclick={() => (deleteModalOpen = true)}
			class="inline-flex min-h-10 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-100"
		>
			Delete Customer
		</button>
	</div>

	{#if form && 'actionNotice' in form && form.actionNotice}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			{form.actionNotice}
		</div>
	{:else if form && 'success' in form && form.success}
		{#if form.maropostSynced === false}
			<div class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
				<p class="font-semibold">Customer saved locally, but Maropost sync failed.</p>
				{#if form.maropostError}
					<p class="mt-1 text-xs text-amber-800">{form.maropostError}</p>
				{/if}
			</div>
		{:else if form.maropostSynced === true}
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				Customer updated locally and synced to Maropost.
			</div>
		{:else}
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				Customer updated locally.
			</div>
		{/if}
	{:else if data.created}
		{#if data.maropostParam === 'failed' || data.maropostSyncStatus === 'failed'}
			<div class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
				<p class="font-semibold">Customer created locally, but initial Maropost sync failed.</p>
				{#if data.maropostSyncError}
					<p class="mt-1 text-xs text-amber-800">{data.maropostSyncError}</p>
				{/if}
			</div>
		{:else if data.maropostParam === 'synced'}
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				Customer created locally and synced to Maropost.
			</div>
		{:else}
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				Customer created successfully.
			</div>
		{/if}
	{/if}

	<!-- Maropost Sync Card -->
	<section class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
		<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div class="space-y-1">
				<div class="flex flex-wrap items-center gap-2">
					<h2 class="text-sm font-semibold text-slate-900">Maropost Sync</h2>
					<span
						class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {syncBadgeClass(data.maropostSyncStatus)}"
					>
						{MAROPOST_SYNC_STATUS_LABELS[data.maropostSyncStatus]}
					</span>
					{#if data.maropostCustomerId}
						<span class="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
							ID: {data.maropostCustomerId}
						</span>
					{/if}
				</div>
				<p class="text-xs text-slate-500">
					{#if data.maropostSyncStatus === 'local_only'}
						Pre-existing local customer. Edits save locally unless you explicitly push it to Maropost.
					{:else}
						Last synced: <span class="font-medium text-slate-700">{formatDateTime(data.maropostLastSyncedAt)}</span>
					{/if}
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				{#if data.maropostSyncStatus === 'failed'}
					<form
						method="POST"
						action="?/retrySync"
						use:enhance={() => {
							syncActionPending = true;
							return async ({ update }) => {
								syncActionPending = false;
								await update();
							};
						}}
					>
						<button
							type="submit"
							disabled={syncActionPending || !data.isMaropostConfigured}
							class="inline-flex min-h-9 items-center justify-center rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
						>
							{syncActionPending ? 'Retrying...' : 'Retry Sync to Maropost'}
						</button>
					</form>
				{:else if data.maropostSyncStatus === 'local_only'}
					<form
						method="POST"
						action="?/pushToMaropost"
						use:enhance={() => {
							syncActionPending = true;
							return async ({ update }) => {
								syncActionPending = false;
								await update();
							};
						}}
					>
						<button
							type="submit"
							disabled={syncActionPending || !data.isMaropostConfigured}
							class="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
						>
							{syncActionPending ? 'Pushing...' : 'Push to Maropost'}
						</button>
					</form>
				{/if}

				{#if data.maropostLinked || data.maropostSyncStatus === 'failed'}
					<form
						method="POST"
						action="?/refreshFromMaropost"
						use:enhance={() => {
							syncActionPending = true;
							return async ({ update }) => {
								syncActionPending = false;
								await update();
							};
						}}
					>
						<button
							type="submit"
							disabled={syncActionPending || !data.isMaropostConfigured}
							class="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
						>
							{syncActionPending ? 'Refreshing...' : 'Refresh from Maropost'}
						</button>
					</form>
				{/if}
			</div>
		</div>

		{#if data.maropostSyncStatus === 'failed' && data.maropostSyncError}
			<div class="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700" role="alert">
				<span class="font-semibold">Last sync error:</span> {data.maropostSyncError}
			</div>
		{/if}
	</section>

	<CustomerForm
		mode="edit"
		action="?/update"
		{initialValues}
		hasPassword={data.hasPassword}
		usernameLocked={data.maropostLinked}
		{usernameMaxLength}
		accountManagers={data.accountManagers}
		{fieldErrors}
		{formError}
		cancelHref="/admin/customers"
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
			aria-labelledby="edit-delete-customer-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="edit-delete-customer-title" class="text-lg font-semibold text-slate-900">
				Delete Customer
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Are you sure you want to delete{' '}
				<span class="font-semibold text-slate-900">{data.displayName}</span>?
				This will permanently remove the customer and all associated shipping addresses.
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
					{deleting ? 'Deleting...' : 'Delete Customer'}
				</button>
			</form>
		</div>
	</div>
{/if}
