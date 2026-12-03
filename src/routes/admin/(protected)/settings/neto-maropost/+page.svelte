<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let testing = $state(false);
</script>

<svelte:head>
	<title>Neto Maropost connection — Settings — Sales Admin</title>
</svelte:head>

<div class="space-y-6">
	<div>
		<p class="text-xs font-semibold tracking-wider text-slate-500 uppercase">Settings</p>
		<h1 class="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
			Neto Maropost connection
		</h1>
		<p class="mt-1 text-sm text-slate-600">
			Global Maropost Commerce Cloud (Neto) API configuration loaded on the server.
		</p>
	</div>

	{#if form?.testSuccess}
		<div
			class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
			role="status"
		>
			<p class="font-semibold">Connection succeeded ({form.ack})</p>
			<p class="mt-1 text-emerald-800">
				Responded in <span class="font-medium tabular-nums">{form.latencyMs} ms</span>{#if form.currentTime}
					{' '}at <span class="font-mono text-xs">{form.currentTime}</span>
				{/if}.
			</p>
			{#if form.sampleItem}
				<p class="mt-1 text-xs text-emerald-800">
					Sample item: <span class="font-mono">{form.sampleItem.sku ?? '—'}</span>
					{#if form.sampleItem.name}
						— {form.sampleItem.name}
					{/if}
				</p>
			{/if}
		</div>
	{:else if form?.error}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			<p class="font-semibold">Connection failed</p>
			<p class="mt-1">{form.error}</p>
		</div>
	{/if}

	<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
			<div>
				<h2 class="text-base font-semibold text-slate-900">Global API Configuration</h2>
				<p class="mt-0.5 text-xs text-slate-500">
					Used by server-side <code class="rounded bg-slate-100 px-1 py-0.5">GetItem</code> and Neto
					API requests.
				</p>
			</div>

			{#if data.isConfigured}
				<span
					class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
				>
					Configured
				</span>
			{:else}
				<span
					class="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-700 ring-1 ring-amber-600/20 ring-inset"
				>
					Not configured
				</span>
			{/if}
		</div>

		<dl class="mt-4 divide-y divide-slate-100 text-sm">
			<div class="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
				<dt class="font-medium text-slate-500">API Endpoint URL</dt>
				<dd class="font-mono text-xs break-all text-slate-900 sm:col-span-2 sm:text-sm">
					{data.apiUrl || 'Not configured'}
				</dd>
			</div>

			<div class="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
				<dt class="font-medium text-slate-500">API Username</dt>
				<dd class="break-all text-slate-900 sm:col-span-2">
					{data.username || 'Not configured'}
				</dd>
			</div>

			<div class="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
				<dt class="font-medium text-slate-500">API Key</dt>
				<dd class="font-mono text-xs break-all text-slate-900 sm:col-span-2 sm:text-sm">
					{data.maskedApiKey ?? 'Not configured'}
				</dd>
			</div>
		</dl>

		<div class="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
			Values are read from server-only environment variables
			(<code class="rounded bg-white px-1 py-0.5">MAROPOST_API_URL</code>,
			<code class="rounded bg-white px-1 py-0.5">MAROPOST_API_USERNAME</code>,
			<code class="rounded bg-white px-1 py-0.5">MAROPOST_API_KEY</code>) in
			<code class="rounded bg-white px-1 py-0.5">.env</code> locally and Cloudflare Worker secrets in
			production.
		</div>

		<div class="mt-5 flex items-center justify-end border-t border-slate-200 pt-4">
			<form
				method="POST"
				action="?/testConnection"
				use:enhance={() => {
					testing = true;
					return async ({ update }) => {
						testing = false;
						await update();
					};
				}}
			>
				<button
					type="submit"
					disabled={!data.isConfigured || testing}
					class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0"
				>
					{testing ? 'Testing connection...' : 'Test Connection'}
				</button>
			</form>
		</div>
	</div>
</div>
