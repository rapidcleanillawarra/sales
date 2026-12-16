<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { notifications } from '#lib/notifications.svelte.ts';
	import {
		formatNotificationCount,
		getNotificationTone,
		type UserNotificationItem
	} from '#lib/orders/notifications.ts';
	import { formatRelativeHistoryTime } from '#lib/orders/order-history.ts';

	interface Props {
		orderId: number;
		orderNumber: string;
		count: number;
	}

	let { orderId, orderNumber, count }: Props = $props();

	let open = $state(false);
	let loading = $state(false);
	let loadError = $state<string | null>(null);
	let previewItems = $state<UserNotificationItem[]>([]);
	let buttonEl = $state<HTMLButtonElement | null>(null);
	let popoverEl = $state<HTMLDivElement | null>(null);
	let popoverStyle = $state('');

	const badgeText = $derived(formatNotificationCount(count));

	function updatePopoverPosition() {
		if (!buttonEl || typeof window === 'undefined') return;
		const rect = buttonEl.getBoundingClientRect();
		const viewportWidth = window.innerWidth;
		const viewportHeight = window.innerHeight;
		const popoverWidth = Math.min(340, viewportWidth - 24);
		const estimatedHeight = 320;

		const left = Math.max(
			12,
			Math.min(rect.left, viewportWidth - popoverWidth - 12)
		);

		const spaceBelow = viewportHeight - rect.bottom - 12;
		const showAbove = spaceBelow < estimatedHeight && rect.top > spaceBelow;

		if (showAbove) {
			const bottom = Math.max(12, viewportHeight - rect.top + 6);
			popoverStyle = `left: ${left}px; bottom: ${bottom}px; width: ${popoverWidth}px;`;
		} else {
			const top = Math.min(viewportHeight - 80, rect.bottom + 6);
			popoverStyle = `left: ${left}px; top: ${top}px; width: ${popoverWidth}px;`;
		}
	}

	async function togglePopover(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();

		if (open) {
			open = false;
			return;
		}

		updatePopoverPosition();
		open = true;
		loading = true;
		loadError = null;

		try {
			previewItems = await notifications.fetchOrderUnread(orderId);
		} catch (err) {
			loadError =
				err instanceof Error ? err.message : 'Unable to load order notifications.';
		} finally {
			loading = false;
		}
	}

	async function handleMarkOrderRead(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		open = false;
		await notifications.markOrderRead(orderId);
	}

	function formatActor(item: UserNotificationItem): string {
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
			const target = event.target;
			if (!(target instanceof Node)) return;
			if (buttonEl?.contains(target) || popoverEl?.contains(target)) return;
			open = false;
		}

		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === 'Escape') {
				open = false;
			}
		}

		function handleReposition() {
			updatePopoverPosition();
		}

		document.addEventListener('pointerdown', handlePointerDown);
		document.addEventListener('keydown', handleKeyDown);
		window.addEventListener('resize', handleReposition);
		window.addEventListener('scroll', handleReposition, true);

		return () => {
			document.removeEventListener('pointerdown', handlePointerDown);
			document.removeEventListener('keydown', handleKeyDown);
			window.removeEventListener('resize', handleReposition);
			window.removeEventListener('scroll', handleReposition, true);
		};
	});
</script>

{#if badgeText}
	<button
		bind:this={buttonEl}
		type="button"
		onclick={togglePopover}
		aria-expanded={open}
		aria-haspopup="dialog"
		aria-label={`${count} unread notification${count === 1 ? '' : 's'} for ${orderNumber}`}
		title={`${count} unread notification${count === 1 ? '' : 's'} — click to preview`}
		class="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-none text-white tabular-nums shadow-xs transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
	>
		{badgeText}
	</button>

	{#if open}
		<div
			bind:this={popoverEl}
			role="dialog"
			aria-label={`Unread notifications for ${orderNumber}`}
			style={popoverStyle}
			class="fixed z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl ring-1 ring-slate-900/5"
		>
			<div class="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3.5 py-2.5">
				<div class="flex min-w-0 items-center gap-1.5">
					<span class="truncate font-mono text-xs font-semibold text-slate-900">
						{orderNumber}
					</span>
					<span class="inline-flex items-center rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 tabular-nums ring-1 ring-red-600/20 ring-inset">
						{count} unread
					</span>
				</div>
				<button
					type="button"
					onclick={() => (open = false)}
					aria-label="Close notifications preview"
					class="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
				>
					<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
						<path
							d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
						/>
					</svg>
				</button>
			</div>

			<div class="max-h-64 divide-y divide-slate-100 overflow-y-auto">
				{#if loading}
					<div class="space-y-2.5 px-3.5 py-4">
						{#each [1, 2] as sk (sk)}
							<div class="flex animate-pulse items-start gap-2.5">
								<div class="mt-1 h-2 w-2 rounded-full bg-slate-200"></div>
								<div class="flex-1 space-y-1.5">
									<div class="h-3 w-3/4 rounded bg-slate-200"></div>
									<div class="h-2.5 w-full rounded bg-slate-100"></div>
								</div>
							</div>
						{/each}
					</div>
				{:else if loadError}
					<div class="px-3.5 py-3 text-xs text-red-700 bg-red-50/60">{loadError}</div>
				{:else if previewItems.length === 0}
					<div class="px-3.5 py-5 text-center text-xs text-slate-500">
						No unread notifications remaining for this order.
					</div>
				{:else}
					{#each previewItems.slice(0, 8) as item (item.id)}
						{@const tone = getNotificationTone(item.category, item.severity)}
						<div class="flex items-start gap-2.5 px-3.5 py-2.5">
							<span
								class="mt-1.5 h-2 w-2 shrink-0 rounded-full {tone.dotClass}"
								aria-hidden="true"
							></span>
							<div class="min-w-0 flex-1">
								<div class="flex items-center justify-between gap-2">
									<span class="inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset {tone.badgeClass}">
										{tone.label}
									</span>
									<span class="text-[11px] text-slate-400 tabular-nums">
										{formatRelativeHistoryTime(item.occurredAt)}
									</span>
								</div>
								<p class="mt-1 text-xs font-semibold leading-snug text-slate-900">
									{item.title}
								</p>
								{#if item.description}
									<p class="mt-0.5 line-clamp-2 text-xs text-slate-500">
										{item.description}
									</p>
								{/if}
								<p class="mt-0.5 text-[11px] text-slate-400">{formatActor(item)}</p>
							</div>
						</div>
					{/each}
				{/if}
			</div>

			<div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-3.5 py-2 text-xs">
				<div class="flex items-center gap-2">
					<a
						href={`/admin/orders/${orderId}`}
						onclick={() => (open = false)}
						class="font-semibold text-slate-900 hover:text-indigo-600"
					>
						Open order
					</a>
					<span class="text-slate-300" aria-hidden="true">&middot;</span>
					<a
						href={`/admin/orders/${orderId}?history=1`}
						onclick={() => (open = false)}
						class="font-medium text-indigo-600 hover:text-indigo-700"
					>
						History &amp; Emails
					</a>
				</div>
				<button
					type="button"
					onclick={(event) => void handleMarkOrderRead(event)}
					class="font-medium text-slate-600 hover:text-slate-900"
				>
					Mark read
				</button>
			</div>
		</div>
	{/if}
{/if}
