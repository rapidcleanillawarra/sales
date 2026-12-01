<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Admin Dashboard — Sales</title>
</svelte:head>

<div class="space-y-6">
	<div>
		<h1 class="text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
		<p class="mt-1 text-sm text-slate-600">
			Welcome back, <span class="font-medium text-slate-900">{data.user.email ?? 'Admin'}</span>.
		</p>
	</div>

	<div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
		<div class="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
			<p class="text-sm font-medium text-slate-500">Total Revenue</p>
			<p class="mt-2 text-3xl font-bold text-slate-900">$0.00</p>
			<p class="mt-1 text-xs text-slate-500">Connect your Supabase tables to populate metrics</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
			<p class="text-sm font-medium text-slate-500">Active Orders</p>
			<p class="mt-2 text-3xl font-bold text-slate-900">0</p>
			<p class="mt-1 text-xs text-slate-500">Protected behind Supabase Auth</p>
		</div>

		<div class="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
			<p class="text-sm font-medium text-slate-500">Customers</p>
			<p class="mt-2 text-3xl font-bold text-slate-900">0</p>
			<p class="mt-1 text-xs text-slate-500">Manage customer &amp; sales records here</p>
		</div>
	</div>
</div>
