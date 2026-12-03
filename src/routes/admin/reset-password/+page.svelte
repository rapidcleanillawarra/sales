<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let submitting = $state(false);
	let showPassword = $state(false);
	let password = $state('');
	let confirmPassword = $state('');
	let clientError = $state<string | null>(null);

	const errorMessage = $derived(clientError ?? form?.error ?? null);
</script>

<svelte:head>
	<title>Reset Password — Sales Admin</title>
</svelte:head>

<div
	class="flex min-h-dvh flex-col items-center justify-center bg-slate-50 px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:py-12"
>
	<div class="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
		<div class="mb-6">
			<a
				href="/admin/login"
				class="-ml-1 inline-flex min-h-11 items-center px-1 text-sm font-medium text-slate-500 hover:text-slate-900"
			>
				&larr; Back to sign in
			</a>
			<h1 class="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
				Set New Password
			</h1>
			<p class="mt-1 text-sm text-slate-600">
				Choose a new password for
				<span class="font-medium break-all text-slate-900">{data.email || 'your account'}</span>.
			</p>
		</div>

		{#if errorMessage}
			<div
				class="mb-6 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
				role="alert"
			>
				{errorMessage}
			</div>
		{/if}

		<form
			method="POST"
			class="space-y-5"
			use:enhance={({ cancel }) => {
				clientError = null;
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

				submitting = true;
				return async ({ update }) => {
					submitting = false;
					await update();
				};
			}}
		>
			<div>
				<div class="flex items-center justify-between">
					<label for="new-password" class="block text-sm font-medium text-slate-700">
						New password
					</label>
					<button
						type="button"
						onclick={() => (showPassword = !showPassword)}
						class="text-xs font-medium text-slate-600 hover:text-slate-900"
					>
						{showPassword ? 'Hide' : 'Show'}
					</button>
				</div>
				<input
					id="new-password"
					name="password"
					type={showPassword ? 'text' : 'password'}
					required
					minlength={8}
					maxlength={128}
					autocomplete="new-password"
					bind:value={password}
					placeholder="Minimum 8 characters"
					class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
				/>
			</div>

			<div>
				<label for="confirm-password" class="block text-sm font-medium text-slate-700">
					Confirm password
				</label>
				<input
					id="confirm-password"
					name="confirmPassword"
					type={showPassword ? 'text' : 'password'}
					required
					minlength={8}
					maxlength={128}
					autocomplete="new-password"
					bind:value={confirmPassword}
					placeholder="Re-enter password"
					class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
				/>
			</div>

			<button
				type="submit"
				disabled={submitting}
				class="flex min-h-11 w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-3 text-base font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:py-2.5 sm:text-sm"
			>
				{submitting ? 'Updating password...' : 'Update Password'}
			</button>
		</form>
	</div>
</div>
