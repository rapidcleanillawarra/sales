<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let submitting = $state(false);

	const errorMessage = $derived(
		form?.error ??
			(data.authError === 'account_deactivated'
				? 'Your account has been deactivated. Please contact an administrator.'
				: data.authError === 'auth_callback_failed'
					? 'Authentication callback failed. Please try signing in again.'
					: null)
	);
</script>

<svelte:head>
	<title>Admin Sign In — Sales</title>
</svelte:head>

<div class="flex min-h-dvh flex-col items-center justify-center bg-slate-50 px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:py-12">
	<div class="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
		<div class="mb-6">
			<a
				href="/"
				class="-ml-1 inline-flex min-h-11 items-center px-1 text-sm font-medium text-slate-500 hover:text-slate-900"
			>
				&larr; Back to public site
			</a>
			<h1 class="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Admin Sign In</h1>
			<p class="mt-1 text-sm text-slate-600">
				Sign in with your Supabase account to access the admin dashboard.
			</p>
		</div>

		{#if !data.supabaseConfigured}
			<div
				class="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
				role="status"
			>
				<p class="font-semibold">Supabase environment variables not set</p>
				<p class="mt-1 text-amber-800">
					Copy <code class="rounded bg-amber-100 px-1 py-0.5 text-xs break-all">.env.example</code> to
					<code class="rounded bg-amber-100 px-1 py-0.5 text-xs break-all">.env</code> and set
					<code class="rounded bg-amber-100 px-1 py-0.5 text-xs break-all">PUBLIC_SUPABASE_URL</code> and
					<code class="rounded bg-amber-100 px-1 py-0.5 text-xs break-all">PUBLIC_SUPABASE_ANON_KEY</code>.
				</p>
			</div>
		{/if}

		{#if data.resetSuccess && !errorMessage}
			<div
				class="mb-6 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800"
				role="status"
			>
				Your password has been updated. Sign in with your new password.
			</div>
		{/if}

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
			use:enhance={() => {
				submitting = true;
				return async ({ update }) => {
					submitting = false;
					await update();
				};
			}}
		>
			<input type="hidden" name="redirectTo" value={data.redirectTo} />

			<div>
				<label for="email" class="block text-sm font-medium text-slate-700">Email address</label>
				<input
					id="email"
					name="email"
					type="email"
					inputmode="email"
					autocapitalize="none"
					spellcheck="false"
					required
					autocomplete="email"
					value={form?.email ?? ''}
					placeholder="admin@example.com"
					class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
				/>
			</div>

			<div>
				<label for="password" class="block text-sm font-medium text-slate-700">Password</label>
				<input
					id="password"
					name="password"
					type="password"
					required
					autocomplete="current-password"
					placeholder="••••••••"
					class="mt-1.5 block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
				/>
			</div>

			<button
				type="submit"
				disabled={submitting}
				class="flex min-h-11 w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-3 text-base font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:py-2.5 sm:text-sm"
			>
				{submitting ? 'Signing in...' : 'Sign in'}
			</button>
		</form>
	</div>
</div>
