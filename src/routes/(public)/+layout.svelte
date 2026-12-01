<script lang="ts">
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<div class="flex min-h-screen flex-col bg-slate-50 text-slate-900">
	<header class="border-b border-slate-200 bg-white">
		<div class="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
			<a href="/" class="flex items-center gap-2 text-lg font-semibold tracking-tight text-slate-900">
				<span class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
					S
				</span>
				<span>Sales</span>
			</a>

			<nav class="flex items-center gap-6 text-sm font-medium">
				<a href="/" class="text-slate-600 transition-colors hover:text-slate-900">Home</a>
				<a
					href="/admin"
					class="rounded-lg bg-slate-900 px-3.5 py-2 text-white transition-colors hover:bg-slate-800"
				>
					Admin Portal
				</a>
			</nav>
		</div>
	</header>

	<main class="mx-auto w-full max-w-6xl flex-1 px-4 py-12 sm:px-6 lg:px-8">
		{@render children()}
	</main>

	<footer class="border-t border-slate-200 bg-white">
		<div class="mx-auto flex max-w-6xl items-center justify-between px-4 py-6 text-sm text-slate-500 sm:px-6 lg:px-8">
			<p>Sales — Public Storefront</p>
			<a href="/admin/login" class="hover:text-slate-900">Admin Sign In</a>
		</div>
	</footer>
</div>
