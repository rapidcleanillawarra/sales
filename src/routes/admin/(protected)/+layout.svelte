<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { isSuperAdmin, ROLE_LABELS } from '#lib/auth/rbac.ts';
	import { getCompanyInitials, isShortCompanyName } from '#lib/company-profile.ts';
	import AdminNavIcon, { type AdminNavIconName } from '#lib/components/admin/AdminNavIcon.svelte';
	import NotificationBell from '#lib/components/admin/NotificationBell.svelte';
	import { notifications } from '#lib/notifications.svelte.ts';
	import type { LayoutProps } from './$types';

	const SIDEBAR_STORAGE_KEY = 'sales-admin:sidebar-collapsed';

	let { data, children }: LayoutProps = $props();

	let mobileMenuOpen = $state(false);
	let ordersMenuOverride = $state<boolean | null>(null);
	let customersMenuOverride = $state<boolean | null>(null);
	let productsMenuOverride = $state<boolean | null>(null);
	let settingsMenuOverride = $state<boolean | null>(null);
	let sidebarCollapsed = $state(false);
	let sidebarHydrated = $state(false);
	let openFlyout = $state<'orders' | 'customers' | 'products' | 'settings' | null>(null);
	let asideElement = $state<HTMLElement | null>(null);

	const superadmin = $derived(isSuperAdmin(data.role));
	const pathname = $derived(page.url.pathname);
	const isOrdersActive = $derived(pathname.startsWith('/admin/orders'));
	const ordersMenuOpen = $derived(ordersMenuOverride ?? isOrdersActive);
	const isAllOrdersActive = $derived(
		pathname === '/admin/orders' ||
			(pathname.startsWith('/admin/orders/') && !pathname.startsWith('/admin/orders/fetch'))
	);
	const isFetchOrdersActive = $derived(pathname.startsWith('/admin/orders/fetch'));
	const isCustomersActive = $derived(pathname.startsWith('/admin/customers'));
	const customersMenuOpen = $derived(customersMenuOverride ?? isCustomersActive);
	const isAllCustomersActive = $derived(
		pathname === '/admin/customers' ||
			(pathname.startsWith('/admin/customers/') && !pathname.startsWith('/admin/customers/fetch'))
	);
	const isFetchCustomersActive = $derived(pathname.startsWith('/admin/customers/fetch'));
	const isProductsActive = $derived(pathname.startsWith('/admin/products'));
	const productsMenuOpen = $derived(productsMenuOverride ?? isProductsActive);
	const isSettingsActive = $derived(pathname.startsWith('/admin/settings'));
	const settingsMenuOpen = $derived(settingsMenuOverride ?? isSettingsActive);

	const companyName = $derived(data.companyProfile.companyName.trim());
	const brandName = $derived(companyName || 'Sales Admin');
	const brandInitials = $derived(getCompanyInitials(companyName, 'SA'));
	const logoUrl = $derived(data.companyProfile.logoUrl);
	const showNameAlongsideLogo = $derived(isShortCompanyName(companyName));
	let logoLoadFailed = $state(false);

	$effect(() => {
		void logoUrl;
		logoLoadFailed = false;
	});

	$effect(() => {
		notifications.hydrateSummary(data.notificationsSummary);
	});

	function syncSidebarDataset(collapsed: boolean) {
		if (collapsed) {
			document.documentElement.dataset.sidebarCollapsed = 'true';
		} else {
			delete document.documentElement.dataset.sidebarCollapsed;
		}
	}

	function toggleSidebar() {
		const next = !sidebarCollapsed;
		sidebarCollapsed = next;
		openFlyout = null;
		syncSidebarDataset(next);
		try {
			window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
		} catch {
			// Ignore storage quota or private-mode errors
		}
	}

	onMount(() => {
		let storedCollapsed = false;
		try {
			storedCollapsed = window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
		} catch {
			storedCollapsed = false;
		}

		sidebarCollapsed = storedCollapsed;
		syncSidebarDataset(storedCollapsed);
		sidebarHydrated = true;
		notifications.triggerBackgroundEmailCheck();

		function handleStorage(event: StorageEvent) {
			if (event.key !== SIDEBAR_STORAGE_KEY) return;
			const next = event.newValue === 'true';
			sidebarCollapsed = next;
			openFlyout = null;
			syncSidebarDataset(next);
		}

		window.addEventListener('storage', handleStorage);
		return () => {
			window.removeEventListener('storage', handleStorage);
		};
	});

	afterNavigate(() => {
		mobileMenuOpen = false;
		openFlyout = null;
		notifications.triggerBackgroundEmailCheck();
		if (page.url.pathname.startsWith('/admin/orders')) {
			ordersMenuOverride = null;
		}
		if (page.url.pathname.startsWith('/admin/customers')) {
			customersMenuOverride = null;
		}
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

	$effect(() => {
		if (openFlyout === null) return;

		function handlePointerDown(event: PointerEvent) {
			if (asideElement && event.target instanceof Node && !asideElement.contains(event.target)) {
				openFlyout = null;
			}
		}

		document.addEventListener('pointerdown', handlePointerDown);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown);
		};
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			mobileMenuOpen = false;
			openFlyout = null;
		}
	}}
/>

{#snippet collapsedTooltip(label: string)}
	<span
		role="tooltip"
		class="pointer-events-none invisible absolute top-1/2 left-full z-50 ml-3 -translate-y-1/2 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-md transition-opacity duration-150 peer-hover:visible peer-hover:opacity-100 peer-focus-visible:visible peer-focus-visible:opacity-100"
	>
		{label}
	</span>
{/snippet}

{#snippet navLink(
	href: string,
	label: string,
	icon: AdminNavIconName,
	active: boolean,
	mobile: boolean,
	collapsed: boolean
)}
	<div class="relative">
		<a
			{href}
			aria-label={collapsed ? label : undefined}
			aria-current={active ? 'page' : undefined}
			class="sidebar-item peer flex items-center rounded-lg transition-colors {collapsed
				? 'h-10 justify-center px-0'
				: `gap-3 px-3 ${mobile ? 'min-h-11 py-2.5' : 'py-2'}`} {active
				? 'bg-slate-100 text-slate-900'
				: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
		>
			<AdminNavIcon name={icon} />
			{#if !collapsed}
				<span class="sidebar-label truncate">{label}</span>
			{/if}
		</a>
		{#if collapsed}
			{@render collapsedTooltip(label)}
		{/if}
	</div>
{/snippet}

{#snippet navLinks(mobile: boolean, collapsed: boolean)}
	{@render navLink('/admin', 'Dashboard', 'dashboard', pathname === '/admin', mobile, collapsed)}
	{#if superadmin}
		<div class="relative">
			<button
				type="button"
				aria-expanded={collapsed ? openFlyout === 'orders' : ordersMenuOpen}
				aria-haspopup={collapsed ? 'menu' : undefined}
				aria-label={collapsed ? 'Orders' : undefined}
				onclick={() => {
					if (collapsed) {
						openFlyout = openFlyout === 'orders' ? null : 'orders';
					} else {
						ordersMenuOverride = !ordersMenuOpen;
					}
				}}
				class="sidebar-item peer flex w-full items-center rounded-lg text-left transition-colors {collapsed
					? 'h-10 justify-center px-0'
					: `justify-between px-3 ${mobile ? 'min-h-11 py-2.5' : 'py-2'}`} {isOrdersActive
					? 'bg-slate-100 text-slate-900'
					: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
			>
				<span class="flex min-w-0 items-center {collapsed ? '' : 'gap-3'}">
					<AdminNavIcon name="orders" />
					{#if !collapsed}
						<span class="sidebar-label truncate">Orders</span>
					{/if}
				</span>
				{#if !collapsed}
					<svg
						class="sidebar-chevron h-4 w-4 shrink-0 transition-transform {ordersMenuOpen
							? 'rotate-180'
							: ''}"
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
				{/if}
			</button>

			{#if collapsed && openFlyout !== 'orders'}
				{@render collapsedTooltip('Orders')}
			{/if}

			{#if collapsed && openFlyout === 'orders'}
				<div
					role="menu"
					aria-label="Orders"
					class="absolute top-0 left-full z-50 ml-3 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5"
				>
					<div class="px-2.5 py-1.5 text-xs font-semibold tracking-wide text-slate-400 uppercase">
						Orders
					</div>
					<a
						href="/admin/orders"
						role="menuitem"
						aria-current={isAllOrdersActive ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {isAllOrdersActive
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="all-products" class="h-4 w-4 shrink-0" />
						<span>All Orders</span>
					</a>
					<a
						href="/admin/orders/fetch"
						role="menuitem"
						aria-current={isFetchOrdersActive ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {isFetchOrdersActive
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="fetch-products" class="h-4 w-4 shrink-0" />
						<span>Fetch Orders</span>
					</a>
				</div>
			{:else if !collapsed && ordersMenuOpen}
				<div class="sidebar-submenu mt-1 ml-3 space-y-1 border-l border-slate-200 pl-3">
					<a
						href="/admin/orders"
						aria-current={isAllOrdersActive ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {isAllOrdersActive
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="all-products" class="h-4 w-4 shrink-0" />
						<span class="truncate">All Orders</span>
					</a>
					<a
						href="/admin/orders/fetch"
						aria-current={isFetchOrdersActive ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {isFetchOrdersActive
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="fetch-products" class="h-4 w-4 shrink-0" />
						<span class="truncate">Fetch Orders</span>
					</a>
				</div>
			{/if}
		</div>
	{:else}
		{@render navLink(
			'/admin/orders',
			'Orders',
			'orders',
			pathname.startsWith('/admin/orders'),
			mobile,
			collapsed
		)}
	{/if}
	{#if superadmin}
		<div class="relative">
			<button
				type="button"
				aria-expanded={collapsed ? openFlyout === 'customers' : customersMenuOpen}
				aria-haspopup={collapsed ? 'menu' : undefined}
				aria-label={collapsed ? 'Customers' : undefined}
				onclick={() => {
					if (collapsed) {
						openFlyout = openFlyout === 'customers' ? null : 'customers';
					} else {
						customersMenuOverride = !customersMenuOpen;
					}
				}}
				class="sidebar-item peer flex w-full items-center rounded-lg text-left transition-colors {collapsed
					? 'h-10 justify-center px-0'
					: `justify-between px-3 ${mobile ? 'min-h-11 py-2.5' : 'py-2'}`} {isCustomersActive
					? 'bg-slate-100 text-slate-900'
					: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
			>
				<span class="flex min-w-0 items-center {collapsed ? '' : 'gap-3'}">
					<AdminNavIcon name="customers" />
					{#if !collapsed}
						<span class="sidebar-label truncate">Customers</span>
					{/if}
				</span>
				{#if !collapsed}
					<svg
						class="sidebar-chevron h-4 w-4 shrink-0 transition-transform {customersMenuOpen
							? 'rotate-180'
							: ''}"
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
				{/if}
			</button>

			{#if collapsed && openFlyout !== 'customers'}
				{@render collapsedTooltip('Customers')}
			{/if}

			{#if collapsed && openFlyout === 'customers'}
				<div
					role="menu"
					aria-label="Customers"
					class="absolute top-0 left-full z-50 ml-3 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5"
				>
					<div class="px-2.5 py-1.5 text-xs font-semibold tracking-wide text-slate-400 uppercase">
						Customers
					</div>
					<a
						href="/admin/customers"
						role="menuitem"
						aria-current={isAllCustomersActive ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {isAllCustomersActive
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="all-products" class="h-4 w-4 shrink-0" />
						<span>All Customers</span>
					</a>
					<a
						href="/admin/customers/fetch"
						role="menuitem"
						aria-current={isFetchCustomersActive ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {isFetchCustomersActive
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="fetch-products" class="h-4 w-4 shrink-0" />
						<span>Fetch Customers</span>
					</a>
				</div>
			{:else if !collapsed && customersMenuOpen}
				<div class="sidebar-submenu mt-1 ml-3 space-y-1 border-l border-slate-200 pl-3">
					<a
						href="/admin/customers"
						aria-current={isAllCustomersActive ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {isAllCustomersActive
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="all-products" class="h-4 w-4 shrink-0" />
						<span class="truncate">All Customers</span>
					</a>
					<a
						href="/admin/customers/fetch"
						aria-current={isFetchCustomersActive ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {isFetchCustomersActive
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="fetch-products" class="h-4 w-4 shrink-0" />
						<span class="truncate">Fetch Customers</span>
					</a>
				</div>
			{/if}
		</div>
	{:else}
		{@render navLink(
			'/admin/customers',
			'Customers',
			'customers',
			pathname.startsWith('/admin/customers'),
			mobile,
			collapsed
		)}
	{/if}

	{@render navLink(
		'/admin/brochures',
		'Brochures',
		'brochures',
		pathname.startsWith('/admin/brochures'),
		mobile,
		collapsed
	)}

	{#if superadmin}
		{@render navLink(
			'/admin/shipping',
			'Shipping',
			'shipping',
			pathname.startsWith('/admin/shipping'),
			mobile,
			collapsed
		)}

		<div class="relative">
			<button
				type="button"
				aria-expanded={collapsed ? openFlyout === 'products' : productsMenuOpen}
				aria-haspopup={collapsed ? 'menu' : undefined}
				aria-label={collapsed ? 'Products' : undefined}
				onclick={() => {
					if (collapsed) {
						openFlyout = openFlyout === 'products' ? null : 'products';
					} else {
						productsMenuOverride = !productsMenuOpen;
					}
				}}
				class="sidebar-item peer flex w-full items-center rounded-lg text-left transition-colors {collapsed
					? 'h-10 justify-center px-0'
					: `justify-between px-3 ${mobile ? 'min-h-11 py-2.5' : 'py-2'}`} {isProductsActive
					? 'bg-slate-100 text-slate-900'
					: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
			>
				<span class="flex min-w-0 items-center {collapsed ? '' : 'gap-3'}">
					<AdminNavIcon name="products" />
					{#if !collapsed}
						<span class="sidebar-label truncate">Products</span>
					{/if}
				</span>
				{#if !collapsed}
					<svg
						class="sidebar-chevron h-4 w-4 shrink-0 transition-transform {productsMenuOpen
							? 'rotate-180'
							: ''}"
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
				{/if}
			</button>

			{#if collapsed && openFlyout !== 'products'}
				{@render collapsedTooltip('Products')}
			{/if}

			{#if collapsed && openFlyout === 'products'}
				<div
					role="menu"
					aria-label="Products"
					class="absolute top-0 left-full z-50 ml-3 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5"
				>
					<div class="px-2.5 py-1.5 text-xs font-semibold tracking-wide text-slate-400 uppercase">
						Products
					</div>
					<a
						href="/admin/products"
						role="menuitem"
						aria-current={pathname === '/admin/products' ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {pathname ===
						'/admin/products'
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="all-products" class="h-4 w-4 shrink-0" />
						<span>All Products</span>
					</a>
					<a
						href="/admin/products/fetch"
						role="menuitem"
						aria-current={pathname.startsWith('/admin/products/fetch') ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {pathname.startsWith(
							'/admin/products/fetch'
						)
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="fetch-products" class="h-4 w-4 shrink-0" />
						<span>Fetch Products</span>
					</a>
				</div>
			{:else if !collapsed && productsMenuOpen}
				<div class="sidebar-submenu mt-1 ml-3 space-y-1 border-l border-slate-200 pl-3">
					<a
						href="/admin/products"
						aria-current={pathname === '/admin/products' ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {pathname === '/admin/products'
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="all-products" class="h-4 w-4 shrink-0" />
						<span class="truncate">All Products</span>
					</a>
					<a
						href="/admin/products/fetch"
						aria-current={pathname.startsWith('/admin/products/fetch') ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {pathname.startsWith('/admin/products/fetch')
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="fetch-products" class="h-4 w-4 shrink-0" />
						<span class="truncate">Fetch Products</span>
					</a>
				</div>
			{/if}
		</div>

		{@render navLink(
			'/admin/users',
			'Users & Roles',
			'users',
			pathname.startsWith('/admin/users'),
			mobile,
			collapsed
		)}

		<div class="relative">
			<button
				type="button"
				aria-expanded={collapsed ? openFlyout === 'settings' : settingsMenuOpen}
				aria-haspopup={collapsed ? 'menu' : undefined}
				aria-label={collapsed ? 'Settings' : undefined}
				onclick={() => {
					if (collapsed) {
						openFlyout = openFlyout === 'settings' ? null : 'settings';
					} else {
						settingsMenuOverride = !settingsMenuOpen;
					}
				}}
				class="sidebar-item peer flex w-full items-center rounded-lg text-left transition-colors {collapsed
					? 'h-10 justify-center px-0'
					: `justify-between px-3 ${mobile ? 'min-h-11 py-2.5' : 'py-2'}`} {isSettingsActive
					? 'bg-slate-100 text-slate-900'
					: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
			>
				<span class="flex min-w-0 items-center {collapsed ? '' : 'gap-3'}">
					<AdminNavIcon name="settings" />
					{#if !collapsed}
						<span class="sidebar-label truncate">Settings</span>
					{/if}
				</span>
				{#if !collapsed}
					<svg
						class="sidebar-chevron h-4 w-4 shrink-0 transition-transform {settingsMenuOpen
							? 'rotate-180'
							: ''}"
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
				{/if}
			</button>

			{#if collapsed && openFlyout !== 'settings'}
				{@render collapsedTooltip('Settings')}
			{/if}

			{#if collapsed && openFlyout === 'settings'}
				<div
					role="menu"
					aria-label="Settings"
					class="absolute top-0 left-full z-50 ml-3 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5"
				>
					<div class="px-2.5 py-1.5 text-xs font-semibold tracking-wide text-slate-400 uppercase">
						Settings
					</div>
					<a
						href="/admin/settings/company-profile"
						role="menuitem"
						aria-current={pathname.startsWith('/admin/settings/company-profile')
							? 'page'
							: undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {pathname.startsWith(
							'/admin/settings/company-profile'
						)
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="building" class="h-4 w-4 shrink-0" />
						<span>Company Profile</span>
					</a>
					<a
						href="/admin/settings/neto-maropost"
						role="menuitem"
						aria-current={pathname.startsWith('/admin/settings/neto-maropost') ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {pathname.startsWith(
							'/admin/settings/neto-maropost'
						)
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="connection" class="h-4 w-4 shrink-0" />
						<span>Neto Maropost connection</span>
					</a>
					<a
						href="/admin/settings/email"
						role="menuitem"
						aria-current={pathname.startsWith('/admin/settings/email') ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors {pathname.startsWith(
							'/admin/settings/email'
						)
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="mail" class="h-4 w-4 shrink-0" />
						<span>Email Settings</span>
					</a>
				</div>
			{:else if !collapsed && settingsMenuOpen}
				<div class="sidebar-submenu mt-1 ml-3 space-y-1 border-l border-slate-200 pl-3">
					<a
						href="/admin/settings/company-profile"
						aria-current={pathname.startsWith('/admin/settings/company-profile')
							? 'page'
							: undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {pathname.startsWith('/admin/settings/company-profile')
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="building" class="h-4 w-4 shrink-0" />
						<span class="truncate">Company Profile</span>
					</a>
					<a
						href="/admin/settings/neto-maropost"
						aria-current={pathname.startsWith('/admin/settings/neto-maropost') ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {pathname.startsWith('/admin/settings/neto-maropost')
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="connection" class="h-4 w-4 shrink-0" />
						<span class="truncate">Neto Maropost connection</span>
					</a>
					<a
						href="/admin/settings/email"
						aria-current={pathname.startsWith('/admin/settings/email') ? 'page' : undefined}
						class="flex items-center gap-2.5 rounded-lg px-3 transition-colors {mobile
							? 'min-h-11 py-2.5'
							: 'py-2'} {pathname.startsWith('/admin/settings/email')
							? 'bg-slate-100 text-slate-900'
							: 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
					>
						<AdminNavIcon name="mail" class="h-4 w-4 shrink-0" />
						<span class="truncate">Email Settings</span>
					</a>
				</div>
			{/if}
		</div>
	{/if}
{/snippet}

<div class="flex min-h-dvh bg-slate-100 text-slate-900">
	<aside
		bind:this={asideElement}
		data-hydrated={sidebarHydrated ? 'true' : 'false'}
		class="admin-sidebar relative z-40 hidden shrink-0 flex-col border-r border-slate-200 bg-white md:sticky md:top-0 md:flex md:h-dvh {sidebarCollapsed
			? 'w-16'
			: 'w-64'} {sidebarHydrated
			? 'transition-[width] duration-200 ease-in-out motion-reduce:transition-none'
			: ''}"
	>
		<div
			class="sidebar-brand-header flex h-16 shrink-0 items-center border-b border-slate-200 {sidebarCollapsed
				? 'justify-center px-0'
				: 'px-5'}"
		>
			<a
				href="/admin"
				aria-label={sidebarCollapsed || (logoUrl && !logoLoadFailed && !showNameAlongsideLogo)
					? brandName
					: undefined}
				title={sidebarCollapsed || (logoUrl && !logoLoadFailed && !showNameAlongsideLogo)
					? brandName
					: undefined}
				class="flex min-w-0 items-center gap-2.5 text-base font-semibold text-slate-900"
			>
				{#if logoUrl && !logoLoadFailed}
					{#if sidebarCollapsed}
						<span class="sidebar-brand-logo flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md">
							<img
								src={logoUrl}
								alt={brandName}
								class="h-full w-full object-contain"
								onerror={() => (logoLoadFailed = true)}
							/>
						</span>
					{:else if showNameAlongsideLogo}
						<img
							src={logoUrl}
							alt=""
							class="sidebar-brand-logo max-h-9 max-w-[96px] shrink-0 object-contain"
							onerror={() => (logoLoadFailed = true)}
						/>
						<span class="sidebar-label truncate">{brandName}</span>
					{:else}
						<img
							src={logoUrl}
							alt={brandName}
							class="sidebar-brand-logo max-h-9 max-w-full object-contain"
							onerror={() => (logoLoadFailed = true)}
						/>
					{/if}
				{:else}
					<span
						class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white"
					>
						{brandInitials}
					</span>
					{#if !sidebarCollapsed}
						<span class="sidebar-label truncate">{brandName}</span>
					{/if}
				{/if}
			</a>
		</div>

		<nav
			aria-label="Admin sidebar navigation"
			class="sidebar-nav flex-1 space-y-1 text-sm font-medium {sidebarCollapsed
				? 'overflow-visible px-2 py-3'
				: 'overflow-y-auto p-3'}"
		>
			{@render navLinks(false, sidebarCollapsed)}
		</nav>

		<div class="sidebar-footer shrink-0 border-t border-slate-200 {sidebarCollapsed ? 'p-2' : 'p-3'}">
			<div class="relative">
				<button
					type="button"
					onclick={toggleSidebar}
					aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Minimize sidebar'}
					aria-expanded={!sidebarCollapsed}
					class="sidebar-item peer flex w-full items-center rounded-lg text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 {sidebarCollapsed
						? 'h-10 justify-center px-0'
						: 'gap-3 px-3 py-2'}"
				>
					<AdminNavIcon name={sidebarCollapsed ? 'panel-open' : 'panel-close'} />
					{#if !sidebarCollapsed}
						<span class="sidebar-label truncate">Minimize</span>
					{/if}
				</button>
				{#if sidebarCollapsed}
					{@render collapsedTooltip('Expand sidebar')}
				{/if}
			</div>
		</div>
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
					<svg
						class="h-5 w-5"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						aria-hidden="true"
					>
						<path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
					</svg>
				</button>
				<a
					href="/admin"
					aria-label={logoUrl && !logoLoadFailed && !showNameAlongsideLogo ? brandName : undefined}
					title={logoUrl && !logoLoadFailed && !showNameAlongsideLogo ? brandName : undefined}
					class="flex min-w-0 items-center gap-2 font-semibold text-slate-900"
				>
					{#if logoUrl && !logoLoadFailed}
						<img
							src={logoUrl}
							alt={showNameAlongsideLogo ? '' : brandName}
							class="max-h-8 max-w-[140px] shrink-0 object-contain"
							onerror={() => (logoLoadFailed = true)}
						/>
						{#if showNameAlongsideLogo}
							<span class="truncate">{brandName}</span>
						{/if}
					{:else}
						<span
							class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white"
						>
							{brandInitials}
						</span>
						<span class="truncate">{brandName}</span>
					{/if}
				</a>
			</div>
			<div class="hidden text-sm font-medium text-slate-500 md:block">Admin Workspace</div>

			<div class="flex shrink-0 items-center gap-2 sm:gap-3">
				<NotificationBell />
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
						<a
							href="/admin"
							aria-label={logoUrl && !logoLoadFailed && !showNameAlongsideLogo ? brandName : undefined}
							title={logoUrl && !logoLoadFailed && !showNameAlongsideLogo ? brandName : undefined}
							class="flex min-w-0 items-center gap-2 text-base font-semibold text-slate-900"
						>
							{#if logoUrl && !logoLoadFailed}
								<img
									src={logoUrl}
									alt={showNameAlongsideLogo ? '' : brandName}
									class="max-h-8 max-w-[140px] shrink-0 object-contain"
									onerror={() => (logoLoadFailed = true)}
								/>
								{#if showNameAlongsideLogo}
									<span class="truncate">{brandName}</span>
								{/if}
							{:else}
								<span
									class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white"
								>
									{brandInitials}
								</span>
								<span class="truncate">{brandName}</span>
							{/if}
						</a>
						<button
							type="button"
							class="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
							aria-label="Close navigation menu"
							onclick={() => (mobileMenuOpen = false)}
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

					<nav class="flex-1 space-y-1 overflow-y-auto p-4 text-sm font-medium">
						{@render navLinks(true, false)}
					</nav>

					<div
						class="space-y-3 border-t border-slate-200 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
					>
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

		<main class="min-w-0 flex-1 p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-6">
			{@render children()}
		</main>
	</div>
</div>

<style>
	:global(html[data-sidebar-collapsed='true']) .admin-sidebar[data-hydrated='false'] {
		width: 4rem;
	}

	:global(html[data-sidebar-collapsed='true'])
		.admin-sidebar[data-hydrated='false']
		.sidebar-brand-header {
		justify-content: center;
		padding-left: 0;
		padding-right: 0;
	}

	:global(html[data-sidebar-collapsed='true']) .admin-sidebar[data-hydrated='false'] .sidebar-nav {
		padding-left: 0.5rem;
		padding-right: 0.5rem;
	}

	:global(html[data-sidebar-collapsed='true']) .admin-sidebar[data-hydrated='false'] .sidebar-footer {
		padding: 0.5rem;
	}

	:global(html[data-sidebar-collapsed='true']) .admin-sidebar[data-hydrated='false'] .sidebar-item {
		justify-content: center;
		padding-left: 0;
		padding-right: 0;
		gap: 0;
	}

	:global(html[data-sidebar-collapsed='true']) .admin-sidebar[data-hydrated='false'] .sidebar-label,
	:global(html[data-sidebar-collapsed='true']) .admin-sidebar[data-hydrated='false'] .sidebar-chevron,
	:global(html[data-sidebar-collapsed='true']) .admin-sidebar[data-hydrated='false'] .sidebar-submenu {
		display: none;
	}

	:global(html[data-sidebar-collapsed='true'])
		.admin-sidebar[data-hydrated='false']
		.sidebar-brand-logo {
		max-width: 2rem;
		max-height: 2rem;
	}
</style>
