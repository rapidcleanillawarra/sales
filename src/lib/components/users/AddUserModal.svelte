<script lang="ts">
	import { enhance } from '$app/forms';
	import type { AppRole } from '#lib/auth/rbac.ts';
	import { generateRandomPassword } from '#lib/customers/password-generator.ts';
	import {
		USER_PROFILE_FIELD_LIMITS,
		validateUserProfileFields
	} from '#lib/users/profile-validation.ts';

	interface Props {
		open: boolean;
		serverError: string | null;
		onSubmitStart?: () => void;
		onClose: () => void;
	}

	let { open, serverError, onSubmitStart, onClose }: Props = $props();

	let email = $state('');
	let fullName = $state('');
	let position = $state('');
	let contactNumber = $state('');
	let role = $state<AppRole | 'none'>('sales');
	let password = $state('');
	let showPassword = $state(false);
	let copied = $state(false);
	let submitting = $state(false);
	let clientError = $state<string | null>(null);

	let copyTimer: ReturnType<typeof setTimeout> | undefined;

	const displayError = $derived(clientError ?? serverError);

	function resetFields() {
		email = '';
		fullName = '';
		position = '';
		contactNumber = '';
		role = 'sales';
		password = '';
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
		password = generateRandomPassword(16);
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
		if (!open) return;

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

{#if open}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close add user modal"
			onclick={handleClose}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="add-user-modal-title"
			class="relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
		>
			<div class="flex items-center justify-between border-b border-slate-200 px-5 py-4 sm:px-6">
				<div>
					<h2 id="add-user-modal-title" class="text-lg font-semibold text-slate-900">
						Add User
					</h2>
					<p class="mt-0.5 text-xs text-slate-500">
						Create a new Supabase account and optionally assign a role.
					</p>
				</div>
				<button
					type="button"
					onclick={handleClose}
					disabled={submitting}
					aria-label="Close modal"
					class="-mr-2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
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

			<form
				method="POST"
				action="?/createUser"
				class="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6"
				use:enhance={({ cancel }) => {
					clientError = null;
					const trimmedEmail = email.trim();
					if (!trimmedEmail) {
						clientError = 'Email address is required.';
						cancel();
						return;
					}
					const profileValidation = validateUserProfileFields({
						fullName,
						contactNumber,
						position
					});
					if (!profileValidation.ok) {
						clientError = profileValidation.error;
						cancel();
						return;
					}
					if (password.length < 8) {
						clientError = 'Password must be at least 8 characters long.';
						cancel();
						return;
					}

					onSubmitStart?.();
					submitting = true;
					return async ({ result, update }) => {
						submitting = false;
						const userCreated =
							result.type === 'failure' &&
							Boolean(
								result.data &&
									typeof result.data === 'object' &&
									'userCreated' in result.data &&
									result.data.userCreated
							);
						await update({ refreshAll: result.type === 'success' || userCreated });
						if (result.type === 'success') {
							resetFields();
							onClose();
						}
					};
				}}
			>
				{#if displayError}
					<div
						class="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
						role="alert"
					>
						{displayError}
					</div>
				{/if}

				<div>
					<label for="add-user-email" class="block text-sm font-medium text-slate-700">
						Email address <span class="text-red-600">*</span>
					</label>
					<input
						id="add-user-email"
						name="email"
						type="email"
						required
						autocapitalize="none"
						spellcheck="false"
						autocomplete="off"
						bind:value={email}
						placeholder="user@company.com"
						class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
					/>
				</div>

				<div>
					<label for="add-user-full-name" class="block text-sm font-medium text-slate-700">
						Full name
					</label>
					<input
						id="add-user-full-name"
						name="fullName"
						type="text"
						maxlength={USER_PROFILE_FIELD_LIMITS.fullName}
						bind:value={fullName}
						placeholder="Optional display name"
						class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
					/>
				</div>

				<div class="grid gap-4 sm:grid-cols-2">
					<div>
						<label for="add-user-position" class="block text-sm font-medium text-slate-700">
							Position
						</label>
						<input
							id="add-user-position"
							name="position"
							type="text"
							maxlength={USER_PROFILE_FIELD_LIMITS.position}
							bind:value={position}
							placeholder="e.g. Account Manager"
							class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
						/>
					</div>

					<div>
						<label for="add-user-contact-number" class="block text-sm font-medium text-slate-700">
							Contact number
						</label>
						<input
							id="add-user-contact-number"
							name="contactNumber"
							type="tel"
							maxlength={USER_PROFILE_FIELD_LIMITS.contactNumber}
							bind:value={contactNumber}
							placeholder="e.g. 0412 345 678"
							class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
						/>
					</div>
				</div>

				<div>
					<label for="add-user-role" class="block text-sm font-medium text-slate-700">
						Role
					</label>
					<select
						id="add-user-role"
						name="role"
						bind:value={role}
						class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base text-slate-900 shadow-xs focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
					>
						<option value="sales">Sales</option>
						<option value="superadmin">Superadmin</option>
						<option value="customer">Customer</option>
						<option value="none">No role</option>
					</select>
				</div>

				<div>
					<div class="flex flex-wrap items-center justify-between gap-2">
						<label for="add-user-password" class="block text-sm font-medium text-slate-700">
							Initial password <span class="text-red-600">*</span>
						</label>
						<div class="flex items-center gap-2">
							<button
								type="button"
								onclick={handleGeneratePassword}
								class="text-xs font-medium text-indigo-600 hover:text-indigo-800"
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
						id="add-user-password"
						name="password"
						type={showPassword ? 'text' : 'password'}
						required
						minlength={8}
						maxlength={128}
						autocomplete="new-password"
						bind:value={password}
						placeholder="Minimum 8 characters"
						class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
					/>
					<p class="mt-1 text-xs text-slate-500">
						The user's email is automatically confirmed so they can sign in right away.
					</p>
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
						disabled={submitting}
						class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
					>
						{submitting ? 'Creating user...' : 'Create User'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
