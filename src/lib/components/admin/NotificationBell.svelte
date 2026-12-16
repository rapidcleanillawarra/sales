<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import { notifications } from '#lib/notifications.svelte.ts';
	import {
		buildNotificationOrderHref,
		formatNotificationCount,
		getNotificationTone,
		type UserNotificationItem
	} from '#lib/orders/notifications.ts';
	import { formatRelativeHistoryTime } from '#lib/orders/order-history.ts';

	let open = $state(false);
	let containerEl = $state<HTMLDivElement | null>(null);

	const unreadBadgeText = $derived(formatNotificationCount(notifications.unreadCount));

	function toggleDropdown() {
		const next = !open;
		open = next;
		if (next) {
			void notifications.refreshFeed({
				filter: notifications.activeTab,
				pollEmails: false
			});
			notifications.triggerBackgroundEmailCheck({ refreshOpenFeed: true });
		}
	}

	function handleRefreshClick() {
		void notifications.refreshFeed({
			filter: notifications.activeTab,
			pollEmails: true,
			forcePoll: true
		});
	}

	async function handleItemClick(event: MouseEvent, item: UserNotificationItem) {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
			return;
		}
		event.preventDefault();
		open = false;
		if (!item.readAt) {
			void notifications.markNotificationRead(item.id);
		}
		await goto(buildNotificationOrderHref(item));
	}

	function handleMarkSingleRead(event: MouseEvent, notificationId: number) {
		event.preventDefault();
		event.stopPropagation();
		void notifications.markNotificationRead(notificationId);
	}

	function formatActorSummary(item: UserNotificationItem): string {
		if (item.actorName?.trim()) return item.actorName.trim();
		if (item.actorEmail?.trim()) return item.actorEmail.trim();
		if (item.actorType === 'customer') return 'Customer';
		if (item.actorType === 'system') return 'System';
		return 'Staff';
	}

	afterNavigate(() => {
		open = false;
	});

	$effect(() => {
		if (!open) return;

		function handlePointerDown(event: PointerEvent) {
			if (containerEl && event.target instanceof Node && !containerEl.contains(event.target)) {
				open = false;
			}
		}

		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === 'Escape') {
				open = false;
			}
		}

		document.addEventListener('pointerdown', handlePointerDown);
		document.addEventListener('keydown', handleKeyDown);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown);
			document.removeEventListener('keydown', handleKeyDown);
		};
	});
</script>

<div bind:this={containerEl} class="relative">
	<button
		type="button"
		onclick={toggleDropdown}
		aria-expanded={open}
		aria-haspopup="dialog"
		aria-label={notifications.unreadCount > 0
			? `Notifications (${notifications.unreadCount} unread)`
			: 'Notifications'}
		title="Notifications"
		class="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-transparent text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 {open
			? 'bg-slate-100 text-slate-900'
			: ''}"
	>
		<svg
			class="h-5 w-5"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.8"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
			<path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
		</svg>

		{#if unreadBadgeText}
			<span
				class="absolute -top-0.5 -right-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white tabular-nums ring-2 ring-white"
			>
				{unreadBadgeText}
			</span>
		{/if}
	</button>

	{#if open}
		<div
			role="dialog"
			aria-label="Notifications"
			class="fixed top-14 right-3 left-3 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl ring-1 ring-slate-900/5 sm:absolute sm:top-full sm:right-0 sm:left-auto sm:mt-2 sm:w-96"
		>
			<!-- Header -->
			<div class="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
				<div class="flex items-center gap-2">
					<h2 class="text-sm font-semibold text-slate-900">Notifications</h2>
					{#if notifications.unreadCount > 0}
						<span
							class="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-red-700 ring-1 ring-red-600/20 ring-inset"
						>
							{notifications.unreadCount} unread
						</span>
					{/if}
				</div>

				<div class="flex items-center gap-1">
					<button
						type="button"
						onclick={handleRefreshClick}
						disabled={notifications.loading}
						title="Refresh notifications and check for new emails"
						aria-label="Refresh notifications and check for new emails"
						class="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
					>
						<svg
							class="h-4 w-4 {notifications.loading ? 'animate-spin' : ''}"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
							<path d="M3 3v5h5" />
							<path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
							<path d="M16 16h5v5" />
						</svg>
					</button>

					{#if notifications.unreadCount > 0}
						<button
							type="button"
							onclick={() => void notifications.markAllRead()}
							class="rounded-md px-2 py-1 text-xs font-medium text-indigo-600 transition-colors hover:bg-indigo-50 hover:text-indigo-700"
						>
							Mark all read
						</button>
					{/if}
				</div>
			</div>

			<!-- Unread / All Tabs -->
			<div class="flex items-center gap-1 border-b border-slate-100 bg-slate-50/70 px-3 py-2">
				<button
					type="button"
					onclick={() => notifications.setActiveTab('unread')}
					class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors {notifications.activeTab ===
					'unread'
						? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
						: 'text-slate-600 hover:text-slate-900'}"
				>
					<span>Unread</span>
					{#if notifications.unreadCount > 0}
						<span class="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] leading-none text-white tabular-nums">
							{unreadBadgeText}
						</span>
					{/if}
				</button>
				<button
					type="button"
					onclick={() => notifications.setActiveTab('all')}
					class="inline-flex items-center rounded-md px-2.5 py-1 text-xs font-semibold transition-colors {notifications.activeTab ===
					'all'
						? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
						: 'text-slate-600 hover:text-slate-900'}"
				>
					All
				</button>
			</div>

			<!-- Feed -->
			<div class="max-h-[420px] divide-y divide-slate-100 overflow-y-auto">
				{#if notifications.error}
					<div class="px-4 py-3 text-xs text-red-700 bg-red-50/80" role="alert">
						{notifications.error}
					</div>
				{/if}

				{#if notifications.loading && notifications.items.length === 0}
					<div class="space-y-3 px-4 py-5">
						{#each [1, 2, 3] as skeleton (skeleton)}
							<div class="flex animate-pulse items-start gap-3">
								<div class="mt-1 h-2.5 w-2.5 rounded-full bg-slate-200"></div>
								<div class="flex-1 space-y-2">
									<div class="h-3 w-3/4 rounded bg-slate-200"></div>
									<div class="h-2.5 w-full rounded bg-slate-100"></div>
								</div>
							</div>
						{/each}
					</div>
				{:else if notifications.items.length === 0}
					<div class="px-4 py-10 text-center">
						<p class="text-sm font-medium text-slate-700">
							{notifications.activeTab === 'unread'
								? "You're all caught up"
								: 'No notifications yet'}
						</p>
						<p class="mt-1 text-xs text-slate-500">
							{notifications.activeTab === 'unread'
								? 'New order changes, status updates, and emails will appear here.'
								: 'Order updates and customer emails will be listed here.'}
						</p>
					</div>
				{:else}
					{#each notifications.items as item (item.id)}
						{@const tone = getNotificationTone(item.category, item.severity)}
						{@const isUnread = !item.readAt}
						<div
							class="group relative flex items-start gap-3 px-4 py-3 transition-colors hover:bg-slate-50 {isUnread
								? 'bg-indigo-50/30'
								: 'bg-white'}"
						>
							<span
								class="mt-1.5 h-2 w-2 shrink-0 rounded-full {tone.dotClass}"
								aria-hidden="true"
							></span>

							<a
								href={buildNotificationOrderHref(item)}
								onclick={(event) => void handleItemClick(event, item)}
								class="min-w-0 flex-1 focus:outline-none"
							>
								<div class="flex flex-wrap items-center gap-1.5">
									<span
										class="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800"
									>
										{item.orderNumber}
									</span>
									<span
										class="inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset {tone.badgeClass}"
									>
										{tone.label}
									</span>
									<span class="ml-auto text-[11px] text-slate-400 tabular-nums">
										{formatRelativeHistoryTime(item.occurredAt)}
									</span>
								</div>

								<p
									class="mt-1 text-xs leading-snug {isUnread
										? 'font-semibold text-slate-900'
										: 'font-medium text-slate-700'}"
								>
									{item.title}
								</p>

								{#if item.description}
									<p class="mt-0.5 line-clamp-2 text-xs text-slate-500">
										{item.description}
									</p>
								{/if}

								<p class="mt-1 text-[11px] text-slate-400">
									{formatActorSummary(item)}
								</p>
							</a>

							{#if isUnread}
								<button
									type="button"
									onclick={(event) => handleMarkSingleRead(event, item.id)}
									title="Mark as read"
									aria-label={`Mark ${item.orderNumber} notification as read`}
									class="mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
								>
									<svg
										class="h-3.5 w-3.5"
										viewBox="0 0 20 20"
										fill="currentColor"
										aria-hidden="true"
									>
										<path
											fill-rule="evenodd"
											d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
											clip-rule="evenodd"
										/>
									</svg>
								</button>
							{/if}
						</div>
					{/each}
				{/if}
			</div>

			<!-- Footer -->
			<div class="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-xs">
				<a
					href="/admin/orders?unread=1"
					onclick={() => (open = false)}
					class="font-medium text-indigo-600 hover:text-indigo-700"
				>
					View unread orders
				</a>
				<a
					href="/admin/orders"
					onclick={() => (open = false)}
					class="font-medium text-slate-600 hover:text-slate-900"
				>
					All orders
				</a>
			</div>
		</div>
	{/if}
</div>
