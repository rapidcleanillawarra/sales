export type NotificationCategory = 'status' | 'email' | 'quote' | 'maropost' | 'edit' | 'note';
export type NotificationSeverity = 'info' | 'success' | 'warning' | 'error';
export type NotificationFilter = 'unread' | 'all';

export type OrderUnreadCounts = Record<number, number>;

export interface NotificationsSummary {
	unreadCount: number;
	orderUnreadCounts: OrderUnreadCounts;
}

export interface UserNotificationItem {
	id: number;
	orderId: number;
	orderNumber: string;
	historyLogId: number | null;
	orderEmailId: number | null;
	eventType: string;
	category: NotificationCategory;
	severity: NotificationSeverity;
	title: string;
	description: string | null;
	actorType: 'user' | 'customer' | 'system';
	actorUserId: string | null;
	actorName: string | null;
	actorEmail: string | null;
	metadata: Record<string, unknown>;
	occurredAt: string;
	readAt: string | null;
	createdAt: string;
}

export interface NotificationsFeedResponse {
	ok: boolean;
	items: UserNotificationItem[];
	unreadCount: number;
	orderUnreadCounts: OrderUnreadCounts;
	emailPoll?: {
		ran: boolean;
		skippedReason?: string;
		newEmailCount: number;
		warning: string | null;
	};
}

export interface OrderRowUnreadSummary {
	ownCount: number;
	backorderCount: number;
	totalCount: number;
}

export interface NotificationToneStyle {
	label: string;
	dotClass: string;
	badgeClass: string;
}

const DEFAULT_SHARED_SYSTEM_MAILBOXES = new Set([
	'orders@rapidcleanillawarra.com.au',
	'marketing@rapidcleanillawarra.com.au'
]);

const ORDER_REF_PATTERN = /\b(?:QO|SO|BO)-[A-Z0-9]{2,}(?:-[A-Z0-9]+)*\b/gi;
const REPLY_OR_FORWARD_PREFIX_RE = /^(?:re|fwd|fw)\s*:/i;
const APP_NOTIFICATION_SUBJECT_PREFIX_RE =
	/^(?:for review|quote ready|quote approved|adjustment requested|adjustment request received|quote cancelled by customer|quote cancellation confirmed|quote approved & confirmed)\s*:/i;

/**
 * Formats an unread count for compact badges (`99+` cap).
 * Returns an empty string for counts <= 0.
 */
export function formatNotificationCount(count: number, max = 99): string {
	if (!Number.isFinite(count) || count <= 0) return '';
	const floored = Math.floor(count);
	if (floored > max) return `${max}+`;
	return String(floored);
}

/**
 * Extracts unique candidate order reference tokens (e.g. QO-000123, SO-000012, BO-123)
 * from an email subject or preview snippet, preserving discovery order.
 */
export function extractOrderReferenceTokens(text: string | null | undefined): string[] {
	if (!text) return [];
	const matches = text.match(ORDER_REF_PATTERN);
	if (!matches || matches.length === 0) return [];

	const seen = new Set<string>();
	const tokens: string[] = [];
	for (const raw of matches) {
		const normalized = raw.trim().toUpperCase();
		if (!normalized || seen.has(normalized)) continue;
		seen.add(normalized);
		tokens.push(normalized);
	}
	return tokens;
}

function extractEmailDomain(email: string): string {
	const trimmed = email.trim().toLowerCase();
	const atIdx = trimmed.lastIndexOf('@');
	if (atIdx <= 0 || atIdx >= trimmed.length - 1) return '';
	return trimmed.slice(atIdx + 1);
}

export interface ShouldNotifySyncedEmailInput {
	fromEmail: string;
	subject: string;
	sentAt: string;
	sourceMailbox?: string | null;
	tenantDomains?: readonly string[];
	defaultSenderEmail?: string | null;
	recencyCutoffIso?: string | null;
	knownAppSentSubjects?: readonly string[];
}

/**
 * Determines whether a newly synced `order_emails` message should generate a
 * notification, avoiding duplicate alerts for outbound app-generated emails
 * while still notifying on external customer emails and staff Outlook replies.
 */
export function shouldNotifyForSyncedEmail(params: ShouldNotifySyncedEmailInput): {
	notify: boolean;
	isInternalReply: boolean;
} {
	const fromEmail = (params.fromEmail ?? '').trim().toLowerCase();
	if (!fromEmail || !fromEmail.includes('@')) {
		return { notify: false, isInternalReply: false };
	}

	if (params.recencyCutoffIso) {
		const cutoffMs = Date.parse(params.recencyCutoffIso);
		const sentMs = Date.parse(params.sentAt);
		if (Number.isFinite(cutoffMs) && Number.isFinite(sentMs) && sentMs < cutoffMs) {
			return { notify: false, isInternalReply: false };
		}
	}

	const fromDomain = extractEmailDomain(fromEmail);
	const domainSet = new Set(
		(params.tenantDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean)
	);
	const sourceDomain = params.sourceMailbox ? extractEmailDomain(params.sourceMailbox) : '';
	if (sourceDomain) domainSet.add(sourceDomain);

	const defaultSender = (params.defaultSenderEmail ?? '').trim().toLowerCase();
	if (defaultSender) {
		const senderDomain = extractEmailDomain(defaultSender);
		if (senderDomain) domainSet.add(senderDomain);
	}

	const isInternalDomain = Boolean(fromDomain && domainSet.has(fromDomain));
	if (!isInternalDomain) {
		return { notify: true, isInternalReply: false };
	}

	// Shared/system mailboxes and no-reply addresses send automated app emails that
	// already emit notifications via order_history_logs.
	if (
		DEFAULT_SHARED_SYSTEM_MAILBOXES.has(fromEmail) ||
		(defaultSender && fromEmail === defaultSender) ||
		fromEmail.startsWith('noreply@') ||
		fromEmail.startsWith('no-reply@')
	) {
		return { notify: false, isInternalReply: false };
	}

	const subject = (params.subject ?? '').trim();
	if (!subject || APP_NOTIFICATION_SUBJECT_PREFIX_RE.test(subject)) {
		return { notify: false, isInternalReply: false };
	}

	if (!REPLY_OR_FORWARD_PREFIX_RE.test(subject)) {
		// Non-reply internal messages (such as initial quote sends from a rep's mailbox)
		// are already logged via order_history_logs.
		return { notify: false, isInternalReply: false };
	}

	if (params.knownAppSentSubjects && params.knownAppSentSubjects.length > 0) {
		const normalizedSubject = subject.toLowerCase();
		for (const appSubj of params.knownAppSentSubjects) {
			if (appSubj.trim().toLowerCase() === normalizedSubject) {
				return { notify: false, isInternalReply: false };
			}
		}
	}

	return { notify: true, isInternalReply: true };
}

/**
 * Builds the destination order URL for a notification click-through.
 * Email and note notifications deep-link directly to the History & Emails drawer.
 */
export function buildNotificationOrderHref(
	item: Pick<UserNotificationItem, 'orderId' | 'category' | 'eventType'>
): string {
	const base = `/admin/orders/${item.orderId}`;
	if (item.category === 'email' || item.eventType === 'email_conversation') {
		return `${base}?history=1&historyTab=email`;
	}
	if (item.category === 'note' || item.eventType === 'note_added') {
		return `${base}?history=1`;
	}
	return base;
}

/**
 * Computes the unread notification count for an order row and its nested backorders.
 */
export function computeOrderRowUnreadSummary(
	order: { id: number; backorders?: readonly { id: number }[] },
	unreadCounts: OrderUnreadCounts
): OrderRowUnreadSummary {
	const rawOwn = unreadCounts[order.id] ?? 0;
	const ownCount = Number.isFinite(rawOwn) && rawOwn > 0 ? Math.floor(rawOwn) : 0;

	let backorderCount = 0;
	for (const bo of order.backorders ?? []) {
		const rawBo = unreadCounts[bo.id] ?? 0;
		if (Number.isFinite(rawBo) && rawBo > 0) {
			backorderCount += Math.floor(rawBo);
		}
	}

	return {
		ownCount,
		backorderCount,
		totalCount: ownCount + backorderCount
	};
}

/**
 * Returns consistent dot/badge classes and human label for a notification item.
 */
export function getNotificationTone(
	category: NotificationCategory,
	severity: NotificationSeverity
): NotificationToneStyle {
	if (severity === 'error') {
		return {
			label: category === 'maropost' ? 'Maropost' : 'Alert',
			dotClass: 'bg-red-500',
			badgeClass: 'bg-red-50 text-red-700 ring-red-600/20'
		};
	}
	if (severity === 'warning') {
		return {
			label: category === 'quote' ? 'Quote' : 'Attention',
			dotClass: 'bg-amber-500',
			badgeClass: 'bg-amber-50 text-amber-800 ring-amber-600/20'
		};
	}
	if (severity === 'success') {
		return {
			label:
				category === 'quote'
					? 'Quote'
					: category === 'maropost'
						? 'Maropost'
						: 'Update',
			dotClass: 'bg-emerald-500',
			badgeClass: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
		};
	}

	switch (category) {
		case 'email':
			return {
				label: 'Email',
				dotClass: 'bg-sky-500',
				badgeClass: 'bg-sky-50 text-sky-700 ring-sky-600/20'
			};
		case 'quote':
			return {
				label: 'Quote',
				dotClass: 'bg-indigo-500',
				badgeClass: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
			};
		case 'maropost':
			return {
				label: 'Maropost',
				dotClass: 'bg-teal-500',
				badgeClass: 'bg-teal-50 text-teal-700 ring-teal-600/20'
			};
		case 'edit':
			return {
				label: 'Edit',
				dotClass: 'bg-violet-500',
				badgeClass: 'bg-violet-50 text-violet-700 ring-violet-600/20'
			};
		case 'note':
			return {
				label: 'Note',
				dotClass: 'bg-slate-500',
				badgeClass: 'bg-slate-100 text-slate-700 ring-slate-600/20'
			};
		default:
			return {
				label: 'Status',
				dotClass: 'bg-blue-500',
				badgeClass: 'bg-blue-50 text-blue-700 ring-blue-600/20'
			};
	}
}
