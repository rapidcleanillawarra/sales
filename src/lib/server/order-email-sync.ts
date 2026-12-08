import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import {
	groupOrderEmailsIntoThreads,
	matchesOrderNumberToken,
	normalizeInternetMessageId,
	type OrderEmailMessage,
	type OrderEmailParticipant,
	type OrderEmailThread
} from '#lib/orders/order-emails.ts';
import { loadAccountManagers } from '#lib/server/customers.ts';
import {
	EmailSendError,
	getEntraEmailCredentials,
	getStoredEmailSettings,
	isValidEmailAddress,
	listGraphConversationMessages,
	requireEntraEmailCredentials,
	searchGraphMailboxMessages,
	type EmailConfig,
	type GraphMailMessage
} from '#lib/server/email.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';

export const DEFAULT_MONITORED_SHARED_MAILBOXES = [
	'orders@rapidcleanillawarra.com.au',
	'marketing@rapidcleanillawarra.com.au'
] as const;

export const AUTO_SYNC_COOLDOWN_MS = 60_000;
export const MAX_CONVERSATIONS_PER_MAILBOX = 15;

export interface OrderEmailSyncResult {
	ok: boolean;
	synced: boolean;
	skippedRecent: boolean;
	messages: OrderEmailMessage[];
	threads: OrderEmailThread[];
	monitoredMailboxes: string[];
	warnings: string[];
	lastSyncedAt: string | null;
}

function parseStoredRecipients(raw: Json): OrderEmailParticipant[] {
	if (!Array.isArray(raw)) return [];
	const parsed: OrderEmailParticipant[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
		const obj = entry as Record<string, unknown>;
		const address = typeof obj.address === 'string' ? obj.address.trim() : '';
		if (!address) continue;
		const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : null;
		parsed.push({ address, name });
	}
	return parsed;
}

function mapRowToOrderEmailMessage(
	row: Database['public']['Tables']['order_emails']['Row']
): OrderEmailMessage {
	return {
		id: row.id,
		orderId: row.order_id,
		internetMessageId: row.internet_message_id,
		graphMessageId: row.graph_message_id ?? null,
		graphConversationId: row.graph_conversation_id,
		sourceMailbox: row.source_mailbox,
		subject: row.subject,
		fromName: row.from_name ?? null,
		fromEmail: row.from_email,
		toRecipients: parseStoredRecipients(row.to_recipients),
		ccRecipients: parseStoredRecipients(row.cc_recipients),
		bodyPreview: row.body_preview,
		bodyText: row.body_text,
		hasAttachments: Boolean(row.has_attachments),
		sentAt: row.sent_at,
		syncedAt: row.synced_at
	};
}

export async function resolveMonitoredMailboxes(
	supabase: SupabaseClient<Database>
): Promise<string[]> {
	const [storedSettings, accountManagers] = await Promise.all([
		getStoredEmailSettings(supabase).catch(() => null),
		loadAccountManagers(supabase).catch(() => [])
	]);

	const candidates: string[] = [
		...DEFAULT_MONITORED_SHARED_MAILBOXES,
		...(storedSettings?.senderEmail ? [storedSettings.senderEmail] : []),
		...(storedSettings?.forReviewRecipients ?? []),
		...accountManagers.filter((manager) => manager.role === 'sales').map((manager) => manager.email)
	];

	const resolved: string[] = [];
	const seen = new Set<string>();

	for (const candidate of candidates) {
		const trimmed = candidate.trim();
		if (!trimmed || !isValidEmailAddress(trimmed)) continue;
		const lower = trimmed.toLowerCase();
		if (seen.has(lower)) continue;
		seen.add(lower);
		resolved.push(trimmed);
	}

	return resolved;
}

export async function loadOrderEmails(
	supabase: SupabaseClient<Database>,
	orderId: number
): Promise<OrderEmailMessage[]> {
	const { data, error } = await supabase
		.from('order_emails')
		.select('*')
		.eq('order_id', orderId)
		.order('sent_at', { ascending: true })
		.order('id', { ascending: true });

	if (error || !data) {
		return [];
	}

	return data.map(mapRowToOrderEmailMessage);
}

function isSharedMailboxPriority(mailbox: string): number {
	const lower = mailbox.trim().toLowerCase();
	if (lower === 'orders@rapidcleanillawarra.com.au') return 2;
	if (lower === 'marketing@rapidcleanillawarra.com.au') return 1;
	return 0;
}

function formatMailboxSyncWarning(mailbox: string, err: unknown): string {
	if (err instanceof EmailSendError) {
		if (err.status === 403 || err.graphErrorCode === 'ErrorAccessDenied') {
			return `${mailbox}: Access denied by Microsoft Graph (ensure Entra Application permission "Mail.Read" is granted and scoped to this mailbox).`;
		}
		if (err.status === 404 || err.graphErrorCode === 'ErrorMailboxNotFound') {
			return `${mailbox}: Mailbox was not found in Exchange Online.`;
		}
		return `${mailbox}: ${err.message}`;
	}
	return `${mailbox}: ${err instanceof Error ? err.message : 'Failed to sync mailbox.'}`;
}

export async function syncOrderEmailConversations(params: {
	supabase: SupabaseClient<Database>;
	orderId: number;
	orderNumber: string;
	emailsLastSyncedAt?: string | null;
	force?: boolean;
}): Promise<OrderEmailSyncResult> {
	const trimmedOrderNumber = params.orderNumber.trim();
	const credentials = getEntraEmailCredentials();
	const monitoredMailboxes = await resolveMonitoredMailboxes(params.supabase);

	if (!credentials.isConfigured) {
		const messages = await loadOrderEmails(params.supabase, params.orderId);
		return {
			ok: true,
			synced: false,
			skippedRecent: false,
			messages,
			threads: groupOrderEmailsIntoThreads(messages),
			monitoredMailboxes,
			warnings: [
				'Microsoft Entra credentials are not configured (check MS_ENTRA_TENANT_ID, MS_ENTRA_CLIENT_ID, and MS_ENTRA_CLIENT_SECRET).'
			],
			lastSyncedAt: params.emailsLastSyncedAt ?? null
		};
	}

	if (!params.force && params.emailsLastSyncedAt) {
		const lastMs = Date.parse(params.emailsLastSyncedAt);
		if (Number.isFinite(lastMs) && Date.now() - lastMs < AUTO_SYNC_COOLDOWN_MS) {
			const messages = await loadOrderEmails(params.supabase, params.orderId);
			return {
				ok: true,
				synced: false,
				skippedRecent: true,
				messages,
				threads: groupOrderEmailsIntoThreads(messages),
				monitoredMailboxes,
				warnings: [],
				lastSyncedAt: params.emailsLastSyncedAt
			};
		}
	}

	if (!trimmedOrderNumber || monitoredMailboxes.length === 0) {
		const messages = await loadOrderEmails(params.supabase, params.orderId);
		return {
			ok: true,
			synced: false,
			skippedRecent: false,
			messages,
			threads: groupOrderEmailsIntoThreads(messages),
			monitoredMailboxes,
			warnings:
				monitoredMailboxes.length === 0 ? ['No monitored mailboxes are configured.'] : [],
			lastSyncedAt: params.emailsLastSyncedAt ?? null
		};
	}

	const existingMessages = await loadOrderEmails(params.supabase, params.orderId);
	const knownConversationIds = new Set<string>();
	for (const msg of existingMessages) {
		const convId = msg.graphConversationId.trim();
		if (convId) knownConversationIds.add(convId);
	}

	const graphConfig: EmailConfig = {
		...requireEntraEmailCredentials(),
		senderEmail: '',
		defaultReplyTo: '',
		defaultSaveToSentItems: true,
		isConfigured: true
	};

	const mailboxResults = await Promise.allSettled(
		monitoredMailboxes.map(async (mailbox) => {
			const searchResults = await searchGraphMailboxMessages(
				mailbox,
				trimmedOrderNumber,
				graphConfig,
				{ top: 50 }
			);

			const matchedSearch = searchResults.filter((msg) =>
				matchesOrderNumberToken(`${msg.subject}\n${msg.bodyText}`, trimmedOrderNumber)
			);

			const conversationIds = new Set<string>(knownConversationIds);
			for (const msg of matchedSearch) {
				const convId = msg.conversationId.trim();
				if (convId) conversationIds.add(convId);
			}

			const collected: GraphMailMessage[] = [];
			const convList = [...conversationIds].slice(0, MAX_CONVERSATIONS_PER_MAILBOX);
			const convWarnings: string[] = [];

			const convResults = await Promise.allSettled(
				convList.map((convId) =>
					listGraphConversationMessages(mailbox, convId, graphConfig, { top: 100 })
				)
			);

			for (const convRes of convResults) {
				if (convRes.status === 'fulfilled') {
					collected.push(...convRes.value);
				} else {
					convWarnings.push(formatMailboxSyncWarning(mailbox, convRes.reason));
				}
			}

			for (const msg of matchedSearch) {
				if (!msg.conversationId.trim()) {
					collected.push(msg);
				}
			}

			return {
				mailbox,
				messages: collected,
				convWarnings
			};
		})
	);

	const warnings: string[] = [];
	let succeededCount = 0;
	const dedupedByInternetId = new Map<
		string,
		{
			mailbox: string;
			message: GraphMailMessage;
		}
	>();

	mailboxResults.forEach((outcome, idx) => {
		const mailbox = monitoredMailboxes[idx];
		if (outcome.status === 'rejected') {
			warnings.push(formatMailboxSyncWarning(mailbox, outcome.reason));
			return;
		}

		succeededCount += 1;
		for (const warn of outcome.value.convWarnings) {
			warnings.push(warn);
		}

		for (const msg of outcome.value.messages) {
			const key = normalizeInternetMessageId(msg.internetMessageId, msg.id);
			const existing = dedupedByInternetId.get(key);
			if (!existing) {
				dedupedByInternetId.set(key, {
					mailbox: outcome.value.mailbox,
					message: msg
				});
				continue;
			}

			const currentBodyLen = existing.message.bodyText.trim().length;
			const nextBodyLen = msg.bodyText.trim().length;
			const currentPriority = isSharedMailboxPriority(existing.mailbox);
			const nextPriority = isSharedMailboxPriority(outcome.value.mailbox);

			const shouldReplaceMessage =
				nextBodyLen > currentBodyLen ||
				(nextBodyLen === currentBodyLen && nextPriority > currentPriority);

			if (shouldReplaceMessage) {
				dedupedByInternetId.set(key, {
					mailbox: nextPriority >= currentPriority ? outcome.value.mailbox : existing.mailbox,
					message: {
						...msg,
						conversationId: msg.conversationId || existing.message.conversationId
					}
				});
			} else if (!existing.message.conversationId && msg.conversationId) {
				dedupedByInternetId.set(key, {
					mailbox: existing.mailbox,
					message: {
						...existing.message,
						conversationId: msg.conversationId
					}
				});
			}
		}
	});

	const syncedAt = new Date().toISOString();
	const writeClient = getSupabaseAdminClient() ?? params.supabase;

	if (dedupedByInternetId.size > 0) {
		const rowsToUpsert: Database['public']['Tables']['order_emails']['Insert'][] = [];

		for (const [internetMessageId, entry] of dedupedByInternetId.entries()) {
			const msg = entry.message;
			rowsToUpsert.push({
				order_id: params.orderId,
				internet_message_id: internetMessageId,
				graph_message_id: msg.id,
				graph_conversation_id: msg.conversationId,
				source_mailbox: entry.mailbox,
				subject: msg.subject,
				from_name: msg.from?.name ?? null,
				from_email: msg.from?.address ?? '',
				to_recipients: msg.toRecipients.map((r) => ({
					address: r.address,
					...(r.name ? { name: r.name } : {})
				})) as unknown as Json,
				cc_recipients: msg.ccRecipients.map((r) => ({
					address: r.address,
					...(r.name ? { name: r.name } : {})
				})) as unknown as Json,
				body_preview: msg.bodyPreview,
				body_text: msg.bodyText,
				has_attachments: msg.hasAttachments,
				sent_at: msg.sentAt,
				synced_at: syncedAt
			});
		}

		const { error: upsertError } = await writeClient
			.from('order_emails')
			.upsert(rowsToUpsert, { onConflict: 'order_id,internet_message_id' });

		if (upsertError) {
			warnings.push(`Failed to save synced emails: ${upsertError.message}`);
		}
	}

	let effectiveLastSyncedAt = params.emailsLastSyncedAt ?? null;
	if (succeededCount > 0) {
		const { error: orderSyncUpdateError } = await writeClient
			.from('orders')
			.update({ emails_last_synced_at: syncedAt })
			.eq('id', params.orderId);

		if (!orderSyncUpdateError) {
			effectiveLastSyncedAt = syncedAt;
		}
	}

	const messages = await loadOrderEmails(params.supabase, params.orderId);

	return {
		ok: true,
		synced: succeededCount > 0,
		skippedRecent: false,
		messages,
		threads: groupOrderEmailsIntoThreads(messages),
		monitoredMailboxes,
		warnings,
		lastSyncedAt: effectiveLastSyncedAt
	};
}
