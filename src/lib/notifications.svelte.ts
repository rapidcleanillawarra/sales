import type {
	NotificationFilter,
	NotificationsFeedResponse,
	NotificationsSummary,
	OrderUnreadCounts,
	UserNotificationItem
} from '#lib/orders/notifications.ts';

const CLIENT_EMAIL_POLL_INTERVAL_MS = 120_000;

let unreadCount = $state(0);
let orderUnreadCounts = $state<OrderUnreadCounts>({});
let items = $state<UserNotificationItem[]>([]);
let activeTab = $state<NotificationFilter>('unread');
let loading = $state(false);
let pollingEmails = $state(false);
let error = $state<string | null>(null);
let lastEmailPollTriggeredAt = 0;
let inFlightFeedPromise: Promise<void> | null = null;
let inFlightBackgroundCheck: Promise<void> | null = null;

function applySummary(summary: NotificationsSummary) {
	unreadCount = summary.unreadCount;
	orderUnreadCounts = { ...summary.orderUnreadCounts };
}

function computeUnreadOrderCount(counts: OrderUnreadCounts): number {
	let total = 0;
	for (const count of Object.values(counts)) {
		if (Number.isFinite(count) && count > 0) {
			total += 1;
		}
	}
	return total;
}

async function refreshFeed(
	options: {
		filter?: NotificationFilter;
		pollEmails?: boolean;
		forcePoll?: boolean;
		limit?: number;
	} = {}
): Promise<void> {
	if (typeof window === 'undefined') return;

	const targetFilter = options.filter ?? activeTab;
	if (options.filter) {
		activeTab = options.filter;
	}

	const params = new URLSearchParams({
		filter: targetFilter,
		limit: String(options.limit ?? 30)
	});
	if (options.pollEmails) {
		params.set('pollEmails', '1');
		lastEmailPollTriggeredAt = Date.now();
	}
	if (options.forcePoll) {
		params.set('forcePoll', '1');
	}

	loading = true;
	if (options.pollEmails) {
		pollingEmails = true;
	}
	error = null;

	const run = (async () => {
		try {
			const response = await fetch(`/admin/api/notifications?${params.toString()}`, {
				headers: { Accept: 'application/json' }
			});
			const payload = (await response.json().catch(() => null)) as
				| (NotificationsFeedResponse & { error?: string })
				| null;

			if (!response.ok || !payload?.ok) {
				throw new Error(payload?.error || 'Failed to load notifications.');
			}

			items = payload.items;
			applySummary({
				unreadCount: payload.unreadCount,
				orderUnreadCounts: payload.orderUnreadCounts
			});
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to load notifications.';
		} finally {
			loading = false;
			pollingEmails = false;
			inFlightFeedPromise = null;
		}
	})();

	inFlightFeedPromise = run;
	return run;
}

function triggerBackgroundEmailCheck(options: { refreshOpenFeed?: boolean } = {}): void {
	if (typeof window === 'undefined') return;
	const now = Date.now();
	if (inFlightBackgroundCheck || inFlightFeedPromise) return;
	if (now - lastEmailPollTriggeredAt < CLIENT_EMAIL_POLL_INTERVAL_MS) return;

	lastEmailPollTriggeredAt = now;
	inFlightBackgroundCheck = (async () => {
		try {
			const response = await fetch(
				'/admin/api/notifications?filter=unread&limit=1&pollEmails=1',
				{
					headers: { Accept: 'application/json' }
				}
			);
			const payload = (await response.json().catch(() => null)) as
				| NotificationsFeedResponse
				| null;
			if (response.ok && payload?.ok) {
				applySummary({
					unreadCount: payload.unreadCount,
					orderUnreadCounts: payload.orderUnreadCounts
				});
				if (options.refreshOpenFeed && payload.emailPoll?.newEmailCount && payload.emailPoll.newEmailCount > 0) {
					void refreshFeed({ filter: activeTab, pollEmails: false });
				}
			}
		} catch {
			// Best-effort background check; never disrupt active navigation
		} finally {
			inFlightBackgroundCheck = null;
		}
	})();
}

async function fetchOrderUnread(orderId: number): Promise<UserNotificationItem[]> {
	const response = await fetch(
		`/admin/api/notifications?filter=unread&orderId=${encodeURIComponent(String(orderId))}&limit=20`,
		{
			headers: { Accept: 'application/json' }
		}
	);
	const payload = (await response.json().catch(() => null)) as
		| (NotificationsFeedResponse & { error?: string })
		| null;
	if (!response.ok || !payload?.ok) {
		throw new Error(payload?.error || 'Failed to load order notifications.');
	}
	applySummary({
		unreadCount: payload.unreadCount,
		orderUnreadCounts: payload.orderUnreadCounts
	});
	return payload.items;
}

async function postMarkRead(body: Record<string, unknown>): Promise<boolean> {
	const response = await fetch('/admin/api/notifications', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json'
		},
		body: JSON.stringify(body)
	});
	const payload = (await response.json().catch(() => null)) as
		| ({ ok: boolean; unreadCount: number; orderUnreadCounts: OrderUnreadCounts; error?: string })
		| null;
	if (!response.ok || !payload?.ok) {
		return false;
	}
	applySummary({
		unreadCount: payload.unreadCount,
		orderUnreadCounts: payload.orderUnreadCounts
	});
	return true;
}

async function markNotificationRead(notificationId: number): Promise<void> {
	const prevUnread = unreadCount;
	const prevCounts = { ...orderUnreadCounts };
	const prevItems = items;
	const nowIso = new Date().toISOString();

	const target = items.find((item) => item.id === notificationId);
	if (target && !target.readAt) {
		unreadCount = Math.max(0, unreadCount - 1);
		const currentOrderCount = orderUnreadCounts[target.orderId] ?? 0;
		const nextCounts = { ...orderUnreadCounts };
		if (currentOrderCount <= 1) {
			delete nextCounts[target.orderId];
		} else {
			nextCounts[target.orderId] = currentOrderCount - 1;
		}
		orderUnreadCounts = nextCounts;
	}

	items =
		activeTab === 'unread'
			? items.filter((item) => item.id !== notificationId)
			: items.map((item) => (item.id === notificationId ? { ...item, readAt: nowIso } : item));

	const ok = await postMarkRead({ action: 'mark_read', notificationId });
	if (!ok) {
		unreadCount = prevUnread;
		orderUnreadCounts = prevCounts;
		items = prevItems;
	}
}

async function markOrderRead(orderId: number): Promise<void> {
	const prevUnread = unreadCount;
	const prevCounts = { ...orderUnreadCounts };
	const prevItems = items;
	const nowIso = new Date().toISOString();

	const orderUnread = orderUnreadCounts[orderId] ?? 0;
	if (orderUnread > 0) {
		unreadCount = Math.max(0, unreadCount - orderUnread);
		const nextCounts = { ...orderUnreadCounts };
		delete nextCounts[orderId];
		orderUnreadCounts = nextCounts;
	}

	items =
		activeTab === 'unread'
			? items.filter((item) => item.orderId !== orderId)
			: items.map((item) => (item.orderId === orderId && !item.readAt ? { ...item, readAt: nowIso } : item));

	const ok = await postMarkRead({ action: 'mark_read', orderId });
	if (!ok) {
		unreadCount = prevUnread;
		orderUnreadCounts = prevCounts;
		items = prevItems;
	}
}

async function markAllRead(): Promise<void> {
	const prevUnread = unreadCount;
	const prevCounts = { ...orderUnreadCounts };
	const prevItems = items;
	const nowIso = new Date().toISOString();

	unreadCount = 0;
	orderUnreadCounts = {};
	items =
		activeTab === 'unread'
			? []
			: items.map((item) => (item.readAt ? item : { ...item, readAt: nowIso }));

	const ok = await postMarkRead({ action: 'mark_all_read' });
	if (!ok) {
		unreadCount = prevUnread;
		orderUnreadCounts = prevCounts;
		items = prevItems;
	}
}

export const notifications = {
	get unreadCount(): number {
		return unreadCount;
	},
	get orderUnreadCounts(): OrderUnreadCounts {
		return orderUnreadCounts;
	},
	get unreadOrderCount(): number {
		return computeUnreadOrderCount(orderUnreadCounts);
	},
	get items(): UserNotificationItem[] {
		return items;
	},
	get activeTab(): NotificationFilter {
		return activeTab;
	},
	get loading(): boolean {
		return loading;
	},
	get pollingEmails(): boolean {
		return pollingEmails;
	},
	get error(): string | null {
		return error;
	},
	getOrderUnreadCount(orderId: number): number {
		const count = orderUnreadCounts[orderId] ?? 0;
		return Number.isFinite(count) && count > 0 ? count : 0;
	},
	hydrateSummary(summary: NotificationsSummary | null | undefined): void {
		if (!summary) return;
		applySummary(summary);
	},
	setActiveTab(tab: NotificationFilter): void {
		if (activeTab === tab) return;
		activeTab = tab;
		void refreshFeed({ filter: tab });
	},
	refreshFeed,
	triggerBackgroundEmailCheck,
	fetchOrderUnread,
	markNotificationRead,
	markOrderRead,
	markAllRead
};
