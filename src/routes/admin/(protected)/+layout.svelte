<script lang="ts">
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<div class="flex min-h-screen bg-slate-100 text-slate-900">
	<aside class="hidden w-64 flex-col border-r border-slate-200 bg-white md:flex">
		<div class="flex h-16 items-center border-b border-slate-200 px-6">
			<a href="/admin" class="flex items-center gap-2 text-base font-semibold text-slate-900">
				<span
					class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white"
				>
					SA
				</span>
				<span>Sales Admin</span>
			</a>
		</div>

		<nav class="flex-1 space-y-1 p-4 text-sm font-medium">
			<a
				href="/admin"
				class="flex items-center rounded-lg bg-slate-100 px-3 py-2 text-slate-900"
			>
				Dashboard
			</a>
			<a
				href="/"
				class="flex items-center rounded-lg px-3 py-2 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
			>
				View Public Site
			</a>
		</nav>
	</aside>

	<div class="flex flex-1 flex-col">
		<header class="flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
			<div class="flex items-center gap-4 md:hidden">
				<a href="/admin" class="font-semibold text-slate-900">Sales Admin</a>
				<a href="/" class="text-sm text-slate-600 hover:text-slate-900">Public Site</a>
			</div>
			<div class="hidden text-sm font-medium text-slate-500 md:block">Admin Workspace</div>

			<div class="flex items-center gap-4">
				<span class="text-sm text-slate-600">{data.user.email ?? 'Signed in'}</span>
				<form method="POST" action="/admin/logout">
					<button
						type="submit"
						class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
					>
						Sign Out
					</button>
				</form>
			</div>
		</header>

		<main class="flex-1 p-6">
			{@render children()}
		</main>
	</div>
</div>
