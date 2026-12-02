<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Access Pending — Sales Admin</title>
</svelte:head>

<div class="flex min-h-dvh flex-col items-center justify-center bg-slate-50 px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:py-12">
	<div class="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
		<span
			class="inline-flex items-center rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset"
		>
			Role Required
		</span>
		<h1 class="mt-4 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">No Admin Access Assigned</h1>
		<p class="mt-2 text-sm leading-relaxed text-slate-600">
			You are signed in as
			<span class="font-medium break-all text-slate-900">{data.user?.email ?? 'this account'}</span>, but
			your account does not have a <code class="rounded bg-slate-100 px-1 py-0.5 text-xs">superadmin</code>
			or <code class="rounded bg-slate-100 px-1 py-0.5 text-xs">sales</code> role assigned yet.
		</p>
		<p class="mt-3 text-sm text-slate-600">
			Ask a Superadmin to assign your role under <strong>Users &amp; Roles</strong>, then refresh
			this page.
		</p>

		<div class="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
			<a
				href="/"
				class="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 sm:flex-1"
			>
				Public Site
			</a>
			<form method="POST" action="/admin/logout" class="w-full sm:flex-1">
				<button
					type="submit"
					class="flex min-h-11 w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
				>
					Sign Out
				</button>
			</form>
		</div>
	</div>
</div>
