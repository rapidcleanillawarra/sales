import { getOrderDisplayNumber, resolveGrandTotalTaxLabel, type OrderType } from './constants.ts';
import { renderEmailBrandBarDiv, type EmailCompanyBranding } from './email-branding.ts';

export const DEFAULT_FOR_REVIEW_RECIPIENTS = [
	'marketing@rapidcleanillawarra.com.au',
	'orders@rapidcleanillawarra.com.au'
] as const;

export const DEFAULT_FOR_REVIEW_TENANT_DOMAINS = ['rapidcleanillawarra.com.au'] as const;

export const MAX_FOR_REVIEW_RECIPIENTS = 20;

const EMAIL_ADDRESS_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ResolvedForReviewSender {
	fromEmail: string | null;
	usesSubmitterMailbox: boolean;
	fallbackSenderEmail: string | null;
}

export interface ParsedRecipientEmailsResult {
	recipients: string[];
	invalid: string[];
}

export interface ForReviewEmailLineItem {
	sku: string;
	name: string;
	qty: number;
	unitPrice: number;
	lineTotal: number;
	taxFree: boolean;
	isRequested: boolean;
	lineNote?: string | null;
}

export interface ForReviewEmailContext {
	orderId: number;
	orderNumber: string;
	maropostOrderId?: string | null;
	orderType: OrderType;
	trigger: 'created' | 'status_changed';
	previousStatus?: string | null;
	customerDisplayName: string;
	salesChannel?: string | null;
	purchaseOrderNumber?: string | null;
	dateRequired?: string | null;
	shippingOption?: string | null;
	shippingCost?: number;
	submitterName: string | null;
	submitterEmail: string | null;
	lines: readonly ForReviewEmailLineItem[];
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	customerInstructions?: string | null;
	internalNotes?: string | null;
	orderUrl: string;
	companyBranding?: EmailCompanyBranding | null;
}

function isSimpleValidEmail(value: string): boolean {
	return Boolean(value && !/[\r\n]/.test(value) && EMAIL_ADDRESS_PATTERN.test(value));
}

export function parseRecipientEmails(
	raw: string | readonly string[] | null | undefined
): ParsedRecipientEmailsResult {
	const tokens: string[] = [];

	if (typeof raw === 'string') {
		for (const part of raw.split(/[\r\n,;]+/)) {
			tokens.push(part);
		}
	} else if (Array.isArray(raw)) {
		for (const entry of raw) {
			if (typeof entry === 'string') {
				for (const part of entry.split(/[\r\n,;]+/)) {
					tokens.push(part);
				}
			}
		}
	}

	const recipients: string[] = [];
	const invalid: string[] = [];
	const seenRecipients = new Set<string>();
	const seenInvalid = new Set<string>();

	for (const token of tokens) {
		const trimmed = token.trim();
		if (!trimmed) continue;

		const key = trimmed.toLowerCase();
		if (isSimpleValidEmail(trimmed)) {
			if (!seenRecipients.has(key)) {
				seenRecipients.add(key);
				recipients.push(trimmed);
			}
		} else if (!seenInvalid.has(key)) {
			seenInvalid.add(key);
			invalid.push(trimmed);
		}
	}

	return { recipients, invalid };
}

export function shouldNotifyOrderForReview(params: {
	isNewOrder: boolean;
	previousStatus?: string | null;
	nextStatus: string;
}): boolean {
	const nextStatus = params.nextStatus.trim();
	const previousStatus = (params.previousStatus ?? '').trim();
	return nextStatus === 'For Review' && (params.isNewOrder || previousStatus !== 'For Review');
}

function extractEmailDomain(email: string): string {
	const atIndex = email.lastIndexOf('@');
	if (atIndex <= 0 || atIndex >= email.length - 1) return '';
	return email.slice(atIndex + 1).trim().toLowerCase();
}

export function resolveForReviewEmailSender(params: {
	submitterEmail?: string | null;
	defaultSenderEmail?: string | null;
	tenantDomains?: readonly string[];
}): ResolvedForReviewSender {
	const rawSubmitter = typeof params.submitterEmail === 'string' ? params.submitterEmail.trim() : '';
	const validSubmitter = isSimpleValidEmail(rawSubmitter) ? rawSubmitter : null;

	const rawDefault =
		typeof params.defaultSenderEmail === 'string' ? params.defaultSenderEmail.trim() : '';
	const validDefault = isSimpleValidEmail(rawDefault) ? rawDefault : null;

	const allowedDomains = new Set(
		(params.tenantDomains ?? DEFAULT_FOR_REVIEW_TENANT_DOMAINS)
			.map((domain) => domain.trim().toLowerCase())
			.filter(Boolean)
	);
	if (validDefault) {
		const defaultDomain = extractEmailDomain(validDefault);
		if (defaultDomain) allowedDomains.add(defaultDomain);
	}

	if (validSubmitter) {
		const submitterDomain = extractEmailDomain(validSubmitter);
		if (submitterDomain && allowedDomains.has(submitterDomain)) {
			const fallbackSenderEmail =
				validDefault && validDefault.toLowerCase() !== validSubmitter.toLowerCase()
					? validDefault
					: null;
			return {
				fromEmail: validSubmitter,
				usesSubmitterMailbox: true,
				fallbackSenderEmail
			};
		}
	}

	if (validDefault) {
		return {
			fromEmail: validDefault,
			usesSubmitterMailbox: false,
			fallbackSenderEmail: null
		};
	}

	return {
		fromEmail: null,
		usesSubmitterMailbox: false,
		fallbackSenderEmail: null
	};
}

export function shouldFallbackForReviewSenderError(error: unknown): boolean {
	if (!error || typeof error !== 'object') return false;
	const errObj = error as { stage?: unknown; status?: unknown };
	if (errObj.stage !== 'send') return false;
	return errObj.status === 400 || errObj.status === 403 || errObj.status === 404;
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function escapeHtmlWithBreaks(value: string): string {
	return escapeHtml(value).replace(/\r\n|\r|\n/g, '<br />');
}

function formatAudTotal(amount: number): string {
	const safe = Number.isFinite(amount) ? amount : 0;
	const formattedAbs = Math.abs(safe).toLocaleString('en-AU', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	});
	return safe < 0 ? `-$${formattedAbs}` : `$${formattedAbs}`;
}

function formatQty(qty: number): string {
	if (!Number.isFinite(qty)) return '0';
	return Number.isInteger(qty) ? String(qty) : qty.toFixed(2).replace(/\.?0+$/, '');
}

function formatSubmitterLabel(name: string | null, email: string | null): string {
	const trimmedName = name?.trim() ?? '';
	const trimmedEmail = email?.trim() ?? '';
	if (trimmedName && trimmedEmail) {
		return `${trimmedName} (${trimmedEmail})`;
	}
	return trimmedName || trimmedEmail || 'Sales Admin user';
}

export function buildOrderForReviewEmail(ctx: ForReviewEmailContext): {
	subject: string;
	html: string;
	text: string;
} {
	const localOrderNumber = ctx.orderNumber.trim();
	const maropostOrderId = ctx.maropostOrderId?.trim() || '';
	const primaryOrderNumber =
		getOrderDisplayNumber({
			orderNumber: localOrderNumber,
			maropostOrderId
		}) || `#${ctx.orderId}`;
	const showLocalRef = Boolean(
		maropostOrderId &&
			localOrderNumber &&
			maropostOrderId.toLowerCase() !== localOrderNumber.toLowerCase()
	);

	const customerDisplayName = ctx.customerDisplayName.trim() || 'Customer';
	const previousStatus = ctx.previousStatus?.trim() || '';
	const submitterLabel = formatSubmitterLabel(ctx.submitterName, ctx.submitterEmail);
	const requestedCount = ctx.lines.filter((line) => line.isRequested).length;
	const hasUnpricedRequested = ctx.lines.some(
		(line) => line.isRequested && (!Number.isFinite(line.unitPrice) || line.unitPrice <= 0)
	);
	const taxLabel = resolveGrandTotalTaxLabel(ctx.taxAmount);
	const formattedTotal = formatAudTotal(ctx.grandTotal);
	const totalText = `${formattedTotal} AUD${taxLabel ? ` (${taxLabel})` : ''}${hasUnpricedRequested ? ' (preliminary)' : ''}`;
	const itemsSummary = `${ctx.lines.length} item${ctx.lines.length === 1 ? '' : 's'}${
		requestedCount > 0 ? ` (${requestedCount} requested)` : ''
	}`;

	const salesChannel = ctx.salesChannel?.trim() || '';
	const poNumber = ctx.purchaseOrderNumber?.trim() || '';
	const dateRequired = ctx.dateRequired?.trim() || '';
	const shippingOption = ctx.shippingOption?.trim() || '';
	const shippingText = shippingOption
		? typeof ctx.shippingCost === 'number' && Number.isFinite(ctx.shippingCost)
			? `${shippingOption} (${formatAudTotal(ctx.shippingCost)})`
			: shippingOption
		: '';
	const customerInstructions = ctx.customerInstructions?.trim() || '';
	const internalNotes = ctx.internalNotes?.trim() || '';

	const eyebrow =
		ctx.trigger === 'created' ? 'New Order For Review' : 'Status Changed To For Review';
	const subjectOrderNumber = localOrderNumber || primaryOrderNumber;
	const subject = `For Review: ${subjectOrderNumber} — ${customerDisplayName}`;

	const introHtml =
		ctx.trigger === 'created'
			? `A new ${escapeHtml(ctx.orderType.toLowerCase())} <strong>${escapeHtml(primaryOrderNumber)}</strong> for <strong>${escapeHtml(customerDisplayName)}</strong> was submitted by <strong>${escapeHtml(submitterLabel)}</strong> and requires review.`
			: previousStatus
				? `The ${escapeHtml(ctx.orderType.toLowerCase())} <strong>${escapeHtml(primaryOrderNumber)}</strong> for <strong>${escapeHtml(customerDisplayName)}</strong> was moved from <strong>${escapeHtml(previousStatus)}</strong> to <strong>For Review</strong> by <strong>${escapeHtml(submitterLabel)}</strong>.`
				: `The ${escapeHtml(ctx.orderType.toLowerCase())} <strong>${escapeHtml(primaryOrderNumber)}</strong> for <strong>${escapeHtml(customerDisplayName)}</strong> was marked <strong>For Review</strong> by <strong>${escapeHtml(submitterLabel)}</strong>.`;

	const introText =
		ctx.trigger === 'created'
			? `A new ${ctx.orderType.toLowerCase()} ${primaryOrderNumber} for ${customerDisplayName} was submitted by ${submitterLabel} and requires review.`
			: previousStatus
				? `The ${ctx.orderType.toLowerCase()} ${primaryOrderNumber} for ${customerDisplayName} was moved from ${previousStatus} to For Review by ${submitterLabel}.`
				: `The ${ctx.orderType.toLowerCase()} ${primaryOrderNumber} for ${customerDisplayName} was marked For Review by ${submitterLabel}.`;

	const statusDisplayHtml =
		ctx.trigger === 'status_changed' && previousStatus
			? `For Review <span style="font-weight:400;color:#64748b;">(was ${escapeHtml(previousStatus)})</span>`
			: 'For Review';
	const statusDisplayText =
		ctx.trigger === 'status_changed' && previousStatus
			? `For Review (was ${previousStatus})`
			: 'For Review';

	const summaryRows: Array<{ label: string; valueHtml: string; valueText: string }> = [
		{
			label: 'Order / Quote',
			valueHtml: `${escapeHtml(primaryOrderNumber)} (${escapeHtml(ctx.orderType)})`,
			valueText: `${primaryOrderNumber} (${ctx.orderType})`
		},
		...(showLocalRef
			? [
					{
						label: 'Local Reference',
						valueHtml: `<span style="font-family:monospace;color:#475569;">${escapeHtml(localOrderNumber)}</span>`,
						valueText: localOrderNumber
					}
				]
			: []),
		{
			label: 'Customer',
			valueHtml: escapeHtml(customerDisplayName),
			valueText: customerDisplayName
		},
		{
			label: 'Status',
			valueHtml: `<span style="color:#b45309;">${statusDisplayHtml}</span>`,
			valueText: statusDisplayText
		},
		{
			label: ctx.trigger === 'created' ? 'Submitted By' : 'Updated By',
			valueHtml: escapeHtml(submitterLabel),
			valueText: submitterLabel
		},
		...(poNumber
			? [
					{
						label: 'PO Number',
						valueHtml: escapeHtml(poNumber),
						valueText: poNumber
					}
				]
			: []),
		...(dateRequired
			? [
					{
						label: 'Date Required',
						valueHtml: escapeHtml(dateRequired),
						valueText: dateRequired
					}
				]
			: []),
		...(salesChannel
			? [
					{
						label: 'Sales Channel',
						valueHtml: escapeHtml(salesChannel),
						valueText: salesChannel
					}
				]
			: []),
		...(shippingText
			? [
					{
						label: 'Shipping',
						valueHtml: escapeHtml(shippingText),
						valueText: shippingText
					}
				]
			: []),
		{
			label: 'Line Items',
			valueHtml: escapeHtml(itemsSummary),
			valueText: itemsSummary
		},
		{
			label: 'Grand Total',
			valueHtml: `<strong>${escapeHtml(totalText)}</strong>`,
			valueText: totalText
		}
	];

	const summaryHtmlRows = summaryRows.map((row, idx) => {
		const border = idx < summaryRows.length - 1 ? 'border-bottom:1px solid #e2e8f0;' : '';
		return [
			`          <tr style="${border}">`,
			`            <td style="padding:10px 14px;font-size:13px;color:#64748b;width:36%;vertical-align:top;">${escapeHtml(row.label)}</td>`,
			`            <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#0f172a;vertical-align:top;">${row.valueHtml}</td>`,
			'          </tr>'
		].join('\n');
	});

	const lineItemHtmlRows = ctx.lines.map((line, idx) => {
		const sku = line.sku.trim() || '—';
		const name = line.name.trim() || 'Unnamed item';
		const lineNote = line.lineNote?.trim() || '';
		const unpriced = line.isRequested && (!Number.isFinite(line.unitPrice) || line.unitPrice <= 0);
		const unitPriceText = unpriced ? 'TBD' : formatAudTotal(line.unitPrice);
		const lineTotalText = unpriced ? 'TBD' : formatAudTotal(line.lineTotal);
		const border = idx < ctx.lines.length - 1 ? 'border-bottom:1px solid #e2e8f0;' : '';

		return [
			`            <tr style="${border}">`,
			`              <td style="padding:10px 12px;font-size:12px;font-family:monospace;color:#334155;vertical-align:top;white-space:nowrap;">${escapeHtml(sku)}</td>`,
			'              <td style="padding:10px 12px;font-size:13px;color:#0f172a;vertical-align:top;">',
			`                <div style="font-weight:500;">${escapeHtml(name)}${
				line.isRequested
					? ' <span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:9999px;background-color:#fef3c7;color:#92400e;font-size:11px;font-weight:600;vertical-align:middle;">Requested</span>'
					: ''
			}</div>`,
			...(lineNote
				? [
						`                <div style="margin-top:3px;font-size:12px;color:#64748b;">Note: ${escapeHtml(lineNote)}</div>`
					]
				: []),
			'              </td>',
			`              <td style="padding:10px 12px;font-size:13px;color:#0f172a;text-align:right;vertical-align:top;white-space:nowrap;">${escapeHtml(formatQty(line.qty))}</td>`,
			`              <td style="padding:10px 12px;font-size:13px;color:${unpriced ? '#b45309' : '#0f172a'};font-weight:${unpriced ? '600' : '400'};text-align:right;vertical-align:top;white-space:nowrap;">${escapeHtml(unitPriceText)}</td>`,
			`              <td style="padding:10px 12px;font-size:13px;font-weight:600;color:${unpriced ? '#b45309' : '#0f172a'};text-align:right;vertical-align:top;white-space:nowrap;">${escapeHtml(lineTotalText)}</td>`,
			'            </tr>'
		].join('\n');
	});

	const requestedCalloutHtml =
		requestedCount > 0
			? [
					'      <div style="margin:0 0 20px;padding:12px 14px;background-color:#fffbeb;border:1px solid #fcd34d;border-radius:8px;font-size:13px;line-height:1.5;color:#92400e;">',
					`        <strong>Action needed:</strong> This order includes <strong>${requestedCount}</strong> &ldquo;Will be requested&rdquo; non-catalog item${requestedCount === 1 ? '' : 's'} requiring pricing and/or Maropost product creation before finalizing.`,
					'      </div>'
				]
			: [];

	const notesHtmlSections: string[] = [];
	if (internalNotes) {
		notesHtmlSections.push(
			[
				'      <div style="margin:0 0 16px;padding:12px 14px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">',
				'        <p style="margin:0 0 4px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#475569;">Internal Notes</p>',
				`        <p style="margin:0;font-size:13px;line-height:1.5;color:#1e293b;">${escapeHtmlWithBreaks(internalNotes)}</p>`,
				'      </div>'
			].join('\n')
		);
	}
	if (customerInstructions) {
		notesHtmlSections.push(
			[
				'      <div style="margin:0 0 20px;padding:12px 14px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">',
				'        <p style="margin:0 0 4px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#475569;">Customer Instructions</p>',
				`        <p style="margin:0;font-size:13px;line-height:1.5;color:#1e293b;">${escapeHtmlWithBreaks(customerInstructions)}</p>`,
				'      </div>'
			].join('\n')
		);
	}

	const brandBarHtml = renderEmailBrandBarDiv(ctx.companyBranding);

	const html = [
		'<!DOCTYPE html>',
		'<html lang="en">',
		'<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>',
		'<body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,sans-serif;color:#0f172a;">',
		'  <div style="max-width:680px;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">',
		...(brandBarHtml ? [brandBarHtml] : []),
		'    <div style="background-color:#b45309;padding:20px 24px;color:#ffffff;">',
		`      <p style="margin:0;font-size:12px;font-weight:600;letter-spacing:0.05em;text-transform:uppercase;color:#fde68a;">${escapeHtml(eyebrow)}</p>`,
		`      <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;color:#ffffff;">${escapeHtml(primaryOrderNumber)} is ready for review</h1>`,
		'    </div>',
		'    <div style="padding:24px;">',
		`      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;">${introHtml}</p>`,
		...requestedCalloutHtml,
		'      <table role="presentation" style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:20px;">',
		'        <tbody>',
		...summaryHtmlRows,
		'        </tbody>',
		'      </table>',
		...(ctx.lines.length > 0
			? [
					'      <h2 style="margin:0 0 10px;font-size:14px;font-weight:700;color:#0f172a;">Line Items</h2>',
					'      <table role="presentation" style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:20px;">',
					'        <thead>',
					'          <tr style="background-color:#f8fafc;border-bottom:1px solid #e2e8f0;">',
					'            <th style="padding:9px 12px;font-size:12px;font-weight:600;text-align:left;color:#475569;">SKU</th>',
					'            <th style="padding:9px 12px;font-size:12px;font-weight:600;text-align:left;color:#475569;">Product</th>',
					'            <th style="padding:9px 12px;font-size:12px;font-weight:600;text-align:right;color:#475569;">Qty</th>',
					'            <th style="padding:9px 12px;font-size:12px;font-weight:600;text-align:right;color:#475569;">Unit Price</th>',
					'            <th style="padding:9px 12px;font-size:12px;font-weight:600;text-align:right;color:#475569;">Line Total</th>',
					'          </tr>',
					'        </thead>',
					'        <tbody>',
					...lineItemHtmlRows,
					'        </tbody>',
					'      </table>'
				]
			: []),
		...notesHtmlSections,
		'      <div style="text-align:left;margin-top:8px;">',
		`        <a href="${escapeHtml(ctx.orderUrl)}" style="display:inline-block;background-color:#b45309;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 20px;border-radius:8px;">Review ${escapeHtml(primaryOrderNumber)}</a>`,
		'      </div>',
		'    </div>',
		'    <div style="padding:14px 24px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">',
		'      Sent automatically by Sales Admin when an order is marked For Review.',
		'    </div>',
		'  </div>',
		'</body>',
		'</html>'
	].join('\n');

	const textLines: string[] = [introText, ''];
	if (requestedCount > 0) {
		textLines.push(
			`ACTION NEEDED: ${requestedCount} "Will be requested" non-catalog item${requestedCount === 1 ? '' : 's'} require pricing / Maropost creation.`,
			''
		);
	}
	for (const row of summaryRows) {
		textLines.push(`${row.label}: ${row.valueText}`);
	}
	if (ctx.lines.length > 0) {
		textLines.push('', 'Line Items:');
		ctx.lines.forEach((line, index) => {
			const sku = line.sku.trim() || '—';
			const name = line.name.trim() || 'Unnamed item';
			const unpriced = line.isRequested && (!Number.isFinite(line.unitPrice) || line.unitPrice <= 0);
			const pricePart = unpriced
				? 'TBD'
				: `${formatAudTotal(line.unitPrice)} ea = ${formatAudTotal(line.lineTotal)}`;
			const requestedTag = line.isRequested ? ' [Requested]' : '';
			const notePart = line.lineNote?.trim() ? ` | Note: ${line.lineNote.trim()}` : '';
			textLines.push(
				`${index + 1}. [${sku}] ${name}${requestedTag} x ${formatQty(line.qty)} — ${pricePart}${notePart}`
			);
		});
	}
	if (internalNotes) {
		textLines.push('', 'Internal Notes:', internalNotes);
	}
	if (customerInstructions) {
		textLines.push('', 'Customer Instructions:', customerInstructions);
	}
	textLines.push('', `Review order: ${ctx.orderUrl}`);

	return {
		subject,
		html,
		text: textLines.join('\n')
	};
}
