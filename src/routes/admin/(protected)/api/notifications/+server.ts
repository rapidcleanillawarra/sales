import { json } from '@sveltejs/kit';
import type { NotificationFilter } from '#lib/orders/notifications.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { pollRecentOrderEmails } from '#lib/server/notification-email-poll.ts';
import { loadUserNotificationsFeed, markNotificationsRead } from '#lib/server/notifications.ts';
import type { RequestHandler } from './$types';

function parsePositiveInt(raw: string | null): number | null {
	if (!raw || !/^\d+$/.test(raw.trim())) return null;
	const parsed = Number.parseInt(raw.trim(), 10);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export const GET: RequestHandler = async ({ locals, url }) => {
	const { user } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const filterParam = url.searchParams.get('filter')?.trim().toLowerCase();
	const filter: NotificationFilter = filterParam === 'all' ? 'all' : 'unread';
	const orderId = parsePositiveInt(url.searchParams.get('orderId'));
	const limit = parsePositiveInt(url.searchParams.get('limit')) ?? 30;
	const pollEmails = url.searchParams.get('pollEmails') === '1';
	const forcePoll = url.searchParams.get('forcePoll') === '1';

	let emailPoll:
		| {
				ran: boolean;
				skippedReason?: string;
				newEmailCount: number;
				warning: string | null;
		  }
		| undefined;

	if (pollEmails) {
		emailPoll = await pollRecentOrderEmails(supabase, {
			currentUserEmail: user.email,
			force: forcePoll
		}).catch((err) => ({
			ran: false,
			newEmailCount: 0,
			warning: err instanceof Error ? err.message : 'Failed to poll order emails.'
		}));
	}

	const feed = await loadUserNotificationsFeed(supabase, user.id, {
		filter,
		orderId,
		limit
	});

	return json({
		ok: true,
		items: feed.items,
		unreadCount: feed.unreadCount,
		orderUnreadCounts: feed.orderUnreadCounts,
		...(emailPoll ? { emailPoll } : {})
	});
};

export const POST: RequestHandler = async ({ locals, request, url }) => {
	const { user } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	let body: {
		action?: unknown;
		notificationId?: unknown;
		notificationIds?: unknown;
		orderId?: unknown;
	};
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const action = typeof body?.action === 'string' ? body.action : '';

	if (action === 'mark_all_read') {
		const summary = await markNotificationsRead(supabase, user.id, { all: true });
		return json({
			ok: true,
			unreadCount: summary.unreadCount,
			orderUnreadCounts: summary.orderUnreadCounts
		});
	}

	if (action === 'mark_read') {
		const orderId =
			typeof body.orderId === 'number' &&
			Number.isSafeInteger(body.orderId) &&
			body.orderId > 0
				? body.orderId
				: undefined;

		const notificationIds: number[] = [];
		if (
			typeof body.notificationId === 'number' &&
			Number.isSafeInteger(body.notificationId) &&
			body.notificationId > 0
		) {
			notificationIds.push(body.notificationId);
		}
		if (Array.isArray(body.notificationIds)) {
			for (const entry of body.notificationIds) {
				if (typeof entry === 'number' && Number.isSafeInteger(entry) && entry > 0) {
					notificationIds.push(entry);
				}
			}
		}

		if (!orderId && notificationIds.length === 0) {
			return json(
				{ error: 'Either notificationId, notificationIds, or orderId is required.' },
				{ status: 400 }
			);
		}

		const summary = await markNotificationsRead(supabase, user.id, {
			orderId,
			notificationIds
		});

		return json({
			ok: true,
			unreadCount: summary.unreadCount,
			orderUnreadCounts: summary.orderUnreadCounts
		});
	}

	return json({ error: 'Unsupported notification action.' }, { status: 400 });
};
