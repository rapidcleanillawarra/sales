import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '#lib/server/auth.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import { EmailSendError, isEntraEmailConfigured, sendEmail } from '#lib/server/email.ts';
import { parseRecipientEmails } from '#lib/orders/for-review-email.ts';
import {
	buildCustomerQuoteEmail,
	canSendQuoteToCustomer,
	toCustomerQuoteEmailContext
} from '#lib/orders/customer-quote-email.ts';
import { loadAuthoritativeCustomerQuotePreview } from '#lib/server/customer-quote.ts';

export const POST: RequestHandler = async ({ locals, request, url }) => {
	const { user } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	let body: {
		orderId?: unknown;
		to?: unknown;
		cc?: unknown;
		subject?: unknown;
		personalMessage?: unknown;
		includeBackorders?: unknown;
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
	const includeBackorders = Boolean(body?.includeBackorders);
	const customSubject = typeof body?.subject === 'string' ? body.subject.trim() : '';

	const rendered = buildCustomerQuoteEmail(
		toCustomerQuoteEmailContext(preview, {
			subject: customSubject ? customSubject.slice(0, 200) : null,
			personalMessage,
			includeBackorders
		})
	);

	try {
		await sendEmail(
			{
				from: preview.sender.fromEmail,
				replyTo: null,
				to: toParsed.recipients,
				cc: ccRecipients.length > 0 ? ccRecipients : undefined,
				subject: rendered.subject,
				html: rendered.html,
				text: rendered.text
			},
			{ supabase }
		);
	} catch (err) {
		const message =
			err instanceof Error ? err.message : 'Failed to send customer quote email.';
		return json(
			{ error: message },
			{ status: err instanceof EmailSendError ? 502 : 500 }
		);
	}

	const sentAt = new Date().toISOString();
	const recordedTo = [...toParsed.recipients, ...ccRecipients].join(', ');
	const writer = getSupabaseAdminClient() ?? supabase;

	const [{ error: logError }, { error: updateError }] = await Promise.all([
		writer.from('order_quote_logs').insert({
			order_id: orderId,
			sent_by: user.id,
			sent_by_name: preview.sender.senderName,
			sent_by_email: user.email ?? preview.sender.fromEmail,
			from_email: preview.sender.fromEmail,
			to_recipients: toParsed.recipients,
			cc_recipients: ccRecipients,
			subject: rendered.subject,
			included_backorders: includeBackorders && preview.backorders.length > 0,
			sent_at: sentAt
		}),
		writer
			.from('orders')
			.update({
				quote_sent_at: sentAt,
				quote_sent_to: recordedTo,
				quote_sent_by: user.id
			})
			.eq('id', orderId)
	]);

	const warnings = [
		logError ? `failed to append quote log entry (${logError.message})` : null,
		updateError ? `failed to update quote timestamp (${updateError.message})` : null
	].filter((item): item is string => Boolean(item));

	return json({
		ok: true,
		sentAt,
		sentTo: recordedTo,
		fromEmail: preview.sender.fromEmail,
		warning: warnings.length > 0 ? `Email sent, but ${warnings.join('; ')}.` : null
	});
};
