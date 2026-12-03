<script lang="ts">
	import { enhance } from '$app/forms';
	import { generateRandomPassword } from '#lib/customers/password-generator.ts';

	interface PasswordModalAccount {
		id: string;
		email: string;
		full_name: string | null;
		is_active: boolean;
	}

	interface Props {
		account: PasswordModalAccount | null;
		adminApiConfigured: boolean;
		serverError: string | null;
		serverErrorAction: string | null;
		onSubmitStart?: () => void;
		onClose: () => void;
	}

	let {
		account,
		adminApiConfigured,
		serverError,
		serverErrorAction,
		onSubmitStart,
		onClose
	}: Props = $props();

	let activeTab = $state<'direct' | 'email'>('direct');
	let password = $state('');
	let confirmPassword = $state('');
	let showPassword = $state(false);
	let copied = $state(false);
	let submitting = $state(false);
	let clientError = $state<string | null>(null);

	let copyTimer: ReturnType<typeof setTimeout> | undefined;

	const open = $derived(account !== null);
	const displayError = $derived(
		clientError ??
			(activeTab === 'direct' && serverErrorAction === 'changePassword'
				? serverError
				: activeTab === 'email' && serverErrorAction === 'sendResetEmail'
					? serverError
					: null)
	);

	function resetFields() {
		activeTab = adminApiConfigured ? 'direct' : 'email';
		password = '';
		confirmPassword = '';
		showPassword = false;
		copied = false;
		clientError = null;
	}

	function handleClose() {
		if (submitting) return;
		resetFields();
		onClose();
	}

	function handleGeneratePassword() {
		const generated = generateRandomPassword(16);
		password = generated;
		confirmPassword = generated;
		showPassword = true;
		copied = false;
		clientError = null;
	}

	async function handleCopyPassword() {
		if (!password) return;
		try {
			await navigator.clipboard.writeText(password);
			copied = true;
			clearTimeout(copyTimer);
			copyTimer = setTimeout(() => {
				copied = false;
			}, 2000);
		} catch {
			// Ignore clipboard permission errors
		}
	}

	$effect(() => {
		if (!account) return;

		resetFields();
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';

		return () => {
			clearTimeout(copyTimer);
			document.body.style.overflow = previousOverflow;
		};
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && open) {
			handleClose();
		}
	}}
/>

{#if account}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close password management modal"
			onclick={handleClose}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="user-password-modal-title"
			class="relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
		>
			<div class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
				<div class="min-w-0">
					<h2 id="user-password-modal-title" class="text-lg font-semibold text-slate-900">
						Password Management
					</h2>
					<p class="mt-0.5 truncate text-xs text-slate-600">
						{account.email}
						{#if account.full_name}
							<span class="text-slate-400"> · {account.full_name}</span>
						{/if}
					</p>
				</div>
				<button
					type="button"
					onclick={handleClose}
					disabled={submitting}
					aria-label="Close modal"
					class="-mr-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
				>
					<svg
						class="h-5 w-5"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						aria-hidden="true"
					>
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
					</svg>
				</button>
			</div>

			<div class="border-b border-slate-200 bg-slate-50/70 px-5 pt-3 sm:px-6">
				<div class="flex gap-4" role="tablist" aria-label="Password reset method">
					<button
						type="button"
						role="tab"
						aria-selected={activeTab === 'direct'}
						onclick={() => {
							activeTab = 'direct';
							clientError = null;
						}}
						class="border-b-2 pb-2.5 text-sm font-medium transition-colors {activeTab === 'direct'
							? 'border-slate-900 text-slate-900'
							: 'border-transparent text-slate-500 hover:text-slate-800'}"
					>
						Set New Password
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={activeTab === 'email'}
						onclick={() => {
							activeTab = 'email';
							clientError = null;
						}}
						class="border-b-2 pb-2.5 text-sm font-medium transition-colors {activeTab === 'email'
							? 'border-slate-900 text-slate-900'
							: 'border-transparent text-slate-500 hover:text-slate-800'}"
					>
						Send Reset Email
					</button>
				</div>
			</div>

			<div class="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
				{#if displayError}
					<div
						class="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
						role="alert"
					>
						{displayError}
					</div>
				{/if}

				{#if activeTab === 'direct'}
					{#if !adminApiConfigured}
						<div class="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
							Setting a password directly requires <code class="rounded bg-amber-100 px-1 py-0.5 text-xs">SUPABASE_SECRET_KEY</code> to be configured on the server. You can still use the <strong>Send Reset Email</strong> tab.
						</div>
					{/if}

					<form
						method="POST"
						action="?/changePassword"
						class="space-y-4"
						use:enhance={({ cancel }) => {
							clientError = null;
							if (!adminApiConfigured) {
								cancel();
								return;
							}
							if (password.length < 8) {
								clientError = 'Password must be at least 8 characters long.';
								cancel();
								return;
							}
							if (password !== confirmPassword) {
								clientError = 'Passwords do not match.';
								cancel();
								return;
							}

							onSubmitStart?.();
							submitting = true;
							return async ({ result, update }) => {
								submitting = false;
								await update();
								if (result.type === 'success') {
									resetFields();
									onClose();
								}
							};
						}}
					>
						<input type="hidden" name="userId" value={account.id} />

						<div>
							<div class="flex flex-wrap items-center justify-between gap-2">
								<label for="change-user-password" class="block text-sm font-medium text-slate-700">
									New password
								</label>
								<div class="flex items-center gap-2">
									<button
										type="button"
										onclick={handleGeneratePassword}
										disabled={!adminApiConfigured}
										class="text-xs font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
									>
										Generate
									</button>
									{#if password}
										<span class="text-slate-300" aria-hidden="true">|</span>
										<button
											type="button"
											onclick={handleCopyPassword}
											class="text-xs font-medium text-slate-600 hover:text-slate-900"
										>
											{copied ? 'Copied' : 'Copy'}
										</button>
									{/if}
									<span class="text-slate-300" aria-hidden="true">|</span>
									<button
										type="button"
										onclick={() => (showPassword = !showPassword)}
										class="text-xs font-medium text-slate-600 hover:text-slate-900"
									>
										{showPassword ? 'Hide' : 'Show'}
									</button>
								</div>
							</div>
							<input
								id="change-user-password"
								name="password"
								type={showPassword ? 'text' : 'password'}
								required
								minlength={8}
								maxlength={128}
								disabled={!adminApiConfigured}
								autocomplete="new-password"
								bind:value={password}
								placeholder="Minimum 8 characters"
								class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 sm:text-sm"
							/>
						</div>

						<div>
							<label for="confirm-user-password" class="block text-sm font-medium text-slate-700">
								Confirm password
							</label>
							<input
								id="confirm-user-password"
								name="confirmPassword"
								type={showPassword ? 'text' : 'password'}
								required
								minlength={8}
								maxlength={128}
								disabled={!adminApiConfigured}
								autocomplete="new-password"
								bind:value={confirmPassword}
								placeholder="Re-enter new password"
								class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 sm:text-sm"
							/>
						</div>

						<div class="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
							<button
								type="button"
								onclick={handleClose}
								disabled={submitting}
								class="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 sm:min-h-10"
							>
								Cancel
							</button>
							<button
								type="submit"
								disabled={submitting || !adminApiConfigured}
								class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
							>
								{submitting ? 'Updating password...' : 'Update Password'}
							</button>
						</div>
					</form>
				{:else}
					<form
						method="POST"
						action="?/sendResetEmail"
						class="space-y-4"
						use:enhance={({ cancel }) => {
							clientError = null;
							if (!account.is_active) {
								cancel();
								return;
							}
							onSubmitStart?.();
							submitting = true;
							return async ({ result, update }) => {
								submitting = false;
								await update();
								if (result.type === 'success') {
									resetFields();
									onClose();
								}
							};
						}}
					>
						<input type="hidden" name="userId" value={account.id} />

						<p class="text-sm leading-relaxed text-slate-600">
							Send a password recovery link to <span class="font-medium text-slate-900">{account.email}</span>.
							Clicking the link will let the user choose a new password.
						</p>

						{#if !account.is_active}
							<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
								This user is currently deactivated. Activate the account first before sending a password reset email.
							</div>
						{/if}

						<div class="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
							<button
								type="button"
								onclick={handleClose}
								disabled={submitting}
								class="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 sm:min-h-10"
							>
								Cancel
							</button>
							<button
								type="submit"
								disabled={submitting || !account.is_active}
								class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
							>
								{submitting ? 'Sending email...' : 'Send Reset Email'}
							</button>
						</div>
					</form>
				{/if}
			</div>
		</div>
	</div>
{/if}
