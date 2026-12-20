import { json } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SALES_AGENT_API_KEY } from '$app/env/private';
import type { AppRole } from '#lib/auth/rbac.ts';
import type { Database, Json } from '#lib/database.types.ts';
import {
	extractApiKeyFromHeaders,
	parseAgentRequestorInput,
	verifyApiKeyConstantTime
} from '#lib/orders/agent-api.ts';
import {
	resolveQuoteBrochureDeliveryPlan,
	type QuoteBrochureSelection,
	type QuoteBrochureSnapshot
} from '#lib/orders/brochures.ts';
import type { CustomerSearchOption, ProductSearchOption } from '#lib/orders/constants.ts';
import {
	buildCustomerQuoteEmail,
	canSendQuoteToCustomer,
	toCustomerQuoteEmailContext,
	type CustomerQuoteBrochureLink
} from '#lib/orders/customer-quote-email.ts';
import { parseRecipientEmails } from '#lib/orders/for-review-email.ts';
import {
	QUOTE_ATTACHMENT_MAX_TOTAL_BYTES,
	QUOTE_EMAIL_MAX_COMBINED_ATTACHMENT_BYTES
} from '#lib/orders/quote-attachments.ts';
import {
	computeQuoteApprovalExpiryIso,
	computeQuoteSnapshotHash,
	generateQuoteApprovalToken,
	normalizeQuoteApprovalExpiryDays
} from '#lib/orders/quote-approval.ts';
import { findUnresolvedRequestedSkus } from '#lib/orders/quote-ready-email.ts';
import { getBrochuresByIds } from '#lib/server/brochures.ts';
import { loadAuthoritativeCustomerQuotePreview } from '#lib/server/customer-quote.ts';
import {
	EmailSendError,
	isEntraEmailConfigured,
	sendEmail,
	type EmailAttachment
} from '#lib/server/email.ts';
import {
	buildInlineCompanyLogoImage,
	buildInlineQuoteEmailImages
} from '#lib/server/email-inline-images.ts';
import { recordOrderHistoryEvent, type HistoryActor } from '#lib/server/order-history.ts';
import { loadCustomerWithAddresses } from '#lib/server/orders.ts';
import { lookupActiveProductsBySkus } from '#lib/server/products.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';

export type OrderRow = Database['public']['Tables']['orders']['Row'];
export type OrderLineRow = Database['public']['Tables']['order_lines']['Row'];

export interface AgentRequestor {
	emailAddress: string;
	profileName: string;
	matchedUserId: string | null;
	matchedRole: AppRole | null;
	historyActor: HistoryActor;
}

export type AgentAuthResult =
	| { ok: true; supabase: SupabaseClient<Database> }
	| { ok: false; response: Response };

export function requireAgentApiAuth(request: Request): AgentAuthResult {
	const expectedKey = (SALES_AGENT_API_KEY ?? '').trim();
	if (!expectedKey) {
		return {
			ok: false,
			response: json(
				{ ok: false, error: 'Agent API is not configured (SALES_AGENT_API_KEY missing).' },
				{ status: 503 }
			)
		};
	}

	const providedKey = extractApiKeyFromHeaders(request.headers);
	if (!verifyApiKeyConstantTime(providedKey, expectedKey)) {
		return {
			ok: false,
			response: json({ ok: false, error: 'Invalid or missing API key.' }, { status: 401 })
		};
	}

	const supabase = getSupabaseAdminClient();
	if (!supabase) {
		return {
			ok: false,
			response: json(
				{ ok: false, error: 'Supabase admin client is not configured on the server.' },
				{ status: 503 }
			)
		};
	}

	return { ok: true, supabase };
}

export async function readAgentJsonBody(
	request: Request,
	options?: { allowEmpty?: boolean }
): Promise<
	| { ok: true; body: Record<string, unknown> }
	| { ok: false; response: Response }
> {
	const rawText = await request.text();
	if (!rawText.trim()) {
		if (options?.allowEmpty) {
			return { ok: true, body: {} };
		}
		return {
			ok: false,
			response: json({ ok: false, error: 'Request body must be valid JSON.' }, { status: 400 })
		};
	}

	try {
		const parsed: unknown = JSON.parse(rawText);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return {
				ok: false,
				response: json({ ok: false, error: 'JSON request body must be an object.' }, { status: 400 })
			};
		}
		return { ok: true, body: parsed as Record<string, unknown> };
	} catch {
		return {
			ok: false,
			response: json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 })
		};
	}
}

export async function resolveAgentRequestor(
	supabase: SupabaseClient<Database>,
	request: Request,
	body: Record<string, unknown> | null | undefined
): Promise<
	| { ok: true; requestor: AgentRequestor }
	| { ok: false; response: Response }
> {
	const parsed = parseAgentRequestorInput(body, request.headers);
	if (!parsed.ok) {
		return {
			ok: false,
			response: json(
				{ ok: false, error: parsed.error, fieldErrors: parsed.fieldErrors },
				{ status: 400 }
			)
		};
	}

	const { data: profile } = await supabase
		.from('profiles')
		.select('id, email, full_name')
		.ilike('email', parsed.emailAddress)
		.limit(1)
		.maybeSingle();

	let matchedUserId: string | null = null;
	let matchedRole: AppRole | null = null;

	if (profile?.id) {
		matchedUserId = profile.id;
		const { data: roleRow } = await supabase
			.from('user_roles')
			.select('role')
			.eq('user_id', profile.id)
			.maybeSingle();
		matchedRole = roleRow?.role ?? null;
	}

	return {
		ok: true,
		requestor: {
			emailAddress: parsed.emailAddress,
			profileName: parsed.profileName,
			matchedUserId,
			matchedRole,
			historyActor: {
				type: 'user',
				userId: matchedUserId,
				name: parsed.profileName,
				email: parsed.emailAddress,
				role: matchedRole ?? 'agent'
			}
		}
	};
}

export async function loadOrderAndLinesByIdOrNumber(
	supabase: SupabaseClient<Database>,
	rawId: string
): Promise<
	| { ok: true; order: OrderRow; lines: OrderLineRow[] }
	| { ok: false; status: number; error: string }
> {
	const trimmed = rawId.trim();
	if (!trimmed) {
		return { ok: false, status: 400, error: 'Order identifier is required.' };
	}

	let orderQuery = supabase.from('orders').select('*');
	if (/^\d+$/.test(trimmed)) {
		const numericId = Number.parseInt(trimmed, 10);
		if (!Number.isSafeInteger(numericId) || numericId <= 0) {
			return { ok: false, status: 400, error: 'Invalid order ID.' };
		}
		orderQuery = orderQuery.eq('id', numericId);
	} else {
		orderQuery = orderQuery.ilike('order_number', trimmed);
	}

	const { data: order, error: orderError } = await orderQuery.maybeSingle();
	if (orderError) {
		return { ok: false, status: 500, error: orderError.message };
	}
	if (!order) {
		return { ok: false, status: 404, error: `Order "${trimmed}" not found.` };
	}

	const { data: lines, error: linesError } = await supabase
		.from('order_lines')
		.select('*')
		.eq('order_id', order.id)
		.order('sort_order', { ascending: true })
		.order('id', { ascending: true });

	if (linesError) {
		return { ok: false, status: 500, error: linesError.message };
	}

	return { ok: true, order, lines: lines ?? [] };
}

export async function resolveAgentCustomer(
	supabase: SupabaseClient<Database>,
	body: Record<string, unknown>
): Promise<
	| { ok: true; customer: CustomerSearchOption | null }
	| { ok: false; status: number; error: string }
> {
	const rawId = body.customer_id;
	const customerId =
		typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0
			? rawId
			: typeof rawId === 'string' && /^\d+$/.test(rawId.trim())
				? Number.parseInt(rawId.trim(), 10)
				: null;

	if (rawId !== undefined && rawId !== null && rawId !== '' && customerId === null) {
		return { ok: false, status: 400, error: 'customer_id must be a positive integer.' };
	}

	if (customerId !== null) {
		const customer = await loadCustomerWithAddresses(supabase, customerId);
		if (!customer) {
			return { ok: false, status: 404, error: `Customer with id ${customerId} not found.` };
		}
		return { ok: true, customer };
	}

	const rawUsername =
		typeof body.customer_username === 'string' ? body.customer_username.trim() : '';
	if (rawUsername) {
		const { data, error } = await supabase
			.from('customers')
			.select('id')
			.ilike('username', rawUsername)
			.limit(1)
			.maybeSingle();
		if (error) {
			return { ok: false, status: 500, error: error.message };
		}
		if (!data) {
			return {
				ok: false,
				status: 404,
				error: `Customer with username "${rawUsername}" not found.`
			};
		}
		const customer = await loadCustomerWithAddresses(supabase, data.id);
		return { ok: true, customer };
	}

	const rawEmail = typeof body.customer_email === 'string' ? body.customer_email.trim() : '';
	if (rawEmail) {
		const { data, error } = await supabase
			.from('customers')
			.select('id')
			.ilike('email', rawEmail)
			.limit(1)
			.maybeSingle();
		if (error) {
			return { ok: false, status: 500, error: error.message };
		}
		if (!data) {
			return {
				ok: false,
				status: 404,
				error: `Customer with email "${rawEmail}" not found.`
			};
		}
		const customer = await loadCustomerWithAddresses(supabase, data.id);
		return { ok: true, customer };
	}

	return { ok: true, customer: null };
}

export async function lookupCatalogProductMapForBody(
	supabase: SupabaseClient<Database>,
	body: Record<string, unknown>
): Promise<Map<string, ProductSearchOption>> {
	const map = new Map<string, ProductSearchOption>();
	if (!Array.isArray(body.lines) || body.lines.length === 0) {
		return map;
	}

	const skus = body.lines
		.map((item) =>
			item && typeof item === 'object' && !Array.isArray(item)
				? typeof (item as Record<string, unknown>).sku === 'string'
					? ((item as Record<string, unknown>).sku as string).trim()
					: ''
				: ''
		)
		.filter(Boolean);

	if (skus.length === 0) {
		return map;
	}

	const products = await lookupActiveProductsBySkus(supabase, skus);
	for (const product of products) {
		map.set(product.sku.trim().toLowerCase(), product);
	}
	return map;
}

export async function revokeOpenQuoteApprovalLinks(
	supabase: SupabaseClient<Database>,
	orderId: number,
	revokedAt: string
): Promise<void> {
	await supabase
		.from('order_quote_approvals')
		.update({ revoked_at: revokedAt })
		.eq('order_id', orderId)
		.is('approved_at', null)
		.is('responded_at', null)
		.is('revoked_at', null);
}

function normalizeRecipientInput(raw: unknown): string {
	if (Array.isArray(raw)) {
		return raw
			.filter((entry): entry is string => typeof entry === 'string')
			.map((entry) => entry.trim())
			.filter(Boolean)
			.join(', ');
	}
	return typeof raw === 'string' ? raw.trim() : '';
}

function parseAgentBrochureSelections(raw: unknown): QuoteBrochureSelection[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<number>();
	const result: QuoteBrochureSelection[] = [];
	for (const entry of raw) {
		if (typeof entry === 'number' && Number.isSafeInteger(entry) && entry > 0) {
			if (!seen.has(entry)) {
				seen.add(entry);
				result.push({ brochureId: entry, forceLink: false });
			}
		} else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
			const record = entry as Record<string, unknown>;
			const id = Number(record.brochure_id ?? record.brochureId);
			if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
			seen.add(id);
			result.push({
				brochureId: id,
				forceLink: Boolean(record.force_link ?? record.forceLink)
			});
		}
		if (result.length >= 20) break;
	}
	return result;
}

function resolveUniqueAttachmentName(rawName: string, usedLower: Set<string>): string {
	const cleaned = rawName.trim() || 'attachment.bin';
	if (!usedLower.has(cleaned.toLowerCase())) {
		usedLower.add(cleaned.toLowerCase());
		return cleaned;
	}
	const lastDot = cleaned.lastIndexOf('.');
	const stem = lastDot > 0 ? cleaned.slice(0, lastDot) : cleaned;
	const ext = lastDot > 0 ? cleaned.slice(lastDot) : '';
	let counter = 2;
	let candidate = `${stem} (${counter})${ext}`;
	while (usedLower.has(candidate.toLowerCase())) {
		counter += 1;
		candidate = `${stem} (${counter})${ext}`;
	}
	usedLower.add(candidate.toLowerCase());
	return candidate;
}

export async function sendCustomerQuoteFromAgent(params: {
	supabase: SupabaseClient<Database>;
	fetchFn: typeof fetch;
	orderId: number;
	origin: string;
	body: Record<string, unknown>;
	requestor: AgentRequestor;
}): Promise<
	| {
			ok: true;
			status: string;
			sentAt: string;
			expiresAt: string;
			approvalUrl: string;
			quoteLogId: number | null;
			sentTo: string;
			toRecipients: string[];
			ccRecipients: string[];
			fromEmail: string;
			brochureCount: number;
			warning: string | null;
	  }
	| { ok: false; status: number; error: string }
> {
	const { supabase, fetchFn, orderId, origin, body, requestor } = params;

	if (!isEntraEmailConfigured()) {
		return {
			ok: false,
			status: 503,
			error: 'Microsoft Entra email sending is not configured on the server.'
		};
	}

	const preview = await loadAuthoritativeCustomerQuotePreview(supabase, orderId, {
		id: requestor.matchedUserId,
		email: requestor.emailAddress,
		name: requestor.profileName
	});

	if (!preview) {
		return { ok: false, status: 404, error: 'Order not found.' };
	}

	if (!canSendQuoteToCustomer(preview.status)) {
		return {
			ok: false,
			status: 409,
			error: `Quotes can only be sent when status is "Quote Ready", "Quote", "Quote Sent", or "Quote Adjustment" (current status: "${preview.status}").`
		};
	}

	const rawTo = normalizeRecipientInput(body.to) || preview.defaultTo;
	const toParsed = parseRecipientEmails(rawTo);
	if (toParsed.invalid.length > 0) {
		return {
			ok: false,
			status: 400,
			error: `Invalid To email address: ${toParsed.invalid.join(', ')}`
		};
	}
	if (toParsed.recipients.length === 0) {
		return {
			ok: false,
			status: 400,
			error: 'No recipient email found. Provide "to" or ensure the order has a billing_email.'
		};
	}

	const rawCc = normalizeRecipientInput(body.cc);
	const ccParsed = parseRecipientEmails(rawCc);
	if (ccParsed.invalid.length > 0) {
		return {
			ok: false,
			status: 400,
			error: `Invalid CC email address: ${ccParsed.invalid.join(', ')}`
		};
	}

	const toSet = new Set(toParsed.recipients.map((email) => email.toLowerCase()));
	const ccRecipients = ccParsed.recipients.filter((email) => !toSet.has(email.toLowerCase()));

	const { data: orderLinesForSkuCheck, error: skuCheckLinesError } = await supabase
		.from('order_lines')
		.select('sku, qty')
		.eq('order_id', orderId)
		.gt('qty', 0);

	if (skuCheckLinesError) {
		return { ok: false, status: 500, error: skuCheckLinesError.message };
	}

	const lineSkus = (orderLinesForSkuCheck ?? []).map((line) => line.sku).filter(Boolean);
	if (lineSkus.length > 0) {
		const activeCatalogProducts = await lookupActiveProductsBySkus(supabase, lineSkus);
		const unresolvedSkus = findUnresolvedRequestedSkus(
			orderLinesForSkuCheck ?? [],
			activeCatalogProducts.map((product) => product.sku)
		);
		if (unresolvedSkus.length > 0) {
			return {
				ok: false,
				status: 400,
				error: `All "Will be requested" products must be resolved before sending this quote to the customer. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`
			};
		}
	}

	const personalMessageRaw =
		typeof body.personal_message === 'string'
			? body.personal_message
			: typeof body.personalMessage === 'string'
				? body.personalMessage
				: '';
	const personalMessage = personalMessageRaw.trim() || null;
	const includeBackorders =
		Boolean(body.include_backorders ?? body.includeBackorders) && preview.backorders.length > 0;
	const customSubject = typeof body.subject === 'string' ? body.subject.trim() : '';
	const expiryDays = normalizeQuoteApprovalExpiryDays(body.expiry_days ?? body.expiryDays);

	const brochureSelections = parseAgentBrochureSelections(
		body.brochure_selections ?? body.brochureSelections
	);
	const loadedBrochures =
		brochureSelections.length > 0
			? await getBrochuresByIds(
					supabase,
					brochureSelections.map((entry) => entry.brochureId),
					{ activeOnly: true }
				)
			: [];
	const brochureById = new Map(loadedBrochures.map((b) => [b.id, b]));
	const selectedBrochuresForPlan = brochureSelections
		.map((entry) => {
			const brochure = brochureById.get(entry.brochureId);
			return brochure ? { brochure, forceLink: entry.forceLink } : null;
		})
		.filter((item): item is NonNullable<typeof item> => Boolean(item));

	const brochureDeliveryPlan = resolveQuoteBrochureDeliveryPlan({
		selectedBrochures: selectedBrochuresForPlan,
		localAttachmentsTotalBytes: 0
	});

	const emailAttachments: EmailAttachment[] = [];
	const attachmentHistoryItems: Array<{ name: string; contentType: string; size: number }> = [];
	const usedAttachmentNames = new Set<string>();
	let attachmentsTotalBytes = 0;
	const emailBrochureLinks: CustomerQuoteBrochureLink[] = [];
	const attachedBrochureSnapshots: QuoteBrochureSnapshot[] = [];
	const historyBrochureLinks: Array<{
		id: number;
		title: string;
		fileName: string;
		fileSize: number;
	}> = [];

	for (const planItem of brochureDeliveryPlan.items) {
		const b = planItem.brochure;
		let attachedSuccessfully = false;

		if (planItem.deliveryMode === 'attachment') {
			try {
				const fileRes = await fetchFn(b.fileUrl, {
					method: 'GET',
					signal: AbortSignal.timeout(10_000)
				});
				if (fileRes.ok) {
					const bytes = new Uint8Array(await fileRes.arrayBuffer());
					if (
						bytes.byteLength > 0 &&
						attachmentsTotalBytes + bytes.byteLength <= QUOTE_ATTACHMENT_MAX_TOTAL_BYTES
					) {
						const uniqueName = resolveUniqueAttachmentName(b.fileName, usedAttachmentNames);
						attachmentsTotalBytes += bytes.byteLength;
						emailAttachments.push({
							name: uniqueName,
							contentType: b.contentType,
							content: bytes
						});
						attachmentHistoryItems.push({
							name: uniqueName,
							contentType: b.contentType,
							size: bytes.byteLength
						});
						attachedBrochureSnapshots.push({
							id: b.id,
							title: b.title,
							fileName: b.fileName,
							fileUrl: b.fileUrl,
							contentType: b.contentType,
							fileSize: b.fileSize,
							category: b.category,
							thumbnailUrl: b.thumbnailUrl,
							deliveryMode: 'attachment'
						});
						attachedSuccessfully = true;
					}
				}
			} catch {
				// Fall back to link when brochure fetch fails or times out
			}
		}

		if (!attachedSuccessfully) {
			emailBrochureLinks.push({
				title: b.title,
				fileName: b.fileName,
				fileUrl: b.fileUrl,
				fileSize: b.fileSize,
				category: b.category
			});
			historyBrochureLinks.push({
				id: b.id,
				title: b.title,
				fileName: b.fileName,
				fileSize: b.fileSize
			});
			attachedBrochureSnapshots.push({
				id: b.id,
				title: b.title,
				fileName: b.fileName,
				fileUrl: b.fileUrl,
				contentType: b.contentType,
				fileSize: b.fileSize,
				category: b.category,
				thumbnailUrl: b.thumbnailUrl,
				deliveryMode: 'link'
			});
		}
	}

	const sentDate = new Date();
	const sentAt = sentDate.toISOString();
	const expiresAt = computeQuoteApprovalExpiryIso(expiryDays, sentDate);
	const [{ rawToken, tokenHash }, quoteSnapshotHash, inlineLogo] = await Promise.all([
		generateQuoteApprovalToken(),
		computeQuoteSnapshotHash(preview, includeBackorders),
		buildInlineCompanyLogoImage(preview.companyBranding?.logoUrl)
	]);
	const approvalUrl = `${origin}/quotes/${rawToken}`;

	const canIncludeInlineLogo =
		Boolean(inlineLogo.attachment) &&
		attachmentsTotalBytes + inlineLogo.byteLength <= QUOTE_EMAIL_MAX_COMBINED_ATTACHMENT_BYTES;
	const includedLogoAttachment = canIncludeInlineLogo ? inlineLogo.attachment : null;
	const includedLogoCid = canIncludeInlineLogo ? inlineLogo.logoCid : null;
	const includedLogoBytes = canIncludeInlineLogo ? inlineLogo.byteLength : 0;

	const imageUrls = [
		...preview.lines.map((line) => line.imageUrl),
		...(includeBackorders
			? preview.backorders.flatMap((group) => group.lines.map((line) => line.imageUrl))
			: [])
	];
	const { attachments: inlineImageAttachments, cidByUrl } = await buildInlineQuoteEmailImages(
		imageUrls,
		{
			reservedBytes: attachmentsTotalBytes + includedLogoBytes,
			...(attachmentsTotalBytes > 0
				? { maxTotalBytes: QUOTE_EMAIL_MAX_COMBINED_ATTACHMENT_BYTES }
				: {})
		}
	);
	const allAttachments = [
		...(includedLogoAttachment ? [includedLogoAttachment] : []),
		...inlineImageAttachments,
		...emailAttachments
	];

	const rendered = buildCustomerQuoteEmail(
		toCustomerQuoteEmailContext(preview, {
			subject: customSubject ? customSubject.slice(0, 200) : null,
			personalMessage,
			includeBackorders,
			approvalUrl,
			approvalExpiresAt: expiresAt,
			inlineImageCidByUrl: cidByUrl,
			logoCid: includedLogoCid,
			brochureLinks: emailBrochureLinks
		})
	);

	const allRecipients = [...toParsed.recipients, ...ccRecipients];
	const recordedTo = allRecipients.join(', ');

	try {
		await sendEmail(
			{
				from: preview.sender.fromEmail,
				replyTo: null,
				to: toParsed.recipients,
				cc: ccRecipients.length > 0 ? ccRecipients : undefined,
				subject: rendered.subject,
				html: rendered.html,
				text: rendered.text,
				attachments: allAttachments.length > 0 ? allAttachments : undefined
			},
			{ supabase }
		);
	} catch (err) {
		const message =
			err instanceof Error ? err.message : 'Failed to send customer quote email.';
		await recordOrderHistoryEvent(supabase, {
			orderId,
			eventType: 'quote_send_failed',
			category: 'quote',
			severity: 'error',
			title: 'Failed to send quote email',
			description: message,
			actor: requestor.historyActor,
			metadata: {
				fromEmail: preview.sender.fromEmail,
				toRecipients: toParsed.recipients,
				ccRecipients,
				subject: rendered.subject,
				viaAgentApi: true,
				...(attachmentHistoryItems.length > 0 ? { attachments: attachmentHistoryItems } : {}),
				...(historyBrochureLinks.length > 0 ? { brochureLinks: historyBrochureLinks } : {}),
				error: message
			}
		});
		const status =
			err instanceof EmailSendError ? (err.stage === 'validation' ? 400 : 502) : 500;
		return { ok: false, status, error: message };
	}

	const [logResult, revokeResult, updateResult] = await Promise.all([
		supabase
			.from('order_quote_logs')
			.insert({
				order_id: orderId,
				sent_by: requestor.matchedUserId,
				sent_by_name: requestor.profileName,
				sent_by_email: requestor.emailAddress,
				from_email: preview.sender.fromEmail,
				to_recipients: toParsed.recipients,
				cc_recipients: ccRecipients,
				subject: rendered.subject,
				included_backorders: includeBackorders,
				sent_at: sentAt
			})
			.select('id')
			.single(),
		supabase
			.from('order_quote_approvals')
			.update({ revoked_at: sentAt })
			.eq('order_id', orderId)
			.is('approved_at', null)
			.is('responded_at', null)
			.is('revoked_at', null),
		supabase
			.from('orders')
			.update({
				status: 'Quote Sent',
				quote_sent_at: sentAt,
				quote_sent_to: recordedTo,
				quote_sent_by: requestor.matchedUserId
			})
			.eq('id', orderId)
	]);

	const { error: approvalInsertError } = await supabase.from('order_quote_approvals').insert({
		order_id: orderId,
		quote_log_id: logResult.data?.id ?? null,
		token_hash: tokenHash,
		quote_snapshot_hash: quoteSnapshotHash,
		included_backorders: includeBackorders,
		attached_brochures: attachedBrochureSnapshots as unknown as NonNullable<Json>,
		sent_to_emails: allRecipients,
		sent_from_email: preview.sender.fromEmail,
		sent_by: requestor.matchedUserId,
		sent_by_name: requestor.profileName,
		sent_by_email: requestor.emailAddress,
		expires_at: expiresAt
	});

	const warnings = [
		logResult.error ? `failed to append quote log entry (${logResult.error.message})` : null,
		revokeResult.error
			? `failed to revoke previous quote links (${revokeResult.error.message})`
			: null,
		approvalInsertError
			? `failed to save quote approval link (${approvalInsertError.message})`
			: null,
		updateResult.error
			? `failed to update quote status/timestamp (${updateResult.error.message})`
			: null
	].filter((item): item is string => Boolean(item));

	const summaryExtras: string[] = [];
	if (attachmentHistoryItems.length > 0) {
		summaryExtras.push(
			`${attachmentHistoryItems.length} attachment${attachmentHistoryItems.length === 1 ? '' : 's'}`
		);
	}
	if (historyBrochureLinks.length > 0) {
		summaryExtras.push(
			`${historyBrochureLinks.length} brochure link${historyBrochureLinks.length === 1 ? '' : 's'}`
		);
	}
	const attachmentSummary = summaryExtras.length > 0 ? ` with ${summaryExtras.join(' and ')}` : '';

	await recordOrderHistoryEvent(supabase, {
		orderId,
		eventType: 'quote_sent',
		category: 'quote',
		severity: warnings.length > 0 ? 'warning' : 'success',
		title: 'Quote sent to customer',
		description: `Sent to ${toParsed.recipients.join(', ')}${attachmentSummary}`,
		actor: requestor.historyActor,
		occurredAt: sentAt,
		metadata: {
			quoteLogId: logResult.data?.id ?? null,
			fromEmail: preview.sender.fromEmail,
			toRecipients: toParsed.recipients,
			ccRecipients,
			subject: rendered.subject,
			includedBackorders: includeBackorders,
			expiresAt,
			viaAgentApi: true,
			...(!updateResult.error && preview.status !== 'Quote Sent'
				? {
						previousStatus: preview.status,
						nextStatus: 'Quote Sent'
					}
				: {}),
			...(attachmentHistoryItems.length > 0 ? { attachments: attachmentHistoryItems } : {}),
			...(historyBrochureLinks.length > 0 ? { brochureLinks: historyBrochureLinks } : {}),
			...(warnings.length > 0 ? { warnings } : {})
		}
	});

	return {
		ok: true,
		status: updateResult.error ? preview.status : 'Quote Sent',
		sentAt,
		expiresAt,
		approvalUrl,
		quoteLogId: logResult.data?.id ?? null,
		sentTo: recordedTo,
		toRecipients: toParsed.recipients,
		ccRecipients,
		fromEmail: preview.sender.fromEmail,
		brochureCount: attachedBrochureSnapshots.length,
		warning: warnings.length > 0 ? `Email sent, but ${warnings.join('; ')}.` : null
	};
}
