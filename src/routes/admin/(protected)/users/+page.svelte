<script lang="ts">
	import { enhance } from '$app/forms';
	import { ROLE_LABELS } from '#lib/auth/rbac.ts';
	import type { PageProps } from './$types';

	type UserAccount = PageProps['data']['users'][number];

	let { data, form }: PageProps = $props();
	let savingUserId = $state<string | null>(null);
</script>

<svelte:head>
	<title>Users &amp; Roles — Sales Admin</title>
</svelte:head>

{#snippet roleBadge(role: string | null)}
	{#if role === 'superadmin'}
		<span
			class="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-indigo-700 ring-1 ring-indigo-600/20 ring-inset"
		>
			{ROLE_LABELS.superadmin}
		</span>
	{:else if role === 'sales'}
		<span
			class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
		>
			{ROLE_LABELS.sales}
		</span>
	{:else}
		<span
			class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-slate-600 ring-1 ring-slate-500/20 ring-inset"
		>
			No admin access
		</span>
	{/if}
{/snippet}

{#snippet roleForm(account: UserAccount, mobile: boolean)}
	<form
		method="POST"
		action="?/setRole"
		class={mobile
			? 'flex flex-col gap-2 min-[380px]:flex-row min-[380px]:items-center'
			: 'flex flex-wrap items-center gap-2'}
		use:enhance={() => {
			savingUserId = account.id;
			return async ({ update }) => {
				savingUserId = null;
				await update();
			};
		}}
	>
		<input type="hidden" name="userId" value={account.id} />
		<select
			name="role"
			aria-label="Role for {account.email}"
			value={account.role ?? 'none'}
			class="rounded-lg border border-slate-300 bg-white px-3 text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none {mobile
				? 'min-h-11 w-full flex-1 py-2 text-base'
				: 'py-1.5 text-sm'}"
		>
			<option value="superadmin">Superadmin</option>
			<option value="sales">Sales</option>
			<option value="none">No admin access</option>
		</select>
		<button
			type="submit"
			disabled={savingUserId === account.id}
			class="rounded-lg bg-slate-900 font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 {mobile
				? 'min-h-11 w-full shrink-0 px-4 py-2 text-sm min-[380px]:w-auto'
				: 'px-3 py-1.5 text-xs'}"
		>
			{savingUserId === account.id ? 'Saving...' : 'Save'}
		</button>
	</form>
{/snippet}

<div class="space-y-6">
	<div>
		<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Users &amp; Roles</h1>
		<p class="mt-1 text-sm text-slate-600">
			Manage admin portal access by assigning <code class="rounded bg-slate-200/70 px-1 py-0.5 text-xs">superadmin</code>
			or <code class="rounded bg-slate-200/70 px-1 py-0.5 text-xs">sales</code> roles.
		</p>
	</div>

	{#if data.loadError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{data.loadError}
		</div>
	{/if}

	{#if form?.error}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{form.error}
		</div>
	{:else if form?.success}
		<div
			class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
			role="status"
		>
			User role updated successfully.
		</div>
	{/if}

	<div class="space-y-3 md:hidden">
		{#if data.users.length === 0}
			<div class="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500 shadow-xs">
				No user profiles found yet.
			</div>
		{:else}
			{#each data.users as account (account.id)}
				<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0">
							<div class="font-medium break-all text-slate-900">
								{account.email}
								{#if account.id === data.currentUserId}
									<span class="ml-1.5 text-xs font-normal text-slate-500">(you)</span>
								{/if}
							</div>
							{#if account.full_name}
								<div class="mt-0.5 truncate text-xs text-slate-500">{account.full_name}</div>
							{/if}
						</div>
						<div class="shrink-0">
							{@render roleBadge(account.role)}
						</div>
					</div>

					<div class="mt-3 border-t border-slate-100 pt-3">
						<p class="mb-2 text-xs font-medium text-slate-500">Assign role</p>
						{@render roleForm(account, true)}
					</div>
				</div>
			{/each}
		{/if}
	</div>

	<div class="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:block">
		<div class="overflow-x-auto">
			<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
				<thead class="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
					<tr>
						<th class="px-6 py-3.5">User</th>
						<th class="px-6 py-3.5">Current Role</th>
						<th class="px-6 py-3.5">Assign Role</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if data.users.length === 0}
						<tr>
							<td colspan="3" class="px-6 py-8 text-center text-slate-500">
								No user profiles found yet.
							</td>
						</tr>
					{:else}
						{#each data.users as account (account.id)}
							<tr class="hover:bg-slate-50/60">
								<td class="px-6 py-4">
									<div class="font-medium break-all text-slate-900">
										{account.email}
										{#if account.id === data.currentUserId}
											<span class="ml-1.5 text-xs font-normal text-slate-500">(you)</span>
										{/if}
									</div>
									{#if account.full_name}
										<div class="text-xs text-slate-500">{account.full_name}</div>
									{/if}
								</td>

								<td class="px-6 py-4 whitespace-nowrap">
									{@render roleBadge(account.role)}
								</td>

								<td class="px-6 py-4 whitespace-nowrap">
									{@render roleForm(account, false)}
								</td>
							</tr>
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
	</div>
</div>
