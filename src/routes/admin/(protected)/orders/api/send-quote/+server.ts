import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '#lib/server/auth.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import { EmailSendError, isEntraEmailConfigured, sendEmail } from '#lib/server/email.ts';
import {
	buildInlineCompanyLogoImage,
	buildInlineQuoteEmailImages
} from '#lib/server/email-inline-images.ts';
import { parseRecipientEmails } from '#lib/orders/for-review-email.ts';
import {
	buildCustomerQuoteEmail,
	canSendQuoteToCustomer,
	toCustomerQuoteEmailContext
} from '#lib/orders/customer-quote-email.ts';
import {
	computeQuoteApprovalExpiryIso,
	computeQuoteSnapshotHash,
	generateQuoteApprovalToken,
	normalizeQuoteApprovalExpiryDays
} from '#lib/orders/quote-approval.ts';
import { loadAuthoritativeCustomerQuotePreview } from '#lib/server/customer-quote.ts';
import { recordOrderHistoryEvent, resolveHistoryActor } from '#lib/server/order-history.ts';

export const POST: RequestHandler = async ({ locals, request, url }) => {
	const { user, role } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	let body: {
		orderId?: unknown;
		to?: unknown;
		cc?: unknown;
		subject?: unknown;
		personalMessage?: unknown;
		includeBackorders?: unknown;
		expiryDays?: unknown;
	};
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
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
				error: `Quotes can only be sent when status is "Quote Ready" or "Quote" (current status: "${preview.status}").`
			},
			{ status: 400 }
		);
	}

	const personalMessage =
		typeof body?.personalMessage === 'string' ? body.personalMessage.trim() : null;
	const includeBackorders = Boolean(body?.includeBackorders) && preview.backorders.length > 0;
	const customSubject = typeof body?.subject === 'string' ? body.subject.trim() : '';
	const expiryDays = normalizeQuoteApprovalExpiryDays(body?.expiryDays);

	const sentDate = new Date();
	const sentAt = sentDate.toISOString();
	const expiresAt = computeQuoteApprovalExpiryIso(expiryDays, sentDate);
	const [{ rawToken, tokenHash }, quoteSnapshotHash, inlineLogo] = await Promise.all([
		generateQuoteApprovalToken(),
		computeQuoteSnapshotHash(preview, includeBackorders),
		buildInlineCompanyLogoImage(preview.companyBranding?.logoUrl)
	]);
	const approvalUrl = `${url.origin}/quotes/${rawToken}`;
	const imageUrls = [
		...preview.lines.map((line) => line.imageUrl),
		...(includeBackorders
			? preview.backorders.flatMap((group) => group.lines.map((line) => line.imageUrl))
			: [])
	];
	const { attachments: inlineImageAttachments, cidByUrl } = await buildInlineQuoteEmailImages(
		imageUrls,
		{ reservedBytes: inlineLogo.byteLength }
	);
	const allAttachments = [
		...(inlineLogo.attachment ? [inlineLogo.attachment] : []),
		...inlineImageAttachments
	];

	const rendered = buildCustomerQuoteEmail(
		toCustomerQuoteEmailContext(preview, {
			subject: customSubject ? customSubject.slice(0, 200) : null,
			personalMessage,
			includeBackorders,
			approvalUrl,
			approvalExpiresAt: expiresAt,
			inlineImageCidByUrl: cidByUrl,
			logoCid: inlineLogo.logoCid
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
				error: message
			}
		});
		return json(
			{ error: message },
			{ status: err instanceof EmailSendError ? 502 : 500 }
		);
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
		updateResult.error ? `failed to update quote timestamp (${updateResult.error.message})` : null
	].filter((item): item is string => Boolean(item));

	await recordOrderHistoryEvent(supabase, {
		orderId,
		eventType: 'quote_sent',
		category: 'quote',
		severity: warnings.length > 0 ? 'warning' : 'success',
		title: 'Quote sent to customer',
		description: `Sent to ${toParsed.recipients.join(', ')}`,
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
			...(warnings.length > 0 ? { warnings } : {})
		}
	});

	return json({
		ok: true,
		sentAt,
		expiresAt,
		sentTo: recordedTo,
		fromEmail: preview.sender.fromEmail,
		warning: warnings.length > 0 ? `Email sent, but ${warnings.join('; ')}.` : null
	});
};
