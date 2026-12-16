import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import {
	extractConversationRootId,
	groupOrderEmailsIntoThreads,
	matchesOrderNumberToken,
	normalizeInternetMessageId,
	selectOrderMonitoredMailboxes,
	type OrderEmailMessage,
	type OrderEmailParticipant,
	type OrderEmailThread
} from '#lib/orders/order-emails.ts';
import {
	EmailSendError,
	filterGraphMailboxMessagesBySubject,
	getEntraEmailCredentials,
	getStoredEmailSettings,
	isValidEmailAddress,
	listGraphConversationMessages,
	requireEntraEmailCredentials,
	resolveTenantEmailDomains,
	searchGraphMailboxMessages,
	type EmailConfig,
	type GraphMailMessage
} from '#lib/server/email.ts';
import { fanOutNewOrderEmailNotifications } from '#lib/server/notifications.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';

export const DEFAULT_MONITORED_SHARED_MAILBOXES = [
	'orders@rapidcleanillawarra.com.au',
	'marketing@rapidcleanillawarra.com.au'
] as const;

export const AUTO_SYNC_COOLDOWN_MS = 60_000;
export const MAX_CONVERSATIONS_PER_MAILBOX = 15;
export const MAX_CONCURRENT_CONVERSATION_FETCHES = 2;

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

function parseStoredMailboxWebLinks(raw: Json): Record<string, string> {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	const result: Record<string, string> = {};
	for (const [key, value] of Object.entries(raw)) {
		const mailbox = key.trim().toLowerCase();
		if (
			mailbox &&
			typeof value === 'string' &&
			value.trim() &&
			/^https?:\/\//i.test(value.trim())
		) {
			result[mailbox] = value.trim();
		}
	}
	return result;
}

function mapRowToOrderEmailMessage(
	row: Database['public']['Tables']['order_emails']['Row']
): OrderEmailMessage {
	const conversationRootId =
		row.conversation_root_id?.trim() ||
		extractConversationRootId(null, row.graph_conversation_id);
	return {
		id: row.id,
		orderId: row.order_id,
		internetMessageId: row.internet_message_id,
		graphMessageId: row.graph_message_id ?? null,
		graphConversationId: row.graph_conversation_id,
		conversationRootId,
		sourceMailbox: row.source_mailbox,
		subject: row.subject,
		fromName: row.from_name ?? null,
		fromEmail: row.from_email,
		toRecipients: parseStoredRecipients(row.to_recipients),
		ccRecipients: parseStoredRecipients(row.cc_recipients),
		bodyPreview: row.body_preview,
		bodyText: row.body_text,
		hasAttachments: Boolean(row.has_attachments),
		webLink: row.web_link ?? null,
		mailboxWebLinks: parseStoredMailboxWebLinks(row.mailbox_web_links),
		sentAt: row.sent_at,
		syncedAt: row.synced_at
	};
}

export interface MonitoredMailboxScope {
	creatorEmail?: string | null;
	emailEventMailboxes?: readonly string[];
}

/**
 * Collects all unique mailboxes associated with email events on an order
 * (quote sends, quote approvals, For Review / Quote Ready / response notifications).
 */
export async function collectOrderEmailEventMailboxes(
	supabase: SupabaseClient<Database>,
	orderId: number
): Promise<string[]> {
	const client = getSupabaseAdminClient() ?? supabase;

	const [quoteLogsRes, quoteApprovalsRes, historyLogsRes] = await Promise.all([
		client
			.from('order_quote_logs')
			.select('sent_by_email, from_email')
			.eq('order_id', orderId),
		client
			.from('order_quote_approvals')
			.select('sent_by_email, sent_from_email')
			.eq('order_id', orderId),
		client
			.from('order_history_logs')
			.select('actor_email, metadata')
			.eq('order_id', orderId)
			.in('event_type', [
				'email_for_review_sent',
				'email_quote_ready_sent',
				'quote_sent',
				'email_quote_response_sent'
			])
	]);

	const mailboxes: string[] = [];
	const seen = new Set<string>();
	const addEmail = (raw: unknown) => {
		if (typeof raw !== 'string') return;
		const trimmed = raw.trim();
		if (!trimmed || !isValidEmailAddress(trimmed)) return;
		const key = trimmed.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		mailboxes.push(trimmed);
	};

	for (const row of quoteLogsRes.data ?? []) {
		addEmail(row.sent_by_email);
		addEmail(row.from_email);
	}
	for (const row of quoteApprovalsRes.data ?? []) {
		addEmail(row.sent_by_email);
		addEmail(row.sent_from_email);
	}
	for (const row of historyLogsRes.data ?? []) {
		addEmail(row.actor_email);
		if (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)) {
			const meta = row.metadata as Record<string, unknown>;
			addEmail(meta.fromEmail);
		}
	}

	return mailboxes;
}

export async function resolveMonitoredMailboxes(
	supabase: SupabaseClient<Database>,
	scope: MonitoredMailboxScope = {}
): Promise<string[]> {
	const [storedSettings, tenantDomainsRes] = await Promise.all([
		getStoredEmailSettings(supabase).catch(() => null),
		resolveTenantEmailDomains(supabase).catch(() => null)
	]);

	const allowedDomains = tenantDomainsRes?.domains ?? [];
	const fallbackMailbox =
		storedSettings?.senderEmail?.trim() || DEFAULT_MONITORED_SHARED_MAILBOXES[0];

	return selectOrderMonitoredMailboxes({
		creatorEmail: scope.creatorEmail,
		emailEventMailboxes: scope.emailEventMailboxes,
		fallbackMailbox,
		allowedDomains
	});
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
			return `${mailbox}: Access denied by Microsoft Graph (ensure Entra Application permission "Mail.Read" is granted and any Exchange Application Access Policy includes this user or shared mailbox).`;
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
	creatorEmail?: string | null;
	emailEventMailboxes?: readonly string[];
}): Promise<OrderEmailSyncResult> {
	const trimmedOrderNumber = params.orderNumber.trim();
	const credentials = getEntraEmailCredentials();
	const emailEventMailboxes =
		params.emailEventMailboxes ??
		(await collectOrderEmailEventMailboxes(params.supabase, params.orderId).catch(() => []));
	const monitoredMailboxes = await resolveMonitoredMailboxes(params.supabase, {
		creatorEmail: params.creatorEmail,
		emailEventMailboxes
	});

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
	const existingInternetIds = new Set<string>();
	const knownConversationIdsByMailbox = new Map<string, Set<string>>();
	const existingWebLinksByInternetId = new Map<string, Record<string, string>>();
	for (const msg of existingMessages) {
		const convId = msg.graphConversationId.trim();
		const mailboxKey = msg.sourceMailbox.trim().toLowerCase();
		if (convId && mailboxKey) {
			const bucket = knownConversationIdsByMailbox.get(mailboxKey) ?? new Set<string>();
			bucket.add(convId);
			knownConversationIdsByMailbox.set(mailboxKey, bucket);
		}
		const internetKey = normalizeInternetMessageId(msg.internetMessageId, msg.graphMessageId ?? String(msg.id));
		existingInternetIds.add(internetKey);
		if (Object.keys(msg.mailboxWebLinks).length > 0 || msg.webLink) {
			const mergedLinks: Record<string, string> = { ...msg.mailboxWebLinks };
			if (msg.webLink && mailboxKey && !mergedLinks[mailboxKey]) {
				mergedLinks[mailboxKey] = msg.webLink;
			}
			existingWebLinksByInternetId.set(internetKey, mergedLinks);
		}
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
			const [searchRes, subjectFilterRes] = await Promise.allSettled([
				searchGraphMailboxMessages(mailbox, trimmedOrderNumber, graphConfig, { top: 50 }),
				filterGraphMailboxMessagesBySubject(mailbox, trimmedOrderNumber, graphConfig, {
					top: 50
				})
			]);

			if (searchRes.status === 'rejected' && subjectFilterRes.status === 'rejected') {
				throw searchRes.reason;
			}

			const discoveryById = new Map<string, GraphMailMessage>();
			if (subjectFilterRes.status === 'fulfilled') {
				for (const msg of subjectFilterRes.value) {
					discoveryById.set(msg.id, msg);
				}
			}
			if (searchRes.status === 'fulfilled') {
				for (const msg of searchRes.value) {
					if (!discoveryById.has(msg.id)) {
						discoveryById.set(msg.id, msg);
					}
				}
			}

			const matchedSearch = [...discoveryById.values()].filter((msg) =>
				matchesOrderNumberToken(`${msg.subject}\n${msg.bodyText}`, trimmedOrderNumber)
			);

			const mailboxKnown = knownConversationIdsByMailbox.get(mailbox.toLowerCase());
			const conversationIds = new Set<string>(mailboxKnown ?? []);
			for (const msg of matchedSearch) {
				const convId = msg.conversationId.trim();
				if (convId) conversationIds.add(convId);
			}

			const collected: GraphMailMessage[] = [];
			const convList = [...conversationIds].slice(0, MAX_CONVERSATIONS_PER_MAILBOX);
			const convWarnings: string[] = [];

			// Throttle per-mailbox calls so Exchange Online's MailboxConcurrency (4) limit is never exceeded.
			for (let i = 0; i < convList.length; i += MAX_CONCURRENT_CONVERSATION_FETCHES) {
				const batch = convList.slice(i, i + MAX_CONCURRENT_CONVERSATION_FETCHES);
				const convResults = await Promise.allSettled(
					batch.map((convId) =>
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
			conversationRootId: string;
			mailboxWebLinks: Record<string, string>;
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

		const mailboxKey = outcome.value.mailbox.trim().toLowerCase();

		for (const msg of outcome.value.messages) {
			const key = normalizeInternetMessageId(msg.internetMessageId, msg.id);
			const msgRootId = extractConversationRootId(msg.conversationIndex, msg.conversationId);
			const existing = dedupedByInternetId.get(key);

			if (!existing) {
				const mailboxWebLinks: Record<string, string> = {
					...(existingWebLinksByInternetId.get(key) ?? {})
				};
				if (msg.webLink && mailboxKey) {
					mailboxWebLinks[mailboxKey] = msg.webLink;
				}
				dedupedByInternetId.set(key, {
					mailbox: outcome.value.mailbox,
					message: msg,
					conversationRootId: msgRootId,
					mailboxWebLinks
				});
				continue;
			}

			if (msg.webLink && mailboxKey) {
				existing.mailboxWebLinks[mailboxKey] = msg.webLink;
			}

			const currentBodyLen = existing.message.bodyText.trim().length;
			const nextBodyLen = msg.bodyText.trim().length;
			const currentPriority = isSharedMailboxPriority(existing.mailbox);
			const nextPriority = isSharedMailboxPriority(outcome.value.mailbox);

			const shouldReplaceMessage =
				nextBodyLen > currentBodyLen ||
				(nextBodyLen === currentBodyLen && nextPriority > currentPriority);

			if (shouldReplaceMessage) {
				const preferredMailbox =
					nextPriority >= currentPriority ? outcome.value.mailbox : existing.mailbox;
				const preferredWebLink =
					existing.mailboxWebLinks[preferredMailbox.toLowerCase()] ??
					msg.webLink ??
					existing.message.webLink;
				dedupedByInternetId.set(key, {
					mailbox: preferredMailbox,
					message: {
						...msg,
						conversationId: msg.conversationId || existing.message.conversationId,
						webLink: preferredWebLink
					},
					conversationRootId: msgRootId || existing.conversationRootId,
					mailboxWebLinks: existing.mailboxWebLinks
				});
			} else {
				if (!existing.message.conversationId && msg.conversationId) {
					existing.message.conversationId = msg.conversationId;
				}
				if (!existing.conversationRootId && msgRootId) {
					existing.conversationRootId = msgRootId;
				}
				if (!existing.message.webLink && msg.webLink) {
					existing.message.webLink = msg.webLink;
				}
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
				conversation_root_id: entry.conversationRootId,
				source_mailbox: entry.mailbox,
				subject: msg.subject,
				from_name: msg.from?.name ?? null,
				from_email: msg.from?.address ?? '',
				to_recipients: msg.toRecipients.map((r) => ({
					address: r.address,
					...(r.name ? { name: r.name } : {})
				})) as unknown as NonNullable<Json>,
				cc_recipients: msg.ccRecipients.map((r) => ({
					address: r.address,
					...(r.name ? { name: r.name } : {})
				})) as unknown as NonNullable<Json>,
				body_preview: msg.bodyPreview,
				body_text: msg.bodyText,
				has_attachments: msg.hasAttachments,
				web_link: msg.webLink,
				mailbox_web_links: entry.mailboxWebLinks as unknown as NonNullable<Json>,
				sent_at: msg.sentAt,
				synced_at: syncedAt
			});
		}

		const { data: upsertedEmailRows, error: upsertError } = await writeClient
			.from('order_emails')
			.upsert(rowsToUpsert, { onConflict: 'order_id,internet_message_id' })
			.select(
				'id, internet_message_id, subject, from_name, from_email, body_preview, body_text, sent_at, source_mailbox, has_attachments'
			);

		if (upsertError) {
			warnings.push(`Failed to save synced emails: ${upsertError.message}`);
		} else if (upsertedEmailRows && upsertedEmailRows.length > 0) {
			const newlyInserted = upsertedEmailRows.filter(
				(row) => !existingInternetIds.has(row.internet_message_id.trim().toLowerCase())
			);
			if (newlyInserted.length > 0) {
				try {
					const lastSyncedMs = params.emailsLastSyncedAt
						? Date.parse(params.emailsLastSyncedAt)
						: NaN;
					const recencyCutoffIso = Number.isFinite(lastSyncedMs)
						? new Date(lastSyncedMs - 10 * 60_000).toISOString()
						: new Date(Date.now() - 24 * 60 * 60_000).toISOString();

					const [orderMetaRes, storedSettings, tenantDomainsRes] = await Promise.all([
						writeClient
							.from('orders')
							.select('id, order_number, created_by, parent_order_id')
							.eq('id', params.orderId)
							.maybeSingle(),
						getStoredEmailSettings(writeClient).catch(() => null),
						resolveTenantEmailDomains(writeClient).catch(() => null)
					]);

					if (orderMetaRes.data) {
						await fanOutNewOrderEmailNotifications(writeClient, {
							order: orderMetaRes.data,
							newEmails: newlyInserted,
							tenantDomains: tenantDomainsRes?.domains ?? [],
							defaultSenderEmail: storedSettings?.senderEmail ?? null,
							recencyCutoffIso
						});
					}
				} catch (notifyErr) {
					console.error('[order-email-sync] Failed to fan out email notifications:', notifyErr);
				}
			}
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
