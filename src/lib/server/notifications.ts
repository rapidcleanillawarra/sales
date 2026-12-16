import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import { splitQuotedEmailBody } from '#lib/orders/order-emails.ts';
import {
	shouldNotifyForSyncedEmail,
	type NotificationCategory,
	type NotificationFilter,
	type NotificationSeverity,
	type NotificationsSummary,
	type OrderUnreadCounts,
	type UserNotificationItem
} from '#lib/orders/notifications.ts';
import { getSupabaseAdminClient, isUserBanned, listAllAuthUsers } from '#lib/server/supabase-admin.ts';

type NotificationRow = Database['public']['Tables']['user_notifications']['Row'];

const CATEGORY_SET = new Set<string>(['status', 'email', 'quote', 'maropost', 'edit', 'note']);
const SEVERITY_SET = new Set<string>(['info', 'success', 'warning', 'error']);

function normalizeCategory(raw: string): NotificationCategory {
	return CATEGORY_SET.has(raw) ? (raw as NotificationCategory) : 'status';
}

function normalizeSeverity(raw: string): NotificationSeverity {
	return SEVERITY_SET.has(raw) ? (raw as NotificationSeverity) : 'info';
}

function normalizeActorType(raw: string): 'user' | 'customer' | 'system' {
	if (raw === 'user' || raw === 'customer') return raw;
	return 'system';
}

function parseMetadata(raw: Json): Record<string, unknown> {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return {};
	}
	return raw as Record<string, unknown>;
}

export function mapNotificationRow(row: NotificationRow): UserNotificationItem {
	return {
		id: row.id,
		orderId: row.order_id,
		orderNumber: row.order_number,
		historyLogId: row.history_log_id ?? null,
		orderEmailId: row.order_email_id ?? null,
		eventType: row.event_type,
		category: normalizeCategory(row.category),
		severity: normalizeSeverity(row.severity),
		title: row.title,
		description: row.description ?? null,
		actorType: normalizeActorType(row.actor_type),
		actorUserId: row.actor_user_id ?? null,
		actorName: row.actor_name ?? null,
		actorEmail: row.actor_email ?? null,
		metadata: parseMetadata(row.metadata),
		occurredAt: row.occurred_at,
		readAt: row.read_at ?? null,
		createdAt: row.created_at
	};
}

function emptySummary(): NotificationsSummary {
	return {
		unreadCount: 0,
		orderUnreadCounts: {}
	};
}

export async function loadUserNotificationsSummary(
	supabase: SupabaseClient<Database>,
	userId: string
): Promise<NotificationsSummary> {
	const { data, error } = await supabase
		.from('user_notifications')
		.select('order_id')
		.eq('recipient_user_id', userId)
		.is('read_at', null);

	if (error || !data) {
		if (error) {
			console.error('[notifications] Failed to load summary:', error.message);
		}
		return emptySummary();
	}

	const orderUnreadCounts: OrderUnreadCounts = {};
	for (const row of data) {
		orderUnreadCounts[row.order_id] = (orderUnreadCounts[row.order_id] ?? 0) + 1;
	}

	return {
		unreadCount: data.length,
		orderUnreadCounts
	};
}

export async function loadUnreadOrderIdsForUser(
	supabase: SupabaseClient<Database>,
	userId: string
): Promise<number[]> {
	const { data, error } = await supabase
		.from('user_notifications')
		.select('order_id')
		.eq('recipient_user_id', userId)
		.is('read_at', null);

	if (error || !data) {
		if (error) {
			console.error('[notifications] Failed to load unread order IDs:', error.message);
		}
		return [];
	}

	const ids = new Set<number>();
	for (const row of data) {
		if (Number.isInteger(row.order_id) && row.order_id > 0) {
			ids.add(row.order_id);
		}
	}
	return [...ids];
}

export async function loadUserNotificationsFeed(
	supabase: SupabaseClient<Database>,
	userId: string,
	options: {
		filter?: NotificationFilter;
		orderId?: number | null;
		limit?: number;
	} = {}
): Promise<{
	items: UserNotificationItem[];
	unreadCount: number;
	orderUnreadCounts: OrderUnreadCounts;
}> {
	const filter: NotificationFilter = options.filter === 'all' ? 'all' : 'unread';
	const limit = Math.min(Math.max(Math.trunc(options.limit ?? 30), 1), 50);

	let query = supabase
		.from('user_notifications')
		.select('*')
		.eq('recipient_user_id', userId)
		.order('occurred_at', { ascending: false })
		.order('id', { ascending: false })
		.limit(limit);

	if (filter === 'unread') {
		query = query.is('read_at', null);
	}
	if (options.orderId && Number.isSafeInteger(options.orderId) && options.orderId > 0) {
		query = query.eq('order_id', options.orderId);
	}

	const [feedRes, summary] = await Promise.all([
		query,
		loadUserNotificationsSummary(supabase, userId)
	]);

	if (feedRes.error || !feedRes.data) {
		if (feedRes.error) {
			console.error('[notifications] Failed to load feed:', feedRes.error.message);
		}
		return {
			items: [],
			unreadCount: summary.unreadCount,
			orderUnreadCounts: summary.orderUnreadCounts
		};
	}

	return {
		items: feedRes.data.map(mapNotificationRow),
		unreadCount: summary.unreadCount,
		orderUnreadCounts: summary.orderUnreadCounts
	};
}

export async function markNotificationsRead(
	supabase: SupabaseClient<Database>,
	userId: string,
	target: {
		notificationIds?: number[];
		orderId?: number;
		all?: boolean;
	}
): Promise<NotificationsSummary> {
	const readAt = new Date().toISOString();
	let query = supabase
		.from('user_notifications')
		.update({ read_at: readAt })
		.eq('recipient_user_id', userId)
		.is('read_at', null);

	if (target.all) {
		// No extra filter beyond recipient_user_id and read_at IS NULL
	} else if (
		typeof target.orderId === 'number' &&
		Number.isSafeInteger(target.orderId) &&
		target.orderId > 0
	) {
		query = query.eq('order_id', target.orderId);
	} else if (Array.isArray(target.notificationIds) && target.notificationIds.length > 0) {
		const validIds = target.notificationIds.filter(
			(id) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
		);
		if (validIds.length === 0) {
			return loadUserNotificationsSummary(supabase, userId);
		}
		query = query.in('id', validIds);
	} else {
		return loadUserNotificationsSummary(supabase, userId);
	}

	const { error } = await query;
	if (error) {
		console.error('[notifications] Failed to mark notifications read:', error.message);
	}

	return loadUserNotificationsSummary(supabase, userId);
}

export interface SyncedEmailNotificationCandidate {
	id: number;
	internet_message_id: string;
	subject: string;
	from_name: string | null;
	from_email: string;
	body_preview: string;
	body_text: string;
	sent_at: string;
	source_mailbox: string;
	has_attachments: boolean;
}

export interface NotificationOrderTarget {
	id: number;
	order_number: string;
	created_by: string | null;
	parent_order_id: number | null;
}

function buildEmailNotificationTitle(subject: string, isInternalReply: boolean): string {
	const cleanSubject = subject.trim();
	const prefix = isInternalReply ? 'Email reply' : 'Email received';
	const full = cleanSubject ? `${prefix}: ${cleanSubject}` : prefix;
	return full.length <= 200 ? full : `${full.slice(0, 199)}…`;
}

function buildEmailNotificationDescription(bodyText: string, bodyPreview: string): string | null {
	const raw = (bodyText || bodyPreview || '').trim();
	if (!raw) return null;
	const split = splitQuotedEmailBody(raw);
	const primary = (split.latestText || bodyPreview || '').replace(/\s+/g, ' ').trim();
	if (!primary) return null;
	return primary.length <= 240 ? primary : `${primary.slice(0, 239)}…`;
}

async function resolveActiveRecipientsAndStaffMap(
	adminClient: SupabaseClient<Database>,
	order: NotificationOrderTarget
): Promise<{
	recipientUserIds: string[];
	staffUserIdByEmail: Map<string, string>;
}> {
	const [rolesRes, parentOrderRes, authUsersRes, profilesRes] = await Promise.all([
		adminClient
			.from('user_roles')
			.select('user_id, role')
			.in('role', ['superadmin', 'sales']),
		order.parent_order_id
			? adminClient
					.from('orders')
					.select('created_by')
					.eq('id', order.parent_order_id)
					.maybeSingle()
			: Promise.resolve({ data: null, error: null }),
		listAllAuthUsers(adminClient),
		adminClient.from('profiles').select('id, email')
	]);

	const bannedIds = new Set<string>();
	if (!authUsersRes.error) {
		for (const u of authUsersRes.users) {
			if (isUserBanned(u.banned_until)) {
				bannedIds.add(u.id);
			}
		}
	}

	const parentCreatedBy = parentOrderRes.data?.created_by ?? null;
	const recipientSet = new Set<string>();

	for (const roleRow of rolesRes.data ?? []) {
		if (bannedIds.has(roleRow.user_id)) continue;
		if (roleRow.role === 'superadmin') {
			recipientSet.add(roleRow.user_id);
			continue;
		}
		if (
			roleRow.role === 'sales' &&
			(roleRow.user_id === order.created_by ||
				(parentCreatedBy !== null && roleRow.user_id === parentCreatedBy))
		) {
			recipientSet.add(roleRow.user_id);
		}
	}

	const staffUserIdByEmail = new Map<string, string>();
	for (const profile of profilesRes.data ?? []) {
		const emailKey = (profile.email ?? '').trim().toLowerCase();
		if (emailKey) {
			staffUserIdByEmail.set(emailKey, profile.id);
		}
	}

	return {
		recipientUserIds: [...recipientSet],
		staffUserIdByEmail
	};
}

/**
 * Fans out per-user notifications for newly persisted `order_emails` rows.
 * Best-effort: never throws so email sync flows are never disrupted.
 */
export async function fanOutNewOrderEmailNotifications(
	supabase: SupabaseClient<Database>,
	params: {
		order: NotificationOrderTarget;
		newEmails: readonly SyncedEmailNotificationCandidate[];
		tenantDomains?: readonly string[];
		defaultSenderEmail?: string | null;
		recencyCutoffIso?: string | null;
	}
): Promise<number> {
	if (params.newEmails.length === 0) return 0;

	const adminClient = getSupabaseAdminClient();
	if (!adminClient) {
		return 0;
	}

	try {
		const { data: appEmailLogs } = await adminClient
			.from('order_history_logs')
			.select('metadata')
			.eq('order_id', params.order.id)
			.in('event_type', [
				'quote_sent',
				'email_for_review_sent',
				'email_quote_ready_sent',
				'email_quote_response_sent'
			])
			.order('id', { ascending: false })
			.limit(40);

		const knownAppSentSubjects: string[] = [];
		for (const row of appEmailLogs ?? []) {
			if (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)) {
				const subj = (row.metadata as Record<string, unknown>).subject;
				if (typeof subj === 'string' && subj.trim()) {
					knownAppSentSubjects.push(subj.trim());
				}
			}
		}

		const qualifying: Array<{
			email: SyncedEmailNotificationCandidate;
			isInternalReply: boolean;
		}> = [];

		for (const email of params.newEmails) {
			const decision = shouldNotifyForSyncedEmail({
				fromEmail: email.from_email,
				subject: email.subject,
				sentAt: email.sent_at,
				sourceMailbox: email.source_mailbox,
				tenantDomains: params.tenantDomains,
				defaultSenderEmail: params.defaultSenderEmail,
				recencyCutoffIso: params.recencyCutoffIso,
				knownAppSentSubjects
			});
			if (decision.notify) {
				qualifying.push({ email, isInternalReply: decision.isInternalReply });
			}
		}

		if (qualifying.length === 0) return 0;

		const { recipientUserIds, staffUserIdByEmail } = await resolveActiveRecipientsAndStaffMap(
			adminClient,
			params.order
		);

		if (recipientUserIds.length === 0) return 0;

		const rowsToInsert: Database['public']['Tables']['user_notifications']['Insert'][] = [];

		for (const { email, isInternalReply } of qualifying) {
			const fromKey = email.from_email.trim().toLowerCase();
			const actorUserId = isInternalReply ? (staffUserIdByEmail.get(fromKey) ?? null) : null;
			const title = buildEmailNotificationTitle(email.subject, isInternalReply);
			const description = buildEmailNotificationDescription(
				email.body_text,
				email.body_preview
			);

			for (const recipientUserId of recipientUserIds) {
				if (actorUserId && recipientUserId === actorUserId) {
					continue;
				}
				rowsToInsert.push({
					recipient_user_id: recipientUserId,
					order_id: params.order.id,
					order_number: params.order.order_number,
					order_email_id: email.id,
					event_type: 'email_conversation',
					category: 'email',
					severity: 'info',
					title,
					description,
					actor_type: isInternalReply ? 'user' : 'customer',
					actor_user_id: actorUserId,
					actor_name: email.from_name?.trim() || null,
					actor_email: email.from_email.trim() || null,
					metadata: {
						emailMessageId: email.id,
						emailDirection: isInternalReply ? 'outbound' : 'inbound',
						subject: email.subject.trim() || null,
						sourceMailbox: email.source_mailbox.trim() || null,
						hasAttachments: Boolean(email.has_attachments)
					} as unknown as NonNullable<Json>,
					occurred_at: email.sent_at
				});
			}
		}

		if (rowsToInsert.length === 0) return 0;

		const { data: insertedRows, error } = await adminClient
			.from('user_notifications')
			.upsert(rowsToInsert, {
				onConflict: 'recipient_user_id,order_email_id',
				ignoreDuplicates: true
			})
			.select('id');

		if (error) {
			console.error('[notifications] Failed to fan out email notifications:', error.message);
			return 0;
		}

		return insertedRows?.length ?? 0;
	} catch (err) {
		console.error('[notifications] Unexpected error fanning out email notifications:', err);
		return 0;
	}
}
