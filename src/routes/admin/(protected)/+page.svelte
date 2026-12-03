<script lang="ts">
	import { isSuperAdmin, ROLE_LABELS } from '#lib/auth/rbac.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const superadmin = $derived(isSuperAdmin(data.role));
</script>

<svelte:head>
	<title>Admin Dashboard — Sales</title>
</svelte:head>

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
		<div class="min-w-0">
			<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Dashboard</h1>
			<p class="mt-1 text-sm text-slate-600">
				Welcome back, <span class="font-medium break-words text-slate-900">{data.user.email ?? 'Admin'}</span>.
			</p>
		</div>

		<span
			class="inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset {superadmin
				? 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
				: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'}"
		>
			Role: {ROLE_LABELS[data.role]}
		</span>
	</div>

	<div class="grid gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
		<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
			<p class="text-sm font-medium text-slate-500">Customers</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-slate-900 sm:text-3xl">
				{data.customerCount}
			</p>
			<p class="mt-1 text-xs text-slate-500">
				Manage customer accounts, addresses, and payment terms
			</p>
			<a
				href="/admin/customers"
				class="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 sm:min-h-0 sm:w-auto sm:px-3.5 sm:py-2 sm:text-xs"
			>
				Manage Customers
			</a>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
			<p class="text-sm font-medium text-slate-500">Active Orders</p>
			<p class="mt-2 text-2xl font-bold tabular-nums text-slate-900 sm:text-3xl">
				{data.activeOrderCount}
			</p>
			<p class="mt-1 text-xs text-slate-500">Accessible to Superadmin and Sales roles</p>
			<div class="mt-4 flex flex-wrap gap-2">
				<a
					href="/admin/orders"
					class="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 sm:min-h-0 sm:flex-none sm:px-3.5 sm:py-2 sm:text-xs"
				>
					Manage Orders
				</a>
				<a
					href="/admin/orders/new"
					class="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-0 sm:flex-none sm:px-3.5 sm:py-2 sm:text-xs"
				>
					New Order
				</a>
			</div>
		</div>

		{#if superadmin}
			<div class="rounded-xl border border-indigo-200 bg-indigo-50/40 p-5 shadow-xs sm:col-span-2 sm:p-6 lg:col-span-1">
				<p class="text-sm font-medium text-indigo-900">Access Control</p>
				<p class="mt-2 text-base font-semibold text-slate-900">Users &amp; Roles</p>
				<p class="mt-1 text-xs text-slate-600">
					Assign or revoke <code class="rounded bg-white px-1 py-0.5">superadmin</code>,
					<code class="rounded bg-white px-1 py-0.5">sales</code>, and
					<code class="rounded bg-white px-1 py-0.5">customer</code> roles.
				</p>
				<a
					href="/admin/users"
					class="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 sm:min-h-0 sm:w-auto sm:px-3.5 sm:py-2 sm:text-xs"
				>
					Manage Users &amp; Roles
				</a>
			</div>
		{:else}
			<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:col-span-2 sm:p-6 lg:col-span-1">
				<p class="text-sm font-medium text-slate-500">Role Permissions</p>
				<p class="mt-2 text-base font-semibold text-slate-900">Sales Workspace</p>
				<p class="mt-1 text-xs text-slate-500">
					You have access to sales operations. User role management is restricted to Superadmins.
				</p>
			</div>
		{/if}
	</div>
</div>
