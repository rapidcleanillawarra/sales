import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import {
	extractConversationRootId,
	matchesOrderNumberToken,
	normalizeInternetMessageId
} from '#lib/orders/order-emails.ts';
import { extractOrderReferenceTokens } from '#lib/orders/notifications.ts';
import {
	getEntraEmailCredentials,
	getStoredEmailSettings,
	isValidEmailAddress,
	listGraphRecentMailboxMessages,
	requireEntraEmailCredentials,
	resolveTenantEmailDomains,
	type EmailConfig,
	type GraphMailMessage
} from '#lib/server/email.ts';
import {
	fanOutNewOrderEmailNotifications,
	type NotificationOrderTarget,
	type SyncedEmailNotificationCandidate
} from '#lib/server/notifications.ts';
import { DEFAULT_MONITORED_SHARED_MAILBOXES } from '#lib/server/order-email-sync.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';

export const GLOBAL_EMAIL_POLL_COOLDOWN_MS = 120_000;
export const FORCE_EMAIL_POLL_COOLDOWN_MS = 15_000;
export const POLL_IN_FLIGHT_WINDOW_MS = 30_000;
export const WATERMARK_OVERLAP_MS = 120_000;
export const MAX_GLOBAL_POLL_MAILBOXES = 10;
export const MAX_CONCURRENT_MAILBOX_POLLS = 3;

export interface PollRecentOrderEmailsResult {
	ran: boolean;
	skippedReason?: string;
	newEmailCount: number;
	warning: string | null;
}

function isSharedMailboxPriority(mailbox: string): number {
	const lower = mailbox.trim().toLowerCase();
	if (lower === 'orders@rapidcleanillawarra.com.au') return 2;
	if (lower === 'marketing@rapidcleanillawarra.com.au') return 1;
	return 0;
}

function extractEmailDomain(email: string): string {
	const trimmed = email.trim().toLowerCase();
	const atIdx = trimmed.lastIndexOf('@');
	if (atIdx <= 0 || atIdx >= trimmed.length - 1) return '';
	return trimmed.slice(atIdx + 1);
}

function selectGlobalPollMailboxes(params: {
	senderEmail?: string | null;
	currentUserEmail?: string | null;
	staffEmails?: readonly string[];
	allowedDomains?: readonly string[];
}): string[] {
	const allowed = new Set(
		(params.allowedDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean)
	);
	const mailboxes: string[] = [];
	const seen = new Set<string>();

	const addCandidate = (raw: string | null | undefined, requireAllowedDomain: boolean) => {
		if (mailboxes.length >= MAX_GLOBAL_POLL_MAILBOXES) return;
		const trimmed = (raw ?? '').trim();
		if (!trimmed || !isValidEmailAddress(trimmed)) return;
		if (requireAllowedDomain && allowed.size > 0) {
			const domain = extractEmailDomain(trimmed);
			if (!domain || !allowed.has(domain)) return;
		}
		const key = trimmed.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		mailboxes.push(trimmed);
	};

	for (const shared of DEFAULT_MONITORED_SHARED_MAILBOXES) {
		addCandidate(shared, false);
	}
	addCandidate(params.senderEmail, true);
	addCandidate(params.currentUserEmail, true);
	for (const staffEmail of params.staffEmails ?? []) {
		addCandidate(staffEmail, true);
	}

	return mailboxes;
}

async function loadActiveStaffMailboxEmails(
	client: SupabaseClient<Database>
): Promise<string[]> {
	const { data: roleRows, error: roleError } = await client
		.from('user_roles')
		.select('user_id')
		.in('role', ['superadmin', 'sales']);

	if (roleError || !roleRows || roleRows.length === 0) return [];

	const userIds = roleRows.map((row) => row.user_id);
	const { data: profiles, error: profileError } = await client
		.from('profiles')
		.select('email')
		.in('id', userIds);

	if (profileError || !profiles) return [];
	return profiles.map((row) => (row.email ?? '').trim()).filter(Boolean);
}

/**
 * Throttled global Microsoft Graph mailbox poll that detects newly arrived emails
 * matching orders (by order number token or existing conversation thread), persists
 * them to `order_emails`, and fans out per-user notifications.
 */
export async function pollRecentOrderEmails(
	supabase: SupabaseClient<Database>,
	options: {
		currentUserEmail?: string | null;
		force?: boolean;
	} = {}
): Promise<PollRecentOrderEmailsResult> {
	const credentials = getEntraEmailCredentials();
	if (!credentials.isConfigured) {
		return {
			ran: false,
			skippedReason: 'entra_not_configured',
			newEmailCount: 0,
			warning: null
		};
	}

	const client = getSupabaseAdminClient() ?? supabase;
	const nowMs = Date.now();
	const nowIso = new Date(nowMs).toISOString();

	const { data: syncState, error: stateError } = await client
		.from('notification_email_sync_state')
		.select('*')
		.eq('id', true)
		.maybeSingle();

	if (stateError) {
		return {
			ran: false,
			skippedReason: 'state_error',
			newEmailCount: 0,
			warning: stateError.message
		};
	}

	const cooldownMs = options.force
		? FORCE_EMAIL_POLL_COOLDOWN_MS
		: GLOBAL_EMAIL_POLL_COOLDOWN_MS;

	if (syncState?.last_polled_at) {
		const lastPolledMs = Date.parse(syncState.last_polled_at);
		if (Number.isFinite(lastPolledMs) && nowMs - lastPolledMs < cooldownMs) {
			return {
				ran: false,
				skippedReason: 'cooldown',
				newEmailCount: 0,
				warning: null
			};
		}
	}

	if (syncState?.last_poll_started_at) {
		const lastStartedMs = Date.parse(syncState.last_poll_started_at);
		if (Number.isFinite(lastStartedMs) && nowMs - lastStartedMs < POLL_IN_FLIGHT_WINDOW_MS) {
			return {
				ran: false,
				skippedReason: 'in_flight',
				newEmailCount: 0,
				warning: null
			};
		}
	}

	await client
		.from('notification_email_sync_state')
		.upsert(
			{
				id: true,
				last_poll_started_at: nowIso,
				last_message_received_at: syncState?.last_message_received_at ?? nowIso
			},
			{ onConflict: 'id' }
		);

	const watermarkIso = syncState?.last_message_received_at ?? nowIso;
	const watermarkMs = Date.parse(watermarkIso);
	const baseSinceMs = Number.isFinite(watermarkMs) ? watermarkMs : nowMs;
	const sinceIso = new Date(Math.max(0, baseSinceMs - WATERMARK_OVERLAP_MS)).toISOString();

	try {
		const [storedSettings, tenantDomainsRes, staffEmails] = await Promise.all([
			getStoredEmailSettings(client).catch(() => null),
			resolveTenantEmailDomains(client).catch(() => null),
			loadActiveStaffMailboxEmails(client).catch(() => [] as string[])
		]);

		const tenantDomains = tenantDomainsRes?.domains ?? [];
		const mailboxes = selectGlobalPollMailboxes({
			senderEmail: storedSettings?.senderEmail,
			currentUserEmail: options.currentUserEmail,
			staffEmails,
			allowedDomains: tenantDomains
		});

		if (mailboxes.length === 0) {
			await client
				.from('notification_email_sync_state')
				.update({ last_polled_at: nowIso, last_error: null })
				.eq('id', true);
			return {
				ran: true,
				newEmailCount: 0,
				warning: null
			};
		}

		const graphConfig: EmailConfig = {
			...requireEntraEmailCredentials(),
			senderEmail: '',
			defaultReplyTo: '',
			defaultSaveToSentItems: true,
			isConfigured: true
		};

		const mailboxOutcomes: PromiseSettledResult<{
			mailbox: string;
			messages: GraphMailMessage[];
		}>[] = [];

		for (let i = 0; i < mailboxes.length; i += MAX_CONCURRENT_MAILBOX_POLLS) {
			const batch = mailboxes.slice(i, i + MAX_CONCURRENT_MAILBOX_POLLS);
			const batchOutcomes = await Promise.allSettled(
				batch.map(async (mailbox) => ({
					mailbox,
					messages: await listGraphRecentMailboxMessages(mailbox, sinceIso, graphConfig, {
						top: 40,
						timeoutMs: 8000
					})
				}))
			);
			mailboxOutcomes.push(...batchOutcomes);
		}

		const warnings: string[] = [];
		const dedupedByInternetId = new Map<
			string,
			{
				mailbox: string;
				message: GraphMailMessage;
				conversationRootId: string;
				mailboxWebLinks: Record<string, string>;
			}
		>();

		let succeededMailboxes = 0;
		let maxMessageSentAtMs = Number.isFinite(watermarkMs) ? watermarkMs : nowMs;

		for (let i = 0; i < mailboxOutcomes.length; i++) {
			const outcome = mailboxOutcomes[i];
			const mailbox = mailboxes[i];
			if (outcome.status === 'rejected') {
				warnings.push(
					`${mailbox}: ${outcome.reason instanceof Error ? outcome.reason.message : 'Poll failed'}`
				);
				continue;
			}

			succeededMailboxes += 1;
			const mailboxKey = outcome.value.mailbox.trim().toLowerCase();

			for (const msg of outcome.value.messages) {
				const sentMs = Date.parse(msg.sentAt);
				if (Number.isFinite(sentMs) && sentMs > maxMessageSentAtMs) {
					maxMessageSentAtMs = sentMs;
				}

				const internetKey = normalizeInternetMessageId(msg.internetMessageId, msg.id);
				const convRootId = extractConversationRootId(msg.conversationIndex, msg.conversationId);
				const existing = dedupedByInternetId.get(internetKey);

				if (!existing) {
					const mailboxWebLinks: Record<string, string> = {};
					if (msg.webLink && mailboxKey) {
						mailboxWebLinks[mailboxKey] = msg.webLink;
					}
					dedupedByInternetId.set(internetKey, {
						mailbox: outcome.value.mailbox,
						message: msg,
						conversationRootId: convRootId,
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

				if (
					nextBodyLen > currentBodyLen ||
					(nextBodyLen === currentBodyLen && nextPriority > currentPriority)
				) {
					const preferredMailbox =
						nextPriority >= currentPriority ? outcome.value.mailbox : existing.mailbox;
					dedupedByInternetId.set(internetKey, {
						mailbox: preferredMailbox,
						message: {
							...msg,
							conversationId: msg.conversationId || existing.message.conversationId,
							webLink:
								existing.mailboxWebLinks[preferredMailbox.toLowerCase()] ??
								msg.webLink ??
								existing.message.webLink
						},
						conversationRootId: convRootId || existing.conversationRootId,
						mailboxWebLinks: existing.mailboxWebLinks
					});
				}
			}
		}

		if (dedupedByInternetId.size === 0) {
			const finalWarning =
				succeededMailboxes === 0 && warnings.length > 0 ? warnings.join(' | ') : null;
			await client
				.from('notification_email_sync_state')
				.update({
					last_polled_at: nowIso,
					last_error: finalWarning
				})
				.eq('id', true);
			return {
				ran: true,
				newEmailCount: 0,
				warning: finalWarning
			};
		}

		const candidateMessages = [...dedupedByInternetId.entries()].map(([internetKey, entry]) => ({
			internetKey,
			entry,
			tokens: extractOrderReferenceTokens(
				`${entry.message.subject}\n${entry.message.bodyPreview}\n${entry.message.bodyText.slice(0, 1500)}`
			)
		}));

		const allTokens = [...new Set(candidateMessages.flatMap((m) => m.tokens))];
		const allConvRootIds = [
			...new Set(
				candidateMessages.map((m) => m.entry.conversationRootId.trim()).filter(Boolean)
			)
		];
		const allGraphConvIds = [
			...new Set(
				candidateMessages.map((m) => m.entry.message.conversationId.trim()).filter(Boolean)
			)
		];

		const [ordersByNumberRes, ordersByMaropostRes, existingConvRootRes, existingGraphConvRes] =
			await Promise.all([
				allTokens.length > 0
					? client
							.from('orders')
							.select('id, order_number, maropost_order_id, created_by, parent_order_id')
							.in('order_number', allTokens)
					: Promise.resolve({ data: [], error: null }),
				allTokens.length > 0
					? client
							.from('orders')
							.select('id, order_number, maropost_order_id, created_by, parent_order_id')
							.in('maropost_order_id', allTokens)
					: Promise.resolve({ data: [], error: null }),
				allConvRootIds.length > 0
					? client
							.from('order_emails')
							.select('order_id, conversation_root_id')
							.in('conversation_root_id', allConvRootIds)
					: Promise.resolve({ data: [], error: null }),
				allGraphConvIds.length > 0
					? client
							.from('order_emails')
							.select('order_id, graph_conversation_id')
							.in('graph_conversation_id', allGraphConvIds)
					: Promise.resolve({ data: [], error: null })
			]);

		const ordersById = new Map<
			number,
			NotificationOrderTarget & { maropost_order_id: string | null }
		>();
		for (const row of [
			...(ordersByNumberRes.data ?? []),
			...(ordersByMaropostRes.data ?? [])
		]) {
			ordersById.set(row.id, row);
		}

		const threadOrderIds = new Set<number>();
		const orderIdsByConvRoot = new Map<string, Set<number>>();
		const orderIdsByGraphConv = new Map<string, Set<number>>();

		for (const row of existingConvRootRes.data ?? []) {
			const key = row.conversation_root_id.trim();
			if (!key) continue;
			const set = orderIdsByConvRoot.get(key) ?? new Set<number>();
			set.add(row.order_id);
			orderIdsByConvRoot.set(key, set);
			if (!ordersById.has(row.order_id)) threadOrderIds.add(row.order_id);
		}

		for (const row of existingGraphConvRes.data ?? []) {
			const key = row.graph_conversation_id.trim();
			if (!key) continue;
			const set = orderIdsByGraphConv.get(key) ?? new Set<number>();
			set.add(row.order_id);
			orderIdsByGraphConv.set(key, set);
			if (!ordersById.has(row.order_id)) threadOrderIds.add(row.order_id);
		}

		if (threadOrderIds.size > 0) {
			const { data: threadOrders } = await client
				.from('orders')
				.select('id, order_number, maropost_order_id, created_by, parent_order_id')
				.in('id', [...threadOrderIds]);

			for (const row of threadOrders ?? []) {
				ordersById.set(row.id, row);
			}
		}

		const orderByRefUpper = new Map<
			string,
			Array<NotificationOrderTarget & { maropost_order_id: string | null }>
		>();
		const addOrderRef = (
			ref: string | null | undefined,
			order: NotificationOrderTarget & { maropost_order_id: string | null }
		) => {
			const key = (ref ?? '').trim().toUpperCase();
			if (!key) return;
			const list = orderByRefUpper.get(key) ?? [];
			if (!list.some((o) => o.id === order.id)) {
				list.push(order);
				orderByRefUpper.set(key, list);
			}
		};
		for (const order of ordersById.values()) {
			addOrderRef(order.order_number, order);
			addOrderRef(order.maropost_order_id, order);
		}

		const matchedEntries: Array<{
			order: NotificationOrderTarget;
			internetKey: string;
			entry: (typeof candidateMessages)[number]['entry'];
		}> = [];

		for (const item of candidateMessages) {
			const matchedOrderIds = new Set<number>();
			const bodyHaystack = `${item.entry.message.subject}\n${item.entry.message.bodyText || item.entry.message.bodyPreview}`;

			for (const token of item.tokens) {
				for (const order of orderByRefUpper.get(token) ?? []) {
					if (
						matchesOrderNumberToken(bodyHaystack, order.order_number) ||
						(order.maropost_order_id &&
							matchesOrderNumberToken(bodyHaystack, order.maropost_order_id))
					) {
						matchedOrderIds.add(order.id);
					}
				}
			}

			const convRootKey = item.entry.conversationRootId.trim();
			if (convRootKey) {
				for (const oid of orderIdsByConvRoot.get(convRootKey) ?? []) {
					matchedOrderIds.add(oid);
				}
			}

			const graphConvKey = item.entry.message.conversationId.trim();
			if (graphConvKey) {
				for (const oid of orderIdsByGraphConv.get(graphConvKey) ?? []) {
					matchedOrderIds.add(oid);
				}
			}

			for (const oid of matchedOrderIds) {
				const order = ordersById.get(oid);
				if (!order) continue;
				matchedEntries.push({
					order,
					internetKey: item.internetKey,
					entry: item.entry
				});
			}
		}

		let newEmailCount = 0;

		if (matchedEntries.length > 0) {
			const matchedOrderIds = [...new Set(matchedEntries.map((m) => m.order.id))];
			const matchedInternetKeys = [...new Set(matchedEntries.map((m) => m.internetKey))];

			const { data: existingEmailRows } = await client
				.from('order_emails')
				.select('order_id, internet_message_id')
				.in('order_id', matchedOrderIds)
				.in('internet_message_id', matchedInternetKeys);

			const existingPairSet = new Set<string>();
			for (const row of existingEmailRows ?? []) {
				existingPairSet.add(`${row.order_id}::${row.internet_message_id.trim().toLowerCase()}`);
			}

			const newMatched = matchedEntries.filter(
				(m) => !existingPairSet.has(`${m.order.id}::${m.internetKey}`)
			);

			if (newMatched.length > 0) {
				const rowsToInsert: Database['public']['Tables']['order_emails']['Insert'][] =
					newMatched.map(({ order, internetKey, entry }) => {
						const msg = entry.message;
						return {
							order_id: order.id,
							internet_message_id: internetKey,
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
							synced_at: nowIso
						};
					});

				const { data: upsertedRows, error: upsertError } = await client
					.from('order_emails')
					.upsert(rowsToInsert, { onConflict: 'order_id,internet_message_id' })
					.select(
						'id, order_id, internet_message_id, subject, from_name, from_email, body_preview, body_text, sent_at, source_mailbox, has_attachments'
					);

				if (upsertError) {
					warnings.push(`Failed to save polled emails: ${upsertError.message}`);
				} else if (upsertedRows && upsertedRows.length > 0) {
					newEmailCount = upsertedRows.length;
					const newByOrder = new Map<number, SyncedEmailNotificationCandidate[]>();
					for (const row of upsertedRows) {
						const list = newByOrder.get(row.order_id) ?? [];
						list.push(row);
						newByOrder.set(row.order_id, list);
					}

					for (const [orderId, newEmails] of newByOrder.entries()) {
						const order = ordersById.get(orderId);
						if (!order) continue;
						await fanOutNewOrderEmailNotifications(client, {
							order,
							newEmails,
							tenantDomains,
							defaultSenderEmail: storedSettings?.senderEmail ?? null,
							recencyCutoffIso: sinceIso
						});
					}
				}
			}
		}

		const nextWatermarkIso = new Date(
			Math.max(maxMessageSentAtMs, Number.isFinite(watermarkMs) ? watermarkMs : nowMs)
		).toISOString();
		const finalWarning =
			succeededMailboxes === 0 && warnings.length > 0 ? warnings.join(' | ') : null;

		await client
			.from('notification_email_sync_state')
			.update({
				last_polled_at: nowIso,
				last_message_received_at: nextWatermarkIso,
				last_error: finalWarning
			})
			.eq('id', true);

		return {
			ran: true,
			newEmailCount,
			warning: finalWarning
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Failed to poll order emails.';
		await client
			.from('notification_email_sync_state')
			.update({
				last_polled_at: nowIso,
				last_error: message
			})
			.eq('id', true);

		return {
			ran: true,
			newEmailCount: 0,
			warning: message
		};
	}
}
