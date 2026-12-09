<script lang="ts">
	import { enhance } from '$app/forms';
	import { ROLE_LABELS } from '#lib/auth/rbac.ts';
	import AddUserModal from '#lib/components/users/AddUserModal.svelte';
	import EditUserProfileModal from '#lib/components/users/EditUserProfileModal.svelte';
	import UserPasswordModal from '#lib/components/users/UserPasswordModal.svelte';
	import type { PageProps } from './$types';

	type UserAccount = PageProps['data']['users'][number];

	let { data, form }: PageProps = $props();

	let savingUserId = $state<string | null>(null);
	let togglingStatusUserId = $state<string | null>(null);
	let addUserModalOpen = $state(false);
	let editProfileModalUser = $state<UserAccount | null>(null);
	let passwordModalUser = $state<UserAccount | null>(null);
	let userPendingDeactivate = $state<UserAccount | null>(null);
	let deactivating = $state(false);
	let showModalServerError = $state(false);

	const activeFormAction = $derived(form && 'action' in form ? (form.action ?? null) : null);
	const formError = $derived(form && 'error' in form ? (form.error ?? null) : null);
	const formSuccessMessage = $derived(
		form && 'success' in form && form.success
			? ('message' in form && form.message ? form.message : 'Changes saved.')
			: null
	);

	const modalHandlesError = $derived(
		Boolean(
			formError &&
				showModalServerError &&
				((addUserModalOpen && activeFormAction === 'createUser') ||
					(editProfileModalUser !== null && activeFormAction === 'updateProfile') ||
					(passwordModalUser !== null &&
						(activeFormAction === 'changePassword' || activeFormAction === 'sendResetEmail')) ||
					(userPendingDeactivate !== null && activeFormAction === 'setStatus'))
		)
	);

	function openAddUserModal() {
		showModalServerError = false;
		addUserModalOpen = true;
	}

	function openEditProfileModal(account: UserAccount) {
		showModalServerError = false;
		editProfileModalUser = account;
	}

	function openPasswordModal(account: UserAccount) {
		showModalServerError = false;
		passwordModalUser = account;
	}

	function openDeactivateModal(account: UserAccount) {
		showModalServerError = false;
		userPendingDeactivate = account;
	}
</script>

<svelte:head>
	<title>Users &amp; Roles — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && userPendingDeactivate && !deactivating) {
			userPendingDeactivate = null;
		}
	}}
/>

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
	{:else if role === 'customer'}
		<span
			class="inline-flex items-center rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-sky-700 ring-1 ring-sky-600/20 ring-inset"
		>
			{ROLE_LABELS.customer}
		</span>
	{:else}
		<span
			class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-slate-600 ring-1 ring-slate-500/20 ring-inset"
		>
			No role
		</span>
	{/if}
{/snippet}

{#snippet statusBadge(account: UserAccount)}
	{#if !data.adminApiConfigured}
		<span
			class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-slate-500 ring-1 ring-slate-400/20 ring-inset"
			title="Configure SUPABASE_SECRET_KEY to manage user status"
		>
			Unknown
		</span>
	{:else if account.is_active}
		<span
			class="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
		>
			<span class="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true"></span>
			Active
		</span>
	{:else}
		<span
			class="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-red-700 ring-1 ring-red-600/20 ring-inset"
		>
			<span class="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true"></span>
			Inactive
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
			showModalServerError = false;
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
			<option value="customer">Customer</option>
			<option value="none">No role</option>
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

{#snippet accountActionButtons(account: UserAccount, mobile: boolean)}
	{@const isSelf = account.id === data.currentUserId}
	<div class="flex flex-wrap items-center gap-2 {mobile ? 'w-full' : ''}">
		<button
			type="button"
			onclick={() => openEditProfileModal(account)}
			class="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white font-medium text-slate-700 transition-colors hover:bg-slate-50 {mobile
				? 'min-h-11 flex-1 px-3 py-2 text-sm'
				: 'px-2.5 py-1.5 text-xs'}"
		>
			Edit
		</button>

		<button
			type="button"
			onclick={() => openPasswordModal(account)}
			class="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white font-medium text-slate-700 transition-colors hover:bg-slate-50 {mobile
				? 'min-h-11 flex-1 px-3 py-2 text-sm'
				: 'px-2.5 py-1.5 text-xs'}"
		>
			Password
		</button>

		{#if account.is_active}
			<button
				type="button"
				disabled={!data.adminApiConfigured || isSelf}
				title={isSelf
					? 'You cannot deactivate your own account'
					: !data.adminApiConfigured
						? 'Configure SUPABASE_SECRET_KEY to manage user status'
						: undefined}
				onclick={() => openDeactivateModal(account)}
				class="inline-flex items-center justify-center rounded-lg border border-red-200 bg-white font-medium text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 {mobile
					? 'min-h-11 flex-1 px-3 py-2 text-sm'
					: 'px-2.5 py-1.5 text-xs'}"
			>
				Deactivate
			</button>
		{:else}
			<form
				method="POST"
				action="?/setStatus"
				class={mobile ? 'flex-1' : 'inline-flex'}
				use:enhance={() => {
					showModalServerError = false;
					togglingStatusUserId = account.id;
					return async ({ update }) => {
						togglingStatusUserId = null;
						await update();
					};
				}}
			>
				<input type="hidden" name="userId" value={account.id} />
				<input type="hidden" name="status" value="active" />
				<button
					type="submit"
					disabled={!data.adminApiConfigured || togglingStatusUserId === account.id}
					class="inline-flex w-full items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 font-medium text-emerald-700 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 {mobile
						? 'min-h-11 px-3 py-2 text-sm'
						: 'px-2.5 py-1.5 text-xs'}"
				>
					{togglingStatusUserId === account.id ? 'Activating...' : 'Activate'}
				</button>
			</form>
		{/if}
	</div>
{/snippet}

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<div class="flex items-center gap-2.5">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
					Users &amp; Roles
				</h1>
				<span
					class="inline-flex items-center rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-semibold text-slate-700 tabular-nums"
				>
					{data.users.length}
				</span>
			</div>
			<p class="mt-1 text-sm text-slate-600">
				Create user accounts, edit names, positions, and contact numbers, assign
				<code class="rounded bg-slate-200/70 px-1 py-0.5 text-xs">superadmin</code>,
				<code class="rounded bg-slate-200/70 px-1 py-0.5 text-xs">sales</code>, or
				<code class="rounded bg-slate-200/70 px-1 py-0.5 text-xs">customer</code> roles, reset
				passwords, and activate or deactivate access.
			</p>
		</div>

		<button
			type="button"
			disabled={!data.adminApiConfigured}
			title={!data.adminApiConfigured
				? 'Configure SUPABASE_SECRET_KEY on the server to add users'
				: undefined}
			onclick={openAddUserModal}
			class="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-10"
		>
			<svg
				class="h-4 w-4"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2.5"
				aria-hidden="true"
			>
				<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
			</svg>
			<span>Add User</span>
		</button>
	</div>

	{#if !data.adminApiConfigured}
		<div
			class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
			role="status"
		>
			<p class="font-semibold">Admin Auth API key not configured</p>
			<p class="mt-1 text-amber-800">
				Add <code class="rounded bg-amber-100 px-1 py-0.5 text-xs">SUPABASE_SECRET_KEY</code> (or
				<code class="rounded bg-amber-100 px-1 py-0.5 text-xs">SUPABASE_SERVICE_ROLE_KEY</code>) to
				<code class="rounded bg-amber-100 px-1 py-0.5 text-xs">.env</code> / Cloudflare Worker secrets
				to enable adding users, changing passwords directly, and activating or deactivating accounts.
			</p>
		</div>
	{/if}

	{#if data.loadError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{data.loadError}
		</div>
	{/if}

	{#if formError && !modalHandlesError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{formError}
		</div>
	{:else if formSuccessMessage}
		<div
			class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
			role="status"
		>
			{formSuccessMessage}
		</div>
	{/if}

	<div class="space-y-3 md:hidden">
		{#if data.users.length === 0}
			<div
				class="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500 shadow-xs"
			>
				No user profiles found yet.
			</div>
		{:else}
			{#each data.users as account (account.id)}
				<div
					class="rounded-xl border border-slate-200 p-4 shadow-xs {account.is_active
						? 'bg-white'
						: 'bg-slate-50/70'}"
				>
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0">
							<div class="font-medium break-all text-slate-900">
								{account.email}
								{#if account.id === data.currentUserId}
									<span class="ml-1.5 text-xs font-normal text-slate-500">(you)</span>
								{/if}
							</div>
							{#if account.full_name}
								<div class="mt-0.5 truncate text-xs font-medium text-slate-700">
									{account.full_name}
								</div>
							{/if}
							{#if account.position || account.contact_number}
								<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
									{#if account.position}
										<span class="truncate">{account.position}</span>
									{/if}
									{#if account.contact_number}
										<span class="tabular-nums">{account.contact_number}</span>
									{/if}
								</div>
							{/if}
						</div>
						<div class="flex shrink-0 flex-col items-end gap-1.5">
							{@render roleBadge(account.role)}
							{@render statusBadge(account)}
						</div>
					</div>

					<div class="mt-3 border-t border-slate-100 pt-3">
						<p class="mb-2 text-xs font-medium text-slate-500">Assign role</p>
						{@render roleForm(account, true)}
					</div>

					<div class="mt-3 border-t border-slate-100 pt-3">
						<p class="mb-2 text-xs font-medium text-slate-500">Account actions</p>
						{@render accountActionButtons(account, true)}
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
						<th class="px-6 py-3.5">Position &amp; Contact</th>
						<th class="px-6 py-3.5">Status</th>
						<th class="px-6 py-3.5">Assign Role</th>
						<th class="px-6 py-3.5 text-right">Actions</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if data.users.length === 0}
						<tr>
							<td colspan="5" class="px-6 py-8 text-center text-slate-500">
								No user profiles found yet.
							</td>
						</tr>
					{:else}
						{#each data.users as account (account.id)}
							<tr class={account.is_active ? 'hover:bg-slate-50/60' : 'bg-slate-50/50 hover:bg-slate-100/50'}>
								<td class="px-6 py-4">
									<div class="flex flex-wrap items-center gap-2">
										<span class="font-medium break-all text-slate-900">
											{account.email}
										</span>
										{#if account.id === data.currentUserId}
											<span class="text-xs font-normal text-slate-500">(you)</span>
										{/if}
										{@render roleBadge(account.role)}
									</div>
									{#if account.full_name}
										<div class="mt-0.5 text-xs text-slate-600">{account.full_name}</div>
									{/if}
								</td>

								<td class="px-6 py-4">
									{#if account.position || account.contact_number}
										<div class="space-y-0.5">
											{#if account.position}
												<div class="text-sm font-medium text-slate-900">{account.position}</div>
											{/if}
											{#if account.contact_number}
												<div class="text-xs text-slate-600 tabular-nums">
													{account.contact_number}
												</div>
											{/if}
										</div>
									{:else}
										<span class="text-xs text-slate-400">—</span>
									{/if}
								</td>

								<td class="px-6 py-4 whitespace-nowrap">
									{@render statusBadge(account)}
								</td>

								<td class="px-6 py-4 whitespace-nowrap">
									{@render roleForm(account, false)}
								</td>

								<td class="px-6 py-4 text-right whitespace-nowrap">
									<div class="inline-flex justify-end">
										{@render accountActionButtons(account, false)}
									</div>
								</td>
							</tr>
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
	</div>
</div>

<AddUserModal
	open={addUserModalOpen}
	serverError={showModalServerError && activeFormAction === 'createUser' ? formError : null}
	onSubmitStart={() => (showModalServerError = true)}
	onClose={() => {
		showModalServerError = false;
		addUserModalOpen = false;
	}}
/>

<EditUserProfileModal
	account={editProfileModalUser}
	serverError={showModalServerError && activeFormAction === 'updateProfile' ? formError : null}
	onSubmitStart={() => (showModalServerError = true)}
	onClose={() => {
		showModalServerError = false;
		editProfileModalUser = null;
	}}
/>

<UserPasswordModal
	account={passwordModalUser}
	adminApiConfigured={data.adminApiConfigured}
	serverError={showModalServerError ? formError : null}
	serverErrorAction={showModalServerError ? activeFormAction : null}
	onSubmitStart={() => (showModalServerError = true)}
	onClose={() => {
		showModalServerError = false;
		passwordModalUser = null;
	}}
/>

{#if userPendingDeactivate}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close deactivate confirmation"
			onclick={() => {
				if (!deactivating) {
					showModalServerError = false;
					userPendingDeactivate = null;
				}
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="deactivate-user-title"
			class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="deactivate-user-title" class="text-lg font-semibold text-slate-900">
				Deactivate User
			</h2>
			<p class="mt-2 text-sm leading-relaxed text-slate-600">
				Are you sure you want to deactivate
				<span class="font-medium break-all text-slate-900">{userPendingDeactivate.email}</span>?
				They will immediately lose access to the admin portal until reactivated.
			</p>

			{#if showModalServerError && activeFormAction === 'setStatus' && formError}
				<div
					class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
					role="alert"
				>
					{formError}
				</div>
			{/if}

			<form
				method="POST"
				action="?/setStatus"
				class="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"
				use:enhance={() => {
					showModalServerError = true;
					deactivating = true;
					return async ({ result, update }) => {
						deactivating = false;
						await update();
						if (result.type === 'success') {
							showModalServerError = false;
							userPendingDeactivate = null;
						}
					};
				}}
			>
				<input type="hidden" name="userId" value={userPendingDeactivate.id} />
				<input type="hidden" name="status" value="inactive" />

				<button
					type="button"
					disabled={deactivating}
					onclick={() => {
						showModalServerError = false;
						userPendingDeactivate = null;
					}}
					class="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 sm:min-h-10"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={deactivating}
					class="inline-flex min-h-11 items-center justify-center rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
				>
					{deactivating ? 'Deactivating...' : 'Deactivate User'}
				</button>
			</form>
		</div>
	</div>
{/if}
