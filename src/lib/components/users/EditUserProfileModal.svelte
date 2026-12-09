<script lang="ts">
	import { enhance } from '$app/forms';
	import {
		USER_PROFILE_FIELD_LIMITS,
		validateUserProfileFields
	} from '#lib/users/profile-validation.ts';

	interface EditProfileAccount {
		id: string;
		email: string;
		full_name: string | null;
		contact_number: string | null;
		position: string | null;
	}

	interface Props {
		account: EditProfileAccount | null;
		serverError: string | null;
		onSubmitStart?: () => void;
		onClose: () => void;
	}

	let { account, serverError, onSubmitStart, onClose }: Props = $props();

	let fullName = $state('');
	let position = $state('');
	let contactNumber = $state('');
	let submitting = $state(false);
	let clientError = $state<string | null>(null);

	const open = $derived(account !== null);
	const displayError = $derived(clientError ?? serverError);

	function syncFromAccount(target: EditProfileAccount) {
		fullName = target.full_name ?? '';
		position = target.position ?? '';
		contactNumber = target.contact_number ?? '';
		clientError = null;
	}

	function handleClose() {
		if (submitting) return;
		clientError = null;
		onClose();
	}

	$effect(() => {
		if (!account) return;

		syncFromAccount(account);
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';

		return () => {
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
			aria-label="Close edit user profile modal"
			onclick={handleClose}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="edit-user-profile-modal-title"
			class="relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
		>
			<div class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
				<div class="min-w-0">
					<h2 id="edit-user-profile-modal-title" class="text-lg font-semibold text-slate-900">
						Edit User Details
					</h2>
					<p class="mt-0.5 truncate text-xs text-slate-600">{account.email}</p>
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

			<form
				method="POST"
				action="?/updateProfile"
				class="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6"
				use:enhance={({ cancel }) => {
					clientError = null;
					const validation = validateUserProfileFields({
						fullName,
						contactNumber,
						position
					});
					if (!validation.ok) {
						clientError = validation.error;
						cancel();
						return;
					}

					onSubmitStart?.();
					submitting = true;
					return async ({ result, update }) => {
						submitting = false;
						await update();
						if (result.type === 'success') {
							clientError = null;
							onClose();
						}
					};
				}}
			>
				<input type="hidden" name="userId" value={account.id} />

				{#if displayError}
					<div
						class="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
						role="alert"
					>
						{displayError}
					</div>
				{/if}

				<div>
					<label for="edit-user-full-name" class="block text-sm font-medium text-slate-700">
						Full name
					</label>
					<input
						id="edit-user-full-name"
						name="fullName"
						type="text"
						maxlength={USER_PROFILE_FIELD_LIMITS.fullName}
						bind:value={fullName}
						placeholder="Optional display name"
						class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
					/>
				</div>

				<div>
					<label for="edit-user-position" class="block text-sm font-medium text-slate-700">
						Position
					</label>
					<input
						id="edit-user-position"
						name="position"
						type="text"
						maxlength={USER_PROFILE_FIELD_LIMITS.position}
						bind:value={position}
						placeholder="e.g. Account Manager"
						class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
					/>
				</div>

				<div>
					<label for="edit-user-contact-number" class="block text-sm font-medium text-slate-700">
						Contact number
					</label>
					<input
						id="edit-user-contact-number"
						name="contactNumber"
						type="tel"
						maxlength={USER_PROFILE_FIELD_LIMITS.contactNumber}
						bind:value={contactNumber}
						placeholder="e.g. 0412 345 678"
						class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
					/>
					<p class="mt-1 text-xs text-slate-500">
						Leave any field blank to clear it from this user's profile.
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
						{submitting ? 'Saving...' : 'Save Changes'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
