<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	let mobileMenuOpen = $state(false);
	const pathname = $derived(page.url.pathname);

	afterNavigate(() => {
		mobileMenuOpen = false;
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') mobileMenuOpen = false;
	}}
/>

<div class="flex min-h-dvh flex-col bg-slate-50 text-slate-900">
	<header class="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
		<div class="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:h-16 sm:px-6 lg:px-8">
			<a
				href="/"
				class="flex shrink-0 items-center gap-2 text-lg font-semibold tracking-tight text-slate-900"
			>
				<span
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white"
				>
					S
				</span>
				<span>Sales</span>
			</a>

			<nav class="hidden items-center gap-6 text-sm font-medium sm:flex">
				<a
					href="/"
					class="transition-colors {pathname === '/'
						? 'text-slate-900'
						: 'text-slate-600 hover:text-slate-900'}"
				>
					Home
				</a>
				<a
					href="/admin"
					class="rounded-lg bg-slate-900 px-3.5 py-2 text-white transition-colors hover:bg-slate-800"
				>
					Admin Portal
				</a>
			</nav>

			<div class="flex items-center gap-2 sm:hidden">
				<a
					href="/admin"
					class="inline-flex min-h-10 items-center rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
				>
					Admin
				</a>
				<button
					type="button"
					class="-mr-1.5 inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
					aria-expanded={mobileMenuOpen}
					aria-controls="public-mobile-menu"
					aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
					onclick={() => (mobileMenuOpen = !mobileMenuOpen)}
				>
					{#if mobileMenuOpen}
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
							<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
						</svg>
					{:else}
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
							<path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
						</svg>
					{/if}
				</button>
			</div>
		</div>

		{#if mobileMenuOpen}
			<nav
				id="public-mobile-menu"
				aria-label="Mobile navigation"
				class="space-y-1 border-t border-slate-200 bg-white px-4 py-3 sm:hidden"
			>
				<a
					href="/"
					class="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium transition-colors {pathname === '/'
						? 'bg-slate-100 text-slate-900'
						: 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'}"
				>
					Home
				</a>
				<a
					href="/admin"
					class="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
				>
					Admin Portal
				</a>
				<a
					href="/admin/login"
					class="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
				>
					Admin Sign In
				</a>
			</nav>
		{/if}
	</header>

	<main class="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-10 lg:px-8 lg:py-12">
		{@render children()}
	</main>

	<footer class="border-t border-slate-200 bg-white">
		<div
			class="mx-auto flex max-w-6xl flex-col items-start gap-2 px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8"
		>
			<p>Sales — Public Storefront</p>
			<a href="/admin/login" class="-my-2 inline-flex min-h-11 items-center hover:text-slate-900">
				Admin Sign In
			</a>
		</div>
	</footer>
</div>
