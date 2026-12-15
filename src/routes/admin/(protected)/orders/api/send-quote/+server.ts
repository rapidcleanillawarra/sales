import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { Json } from '#lib/database.types.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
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
import {
	resolveQuoteBrochureDeliveryPlan,
	type QuoteBrochureSelection,
	type QuoteBrochureSnapshot
} from '#lib/orders/brochures.ts';
import { parseRecipientEmails } from '#lib/orders/for-review-email.ts';
import {
	buildCustomerQuoteEmail,
	canSendQuoteToCustomer,
	toCustomerQuoteEmailContext,
	type CustomerQuoteBrochureLink
} from '#lib/orders/customer-quote-email.ts';
import {
	QUOTE_ATTACHMENT_FIELD_NAME,
	QUOTE_ATTACHMENT_MAX_SINGLE_BYTES,
	QUOTE_ATTACHMENT_MAX_TOTAL_BYTES,
	QUOTE_EMAIL_MAX_COMBINED_ATTACHMENT_BYTES,
	formatAttachmentFileSize,
	validateQuoteAttachmentBatch,
	type QuoteAttachmentHistoryItem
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
import { recordOrderHistoryEvent, resolveHistoryActor } from '#lib/server/order-history.ts';
import { lookupActiveProductsBySkus } from '#lib/server/products.ts';

function readFormString(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

function parseBrochureSelections(raw: unknown): QuoteBrochureSelection[] {
	let parsed: unknown = raw;
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed) return [];
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			return [];
		}
	}
	if (!Array.isArray(parsed)) return [];

	const seen = new Set<number>();
	const result: QuoteBrochureSelection[] = [];
	for (const entry of parsed) {
		if (!entry || typeof entry !== 'object') continue;
		const record = entry as Record<string, unknown>;
		const brochureId = Number(record.brochureId);
		if (!Number.isSafeInteger(brochureId) || brochureId <= 0 || seen.has(brochureId)) {
			continue;
		}
		seen.add(brochureId);
		result.push({
			brochureId,
			forceLink: Boolean(record.forceLink)
		});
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

export const POST: RequestHandler = async ({ locals, request, url }) => {
	const { user, role } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const contentTypeHeader = (request.headers.get('content-type') ?? '').toLowerCase();
	const isMultipart = contentTypeHeader.includes('multipart/form-data');

	let body: {
		orderId?: unknown;
		to?: unknown;
		cc?: unknown;
		subject?: unknown;
		personalMessage?: unknown;
		includeBackorders?: unknown;
		expiryDays?: unknown;
		brochureSelections?: unknown;
	};
	let uploadedFiles: File[] = [];

	if (isMultipart) {
		let formData: FormData;
		try {
			formData = await request.formData();
		} catch {
			return json({ error: 'Invalid multipart form request body.' }, { status: 400 });
		}

		const rawIncludeBackorders = readFormString(formData, 'includeBackorders').trim().toLowerCase();
		body = {
			orderId: readFormString(formData, 'orderId'),
			to: readFormString(formData, 'to'),
			cc: readFormString(formData, 'cc'),
			subject: readFormString(formData, 'subject'),
			personalMessage: readFormString(formData, 'personalMessage'),
			includeBackorders: rawIncludeBackorders === 'true' || rawIncludeBackorders === '1',
			expiryDays: readFormString(formData, 'expiryDays'),
			brochureSelections: readFormString(formData, 'brochureSelections')
		};

		uploadedFiles = formData
			.getAll(QUOTE_ATTACHMENT_FIELD_NAME)
			.filter(
				(entry): entry is File =>
					typeof entry !== 'string' &&
					typeof File !== 'undefined' &&
					entry instanceof File &&
					!(entry.size === 0 && !entry.name)
			);
	} else {
		try {
			body = (await request.json()) as typeof body;
		} catch {
			return json({ error: 'Invalid JSON request body.' }, { status: 400 });
		}
	}

	const orderId = Number(body?.orderId);
	if (!Number.isSafeInteger(orderId) || orderId <= 0) {
		return json({ error: 'Invalid order ID.' }, { status: 400 });
	}

	const rawTo = typeof body?.to === 'string' ? body.to : '';
	const toParsed = parseRecipientEmails(rawTo);
	if (toParsed.invalid.length > 0) {
		return json(
			{ error: `Invalid To email address: ${toParsed.invalid.join(', ')}` },
			{ status: 400 }
		);
	}
	if (toParsed.recipients.length === 0) {
		return json({ error: 'Please enter at least one recipient email in To.' }, { status: 400 });
	}

	const rawCc = typeof body?.cc === 'string' ? body.cc : '';
	const ccParsed = parseRecipientEmails(rawCc);
	if (ccParsed.invalid.length > 0) {
		return json(
			{ error: `Invalid CC email address: ${ccParsed.invalid.join(', ')}` },
			{ status: 400 }
		);
	}

	const attachmentValidation = validateQuoteAttachmentBatch(
		uploadedFiles.map((file) => ({
			name: file.name,
			type: file.type,
			size: file.size
		}))
	);
	if (!attachmentValidation.ok) {
		return json({ error: attachmentValidation.error }, { status: 400 });
	}

	const userEmailAttachments: EmailAttachment[] = [];
	const attachmentHistoryItems: QuoteAttachmentHistoryItem[] = [];
	let userAttachmentsTotalBytes = 0;

	for (let i = 0; i < uploadedFiles.length; i++) {
		const file = uploadedFiles[i];
		const meta = attachmentValidation.items[i];
		const bytes = new Uint8Array(await file.arrayBuffer());

		if (bytes.byteLength <= 0) {
			return json(
				{ error: `"${meta.sanitizedName}" is empty and cannot be attached.` },
				{ status: 400 }
			);
		}
		if (bytes.byteLength > QUOTE_ATTACHMENT_MAX_SINGLE_BYTES) {
			return json(
				{
					error: `"${meta.sanitizedName}" (${formatAttachmentFileSize(bytes.byteLength)}) exceeds the ${formatAttachmentFileSize(QUOTE_ATTACHMENT_MAX_SINGLE_BYTES)} per-file limit.`
				},
				{ status: 400 }
			);
		}

		userAttachmentsTotalBytes += bytes.byteLength;
		if (userAttachmentsTotalBytes > QUOTE_ATTACHMENT_MAX_TOTAL_BYTES) {
			return json(
				{
					error: `Total attachment size (${formatAttachmentFileSize(userAttachmentsTotalBytes)}) exceeds the ${formatAttachmentFileSize(QUOTE_ATTACHMENT_MAX_TOTAL_BYTES)} limit.`
				},
				{ status: 400 }
			);
		}

		userEmailAttachments.push({
			name: meta.sanitizedName,
			contentType: meta.contentType,
			content: bytes
		});
		attachmentHistoryItems.push({
			name: meta.sanitizedName,
			contentType: meta.contentType,
			size: bytes.byteLength
		});
	}

	const toSet = new Set(toParsed.recipients.map((email) => email.toLowerCase()));
	const ccRecipients = ccParsed.recipients.filter((email) => !toSet.has(email.toLowerCase()));

	if (!isEntraEmailConfigured()) {
		return json(
			{ error: 'Microsoft Entra email sending is not configured on the server.' },
			{ status: 503 }
		);
	}

	const preview = await loadAuthoritativeCustomerQuotePreview(supabase, orderId, {
		id: user.id,
		email: user.email
	});

	if (!preview) {
		return json({ error: 'Order not found.' }, { status: 404 });
	}

	if (!canSendQuoteToCustomer(preview.status)) {
		return json(
			{
				error: `Quotes can only be sent when status is "Quote Ready", "Quote", "Quote Sent", or "Quote Adjustment" (current status: "${preview.status}").`
			},
			{ status: 400 }
		);
	}

	const { data: orderLinesForSkuCheck, error: skuCheckLinesError } = await supabase
		.from('order_lines')
		.select('sku, qty')
		.eq('order_id', orderId)
		.gt('qty', 0);

	if (skuCheckLinesError) {
		return json({ error: skuCheckLinesError.message }, { status: 500 });
	}

	const lineSkus = (orderLinesForSkuCheck ?? []).map((line) => line.sku).filter(Boolean);
	if (lineSkus.length > 0) {
		const activeCatalogProducts = await lookupActiveProductsBySkus(supabase, lineSkus);
		const unresolvedSkus = findUnresolvedRequestedSkus(
			orderLinesForSkuCheck ?? [],
			activeCatalogProducts.map((product) => product.sku)
		);
		if (unresolvedSkus.length > 0) {
			return json(
				{
					error: `All "Will be requested" products must be resolved before sending this quote to the customer. Submit the order for review or replace unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`
				},
				{ status: 400 }
			);
		}
	}

	const personalMessage =
		typeof body?.personalMessage === 'string' ? body.personalMessage.trim() : null;
	const includeBackorders = Boolean(body?.includeBackorders) && preview.backorders.length > 0;
	const customSubject = typeof body?.subject === 'string' ? body.subject.trim() : '';
	const expiryDays = normalizeQuoteApprovalExpiryDays(body?.expiryDays);

	const brochureSelections = parseBrochureSelections(body?.brochureSelections);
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
		localAttachmentsTotalBytes: userAttachmentsTotalBytes
	});

	const usedAttachmentNames = new Set(
		userEmailAttachments.map((item) => item.name.toLowerCase())
	);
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
				const fileRes = await fetch(b.fileUrl, {
					method: 'GET',
					signal: AbortSignal.timeout(10_000)
				});
				if (fileRes.ok) {
					const bytes = new Uint8Array(await fileRes.arrayBuffer());
					if (
						bytes.byteLength > 0 &&
						userAttachmentsTotalBytes + bytes.byteLength <= QUOTE_ATTACHMENT_MAX_TOTAL_BYTES
					) {
						const uniqueName = resolveUniqueAttachmentName(b.fileName, usedAttachmentNames);
						userAttachmentsTotalBytes += bytes.byteLength;
						userEmailAttachments.push({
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
				// Gracefully fall back to download link when brochure fetch fails or times out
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
	const approvalUrl = `${url.origin}/quotes/${rawToken}`;

	const canIncludeInlineLogo =
		Boolean(inlineLogo.attachment) &&
		userAttachmentsTotalBytes + inlineLogo.byteLength <= QUOTE_EMAIL_MAX_COMBINED_ATTACHMENT_BYTES;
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
			reservedBytes: userAttachmentsTotalBytes + includedLogoBytes,
			...(userAttachmentsTotalBytes > 0
				? { maxTotalBytes: QUOTE_EMAIL_MAX_COMBINED_ATTACHMENT_BYTES }
				: {})
		}
	);
	const allAttachments = [
		...(includedLogoAttachment ? [includedLogoAttachment] : []),
		...inlineImageAttachments,
		...userEmailAttachments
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
	const actor = await resolveHistoryActor(supabase, user, role);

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
			actor,
			metadata: {
				fromEmail: preview.sender.fromEmail,
				toRecipients: toParsed.recipients,
				ccRecipients,
				subject: rendered.subject,
				...(attachmentHistoryItems.length > 0 ? { attachments: attachmentHistoryItems } : {}),
				...(historyBrochureLinks.length > 0 ? { brochureLinks: historyBrochureLinks } : {}),
				error: message
			}
		});
		const status =
			err instanceof EmailSendError
				? err.stage === 'validation'
					? 400
					: 502
				: 500;
		return json({ error: message }, { status });
	}

	const writer = getSupabaseAdminClient() ?? supabase;

	const [logResult, revokeResult, updateResult] = await Promise.all([
		writer
			.from('order_quote_logs')
			.insert({
				order_id: orderId,
				sent_by: user.id,
				sent_by_name: preview.sender.senderName,
				sent_by_email: user.email ?? preview.sender.fromEmail,
				from_email: preview.sender.fromEmail,
				to_recipients: toParsed.recipients,
				cc_recipients: ccRecipients,
				subject: rendered.subject,
				included_backorders: includeBackorders,
				sent_at: sentAt
			})
			.select('id')
			.single(),
		writer
			.from('order_quote_approvals')
			.update({ revoked_at: sentAt })
			.eq('order_id', orderId)
			.is('approved_at', null)
			.is('responded_at', null)
			.is('revoked_at', null),
		writer
			.from('orders')
			.update({
				status: 'Quote Sent',
				quote_sent_at: sentAt,
				quote_sent_to: recordedTo,
				quote_sent_by: user.id
			})
			.eq('id', orderId)
	]);

	const { error: approvalInsertError } = await writer.from('order_quote_approvals').insert({
		order_id: orderId,
		quote_log_id: logResult.data?.id ?? null,
		token_hash: tokenHash,
		quote_snapshot_hash: quoteSnapshotHash,
		included_backorders: includeBackorders,
		attached_brochures: attachedBrochureSnapshots as unknown as NonNullable<Json>,
		sent_to_emails: allRecipients,
		sent_from_email: preview.sender.fromEmail,
		sent_by: user.id,
		sent_by_name: preview.sender.senderName,
		sent_by_email: user.email ?? preview.sender.fromEmail,
		expires_at: expiresAt
	});

	const warnings = [
		logResult.error ? `failed to append quote log entry (${logResult.error.message})` : null,
		revokeResult.error ? `failed to revoke previous quote links (${revokeResult.error.message})` : null,
		approvalInsertError
			? `failed to save quote approval link (${approvalInsertError.message})`
			: null,
		updateResult.error ? `failed to update quote status/timestamp (${updateResult.error.message})` : null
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
		actor,
		occurredAt: sentAt,
		metadata: {
			quoteLogId: logResult.data?.id ?? null,
			fromEmail: preview.sender.fromEmail,
			toRecipients: toParsed.recipients,
			ccRecipients,
			subject: rendered.subject,
			includedBackorders: includeBackorders,
			expiresAt,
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

	return json({
		ok: true,
		status: updateResult.error ? preview.status : 'Quote Sent',
		sentAt,
		expiresAt,
		sentTo: recordedTo,
		fromEmail: preview.sender.fromEmail,
		attachmentCount: userEmailAttachments.length,
		brochureCount: attachedBrochureSnapshots.length,
		warning: warnings.length > 0 ? `Email sent, but ${warnings.join('; ')}.` : null
	});
};
