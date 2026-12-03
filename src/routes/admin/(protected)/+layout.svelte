<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { isSuperAdmin, ROLE_LABELS } from '#lib/auth/rbac.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	let mobileMenuOpen = $state(false);
	let productsMenuOverride = $state<boolean | null>(null);
	let settingsMenuOverride = $state<boolean | null>(null);
	const superadmin = $derived(isSuperAdmin(data.role));
	const pathname = $derived(page.url.pathname);
	const isProductsActive = $derived(pathname.startsWith('/admin/products'));
	const productsMenuOpen = $derived(productsMenuOverride ?? isProductsActive);
	const isSettingsActive = $derived(pathname.startsWith('/admin/settings'));
	const settingsMenuOpen = $derived(settingsMenuOverride ?? isSettingsActive);

	afterNavigate(() => {
		mobileMenuOpen = false;
		if (page.url.pathname.startsWith('/admin/products')) {
			productsMenuOverride = null;
		}
		if (page.url.pathname.startsWith('/admin/settings')) {
			settingsMenuOverride = null;
		}
	});

	$effect(() => {
		if (!mobileMenuOpen) return;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			document.body.style.overflow = previousOverflow;
		};
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') mobileMenuOpen = false;
	}}
/>

{#snippet navLinks(mobile: boolean)}
	<a
		href="/admin"
		class="flex items-center rounded-lg px-3 transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {pathname === '/admin'
			? 'bg-slate-100 text-slate-900'
			: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
	>
		Dashboard
	</a>

	<a
		href="/admin/orders"
		class="flex items-center rounded-lg px-3 transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {pathname.startsWith('/admin/orders')
			? 'bg-slate-100 text-slate-900'
			: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
	>
		Orders
	</a>

	<a
		href="/admin/customers"
		class="flex items-center rounded-lg px-3 transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {pathname.startsWith('/admin/customers')
			? 'bg-slate-100 text-slate-900'
			: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
	>
		Customers
	</a>

	{#if superadmin}
		<div>
			<button
				type="button"
				aria-expanded={productsMenuOpen}
				onclick={() => (productsMenuOverride = !productsMenuOpen)}
				class="flex w-full items-center justify-between rounded-lg px-3 text-left transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {isProductsActive
					? 'bg-slate-100 text-slate-900'
					: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
			>
				<span>Products</span>
				<svg
					class="h-4 w-4 shrink-0 transition-transform {productsMenuOpen ? 'rotate-180' : ''}"
					viewBox="0 0 20 20"
					fill="currentColor"
					aria-hidden="true"
				>
					<path
						fill-rule="evenodd"
						d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
						clip-rule="evenodd"
					/>
				</svg>
			</button>

			{#if productsMenuOpen}
				<div class="mt-1 ml-3 space-y-1 border-l border-slate-200 pl-3">
					<a
						href="/admin/products"
						class="flex items-center rounded-lg px-3 transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {pathname === '/admin/products'
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						All Products
					</a>
					<a
						href="/admin/products/fetch"
						class="flex items-center rounded-lg px-3 transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {pathname.startsWith('/admin/products/fetch')
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						Fetch Products
					</a>
				</div>
			{/if}
		</div>

		<a
			href="/admin/users"
			class="flex items-center rounded-lg px-3 transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {pathname.startsWith('/admin/users')
				? 'bg-slate-100 text-slate-900'
				: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
		>
			Users &amp; Roles
		</a>

		<div>
			<button
				type="button"
				aria-expanded={settingsMenuOpen}
				onclick={() => (settingsMenuOverride = !settingsMenuOpen)}
				class="flex w-full items-center justify-between rounded-lg px-3 text-left transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {isSettingsActive
					? 'bg-slate-100 text-slate-900'
					: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
			>
				<span>Settings</span>
				<svg
					class="h-4 w-4 shrink-0 transition-transform {settingsMenuOpen ? 'rotate-180' : ''}"
					viewBox="0 0 20 20"
					fill="currentColor"
					aria-hidden="true"
				>
					<path
						fill-rule="evenodd"
						d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
						clip-rule="evenodd"
					/>
				</svg>
			</button>

			{#if settingsMenuOpen}
				<div class="mt-1 ml-3 space-y-1 border-l border-slate-200 pl-3">
					<a
						href="/admin/settings/neto-maropost"
						class="flex items-center rounded-lg px-3 transition-colors {mobile ? 'min-h-11 py-2.5' : 'py-2'} {pathname.startsWith('/admin/settings/neto-maropost')
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						Neto Maropost connection
					</a>
				</div>
			{/if}
		</div>
	{/if}

	<a
		href="/"
		class="flex items-center rounded-lg px-3 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 {mobile ? 'min-h-11 py-2.5' : 'py-2'}"
	>
		View Public Site
	</a>
{/snippet}

<div class="flex min-h-dvh bg-slate-100 text-slate-900">
	<aside class="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:sticky md:top-0 md:flex md:h-dvh">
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
			{@render navLinks(false)}
		</nav>
	</aside>

	<div class="flex min-w-0 flex-1 flex-col">
		<header
			class="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:h-16 sm:px-6"
		>
			<div class="flex min-w-0 items-center gap-2 md:hidden">
				<button
					type="button"
					class="-ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
					aria-expanded={mobileMenuOpen}
					aria-controls="admin-mobile-drawer"
					aria-label="Open navigation menu"
					onclick={() => (mobileMenuOpen = true)}
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
					</svg>
				</button>
				<a href="/admin" class="flex min-w-0 items-center gap-2 font-semibold text-slate-900">
					<span
						class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white"
					>
						SA
					</span>
					<span class="truncate">Sales Admin</span>
				</a>
			</div>
			<div class="hidden text-sm font-medium text-slate-500 md:block">Admin Workspace</div>

			<div class="flex shrink-0 items-center gap-2 sm:gap-3">
				<span
					class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset {superadmin
						? 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
						: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'}"
				>
					{ROLE_LABELS[data.role]}
				</span>
				<span class="hidden max-w-[200px] truncate text-sm text-slate-600 lg:inline">
					{data.user.email ?? 'Signed in'}
				</span>
				<form method="POST" action="/admin/logout" class="hidden md:block">
					<button
						type="submit"
						class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
					>
						Sign Out
					</button>
				</form>
			</div>
		</header>

		{#if mobileMenuOpen}
			<div class="md:hidden">
				<button
					type="button"
					aria-label="Close navigation menu"
					onclick={() => (mobileMenuOpen = false)}
					class="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px]"
				></button>

				<div
					id="admin-mobile-drawer"
					role="dialog"
					aria-modal="true"
					aria-label="Admin navigation"
					class="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl"
				>
					<div class="flex h-14 items-center justify-between border-b border-slate-200 px-4">
						<a href="/admin" class="flex items-center gap-2 text-base font-semibold text-slate-900">
							<span
								class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white"
							>
								SA
							</span>
							<span>Sales Admin</span>
						</a>
						<button
							type="button"
							class="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
							aria-label="Close navigation menu"
							onclick={() => (mobileMenuOpen = false)}
						>
							<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
								<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
							</svg>
						</button>
					</div>

					<nav class="flex-1 space-y-1 overflow-y-auto p-4 text-sm font-medium">
						{@render navLinks(true)}
					</nav>

					<div class="space-y-3 border-t border-slate-200 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
						<div class="space-y-1">
							<p class="text-sm font-medium break-all text-slate-900">
								{data.user.email ?? 'Signed in'}
							</p>
							<span
								class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {superadmin
									? 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
									: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'}"
							>
								{ROLE_LABELS[data.role]}
							</span>
						</div>
						<form method="POST" action="/admin/logout">
							<button
								type="submit"
								class="flex min-h-11 w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
							>
								Sign Out
							</button>
						</form>
					</div>
				</div>
			</div>
		{/if}

		<main class="flex-1 p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-6">
			{@render children()}
		</main>
	</div>
</div>
