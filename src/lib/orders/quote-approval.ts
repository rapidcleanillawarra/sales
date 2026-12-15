import type { CustomerQuotePreviewData } from './customer-quote-email.ts';
import type { QuoteBrochureSnapshot } from './brochures.ts';
import { extractFirstName, resolveGrandTotalTaxLabel, type OrderType } from './constants.ts';
import {
	renderEmailBrandBarTableRow,
	resolveEmailCompanyName,
	type EmailCompanyBranding
} from './email-branding.ts';

export const QUOTE_APPROVAL_EXPIRY_OPTIONS = [7, 14, 30] as const;
export type QuoteApprovalExpiryDays = (typeof QUOTE_APPROVAL_EXPIRY_OPTIONS)[number];
export const DEFAULT_QUOTE_APPROVAL_EXPIRY_DAYS: QuoteApprovalExpiryDays = 14;

export type QuoteResponseAction = 'approve' | 'adjust' | 'cancel';

export type QuoteApprovalState =
	| 'valid'
	| 'already_approved'
	| 'adjustment_requested'
	| 'cancellation_requested'
	| 'revoked'
	| 'expired'
	| 'stale';

export interface OrderQuoteApprovalSummary {
	id: number;
	orderId: number;
	quoteLogId: number | null;
	quoteSnapshotHash: string;
	includedBackorders: boolean;
	sentToEmails: string[];
	sentFromEmail: string;
	sentBy: string | null;
	sentByName: string | null;
	sentByEmail: string;
	expiresAt: string;
	revokedAt: string | null;
	approvedAt: string | null;
	approvedByName: string | null;
	approvedPoNumber: string | null;
	approvalNote: string | null;
	responseAction: QuoteResponseAction | null;
	respondedAt: string | null;
	respondedByName: string | null;
	responseNote: string | null;
	attachedBrochures?: QuoteBrochureSnapshot[];
	createdAt: string;
}

export interface QuoteApprovedRepEmailContext {
	orderId: number;
	orderNumber: string;
	orderType: OrderType;
	customerDisplayName: string;
	approverName: string;
	purchaseOrderNumber?: string | null;
	approvalNote?: string | null;
	approvedAt: string;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	orderUrl: string;
	companyBranding?: EmailCompanyBranding | null;
}

export interface QuoteApprovedCustomerEmailContext {
	orderNumber: string;
	customerDisplayName: string;
	approverName: string;
	purchaseOrderNumber?: string | null;
	approvalNote?: string | null;
	approvedAt: string;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	senderName?: string | null;
	senderEmail?: string | null;
	companyBranding?: EmailCompanyBranding | null;
}

export function normalizeQuoteApprovalExpiryDays(raw: unknown): QuoteApprovalExpiryDays {
	const parsed =
		typeof raw === 'number'
			? raw
			: typeof raw === 'string' && raw.trim()
				? Number.parseInt(raw.trim(), 10)
				: NaN;

	for (const option of QUOTE_APPROVAL_EXPIRY_OPTIONS) {
		if (parsed === option) return option;
	}
	return DEFAULT_QUOTE_APPROVAL_EXPIRY_DAYS;
}

export function computeQuoteApprovalExpiryIso(
	expiryDays: QuoteApprovalExpiryDays,
	fromDate: Date = new Date()
): string {
	return new Date(fromDate.getTime() + expiryDays * 24 * 60 * 60 * 1000).toISOString();
}

function getWebCrypto(): Crypto {
	const cryptoImpl = globalThis.crypto;
	if (!cryptoImpl || typeof cryptoImpl.getRandomValues !== 'function' || !cryptoImpl.subtle) {
		throw new Error('Web Crypto API is unavailable in this runtime.');
	}
	return cryptoImpl;
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 1) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function sha256Hex(value: string): Promise<string> {
	const bytes = new TextEncoder().encode(value);
	const digest = await getWebCrypto().subtle.digest('SHA-256', bytes);
	const view = new Uint8Array(digest);
	let hex = '';
	for (let i = 0; i < view.length; i += 1) {
		hex += view[i].toString(16).padStart(2, '0');
	}
	return hex;
}

export async function hashQuoteApprovalToken(rawToken: string): Promise<string> {
	const normalized = rawToken.trim();
	if (!normalized) return '';
	return sha256Hex(normalized);
}

export async function generateQuoteApprovalToken(): Promise<{
	rawToken: string;
	tokenHash: string;
}> {
	const bytes = new Uint8Array(32);
	getWebCrypto().getRandomValues(bytes);
	const rawToken = toBase64Url(bytes);
	const tokenHash = await hashQuoteApprovalToken(rawToken);
	return { rawToken, tokenHash };
}

function roundSnapshotNumber(value: number): number {
	const numeric = Number(value);
	if (!Number.isFinite(numeric)) return 0;
	return Math.round(numeric * 10000) / 10000;
}

export type QuoteSnapshotSource = Pick<
	CustomerQuotePreviewData,
	| 'orderType'
	| 'taxInclusive'
	| 'taxRate'
	| 'shippingOption'
	| 'shippingCost'
	| 'productSubtotal'
	| 'discountSubtotal'
	| 'surchargeAmount'
	| 'taxAmount'
	| 'grandTotal'
	| 'lines'
	| 'backorders'
>;

export async function computeQuoteSnapshotHash(
	preview: QuoteSnapshotSource,
	includeBackorders: boolean
): Promise<string> {
	const canonicalPayload = {
		orderType: preview.orderType,
		taxInclusive: Boolean(preview.taxInclusive),
		taxRate: roundSnapshotNumber(preview.taxRate),
		shippingOption: preview.shippingOption?.trim() || null,
		shippingCost: roundSnapshotNumber(preview.shippingCost),
		productSubtotal: roundSnapshotNumber(preview.productSubtotal),
		discountSubtotal: roundSnapshotNumber(preview.discountSubtotal),
		surchargeAmount: roundSnapshotNumber(preview.surchargeAmount),
		taxAmount: roundSnapshotNumber(preview.taxAmount),
		grandTotal: roundSnapshotNumber(preview.grandTotal),
		lines: preview.lines.map((line) => ({
			sku: line.sku.trim(),
			title: line.title.trim(),
			qty: roundSnapshotNumber(line.qty),
			unitPrice: roundSnapshotNumber(line.unitPrice),
			discountPercent: roundSnapshotNumber(line.discountPercent),
			lineTotal: roundSnapshotNumber(line.lineTotal)
		})),
		includeBackorders: Boolean(includeBackorders),
		backorders: includeBackorders
			? preview.backorders
					.filter((group) => group.lines.length > 0)
					.map((group) => ({
						orderNumber: group.orderNumber.trim(),
						lines: group.lines.map((line) => ({
							sku: line.sku.trim(),
							title: line.title.trim(),
							qty: roundSnapshotNumber(line.qty),
							unitPrice: roundSnapshotNumber(line.unitPrice),
							lineTotal: roundSnapshotNumber(line.lineTotal)
						}))
					}))
			: []
	};

	return sha256Hex(JSON.stringify(canonicalPayload));
}

export function evaluateQuoteApprovalState(params: {
	approval: {
		approvedAt?: string | null;
		responseAction?: QuoteResponseAction | string | null;
		respondedAt?: string | null;
		revokedAt?: string | null;
		expiresAt: string;
		quoteSnapshotHash: string;
	};
	currentOrderStatus?: string | null;
	currentSnapshotHash: string;
	now?: Date;
}): QuoteApprovalState {
	const { approval, currentOrderStatus, currentSnapshotHash, now = new Date() } = params;
	const normalizedAction = approval.responseAction?.trim().toLowerCase() ?? null;

	if (normalizedAction === 'approve' || approval.approvedAt) {
		return 'already_approved';
	}
	if (normalizedAction === 'adjust') {
		return 'adjustment_requested';
	}
	if (normalizedAction === 'cancel') {
		return 'cancellation_requested';
	}
	if (approval.revokedAt) {
		return 'revoked';
	}
	if (currentOrderStatus?.trim() === 'Cancelled') {
		return 'revoked';
	}

	const expiresAtMs = Date.parse(approval.expiresAt);
	if (!Number.isFinite(expiresAtMs) || now.getTime() >= expiresAtMs) {
		return 'expired';
	}

	if (approval.quoteSnapshotHash !== currentSnapshotHash) {
		return 'stale';
	}

	return 'valid';
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function formatMultilineHtml(value: string): string {
	return escapeHtml(value).replace(/\r\n|\r|\n/g, '<br />');
}

function formatCurrency(value: number): string {
	const numeric = Number.isFinite(value) ? value : 0;
	return `$${numeric.toLocaleString('en-AU', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	})}`;
}

export function formatSydneyDateTime(iso: string | null | undefined): string {
	if (!iso?.trim()) return '';
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso.trim();
	return parsed.toLocaleString('en-AU', {
		day: '2-digit',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		timeZone: 'Australia/Sydney'
	});
}

export function buildQuoteApprovedRepEmail(ctx: QuoteApprovedRepEmailContext): {
	subject: string;
	html: string;
	text: string;
} {
	const cleanOrderNumber = ctx.orderNumber.trim() || `#${ctx.orderId}`;
	const subject = `Quote Approved: ${cleanOrderNumber} — ${ctx.customerDisplayName}`;
	const taxLabel = resolveGrandTotalTaxLabel(ctx.taxAmount);
	const approvedDisplay = formatSydneyDateTime(ctx.approvedAt);
	const po = ctx.purchaseOrderNumber?.trim() || '';
	const note = ctx.approvalNote?.trim() || '';
	const totalFormatted = taxLabel
		? `${formatCurrency(ctx.grandTotal)} AUD (${taxLabel})`
		: `${formatCurrency(ctx.grandTotal)} AUD`;
	const brandBarHtml = renderEmailBrandBarTableRow(ctx.companyBranding, { padding: '16px 24px' });

	const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f8fafc;padding:24px 12px;">
<tr>
<td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
${brandBarHtml}
<tr>
<td style="background-color:#047857;padding:20px 24px;color:#ffffff;">
<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#a7f3d0;font-weight:700;">Customer Approval Received</div>
<h1 style="margin:6px 0 0 0;font-size:20px;line-height:1.3;font-weight:700;color:#ffffff;">${escapeHtml(cleanOrderNumber)} Approved</h1>
<div style="margin-top:4px;font-size:13px;color:#d1fae5;">${escapeHtml(ctx.customerDisplayName)}</div>
</td>
</tr>
<tr>
<td style="padding:24px;">
<p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#1e293b;">
<strong>${escapeHtml(ctx.approverName)}</strong> approved Quote <strong>${escapeHtml(cleanOrderNumber)}</strong> online. The local status has been updated to <strong>Approved</strong> and is ready for you to review and create in Maropost.
</p>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 16px;border-collapse:separate;">
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Quote / Order #</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(cleanOrderNumber)} (${escapeHtml(ctx.orderType)})</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Approved By</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(ctx.approverName)}</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Approved At</td>
<td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(approvedDisplay)}</td>
</tr>
${
	po
		? `<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Customer PO #</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(po)}</td>
</tr>`
		: ''
}
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Grand Total</td>
<td style="padding:6px 0;font-size:13px;font-weight:700;color:#047857;">${escapeHtml(totalFormatted)}</td>
</tr>
</table>
${
	note
		? `<div style="margin-top:16px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;padding:12px 14px;">
<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:4px;">Customer Note</div>
<div style="font-size:13px;line-height:1.5;color:#1e293b;">${formatMultilineHtml(note)}</div>
</div>`
		: ''
}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:22px;">
<tr>
<td style="border-radius:8px;background-color:#047857;">
<a href="${escapeHtml(ctx.orderUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View Order &amp; Push to Maropost</a>
</td>
</tr>
</table>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;

	const textLines = [
		`Customer Approval Received — ${cleanOrderNumber}`,
		`Customer: ${ctx.customerDisplayName}`,
		`Approved By: ${ctx.approverName}`,
		`Approved At: ${approvedDisplay}`,
		...(po ? [`Customer PO #: ${po}`] : []),
		`Grand Total: ${totalFormatted}`,
		...(note ? ['', 'Customer Note:', note] : []),
		'',
		'Local order status is now Approved and ready to review and push to Maropost.',
		`View Order: ${ctx.orderUrl}`
	];

	return {
		subject,
		html,
		text: textLines.join('\n')
	};
}

export function buildQuoteApprovedCustomerEmail(ctx: QuoteApprovedCustomerEmailContext): {
	subject: string;
	html: string;
	text: string;
} {
	const cleanOrderNumber = ctx.orderNumber.trim() || 'Quote';
	const companyName = resolveEmailCompanyName(ctx.companyBranding?.companyName);
	const brandBarHtml = renderEmailBrandBarTableRow(ctx.companyBranding, { padding: '16px 24px' });
	const subject = `Quote Approved: ${cleanOrderNumber} — ${companyName}`;
	const taxLabel = resolveGrandTotalTaxLabel(ctx.taxAmount);
	const approvedDisplay = formatSydneyDateTime(ctx.approvedAt);
	const po = ctx.purchaseOrderNumber?.trim() || '';
	const note = ctx.approvalNote?.trim() || '';
	const totalFormatted = taxLabel
		? `${formatCurrency(ctx.grandTotal)} AUD (${taxLabel})`
		: `${formatCurrency(ctx.grandTotal)} AUD`;
	const greetingName = extractFirstName(ctx.approverName) || 'there';
	const senderDisplay = ctx.senderName?.trim() || `${companyName} Sales Team`;
	const senderEmail = ctx.senderEmail?.trim() || null;

	const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f8fafc;padding:24px 12px;">
<tr>
<td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
${brandBarHtml}
<tr>
<td style="background-color:#047857;padding:20px 24px;color:#ffffff;">
<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#a7f3d0;font-weight:700;">${escapeHtml(companyName)}</div>
<h1 style="margin:6px 0 0 0;font-size:20px;line-height:1.3;font-weight:700;color:#ffffff;">Quote Approval Confirmed</h1>
<div style="margin-top:4px;font-size:13px;color:#d1fae5;">Quote ${escapeHtml(cleanOrderNumber)} · ${escapeHtml(ctx.customerDisplayName)}</div>
</td>
</tr>
<tr>
<td style="padding:24px;">
<p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#1e293b;">
Hi ${escapeHtml(greetingName)},
</p>
<p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#334155;">
Thank you for confirming your approval for Quote <strong>${escapeHtml(cleanOrderNumber)}</strong>. Our team has been notified and will begin processing your order shortly.
</p>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 16px;border-collapse:separate;">
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Quote Reference</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(cleanOrderNumber)}</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Approved By</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(ctx.approverName)}</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Confirmed At</td>
<td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(approvedDisplay)}</td>
</tr>
${
	po
		? `<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Purchase Order #</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(po)}</td>
</tr>`
		: ''
}
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Quote Total</td>
<td style="padding:6px 0;font-size:13px;font-weight:700;color:#047857;">${escapeHtml(totalFormatted)}</td>
</tr>
</table>
${
	note
		? `<div style="margin-top:16px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;padding:12px 14px;">
<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:4px;">Your Notes</div>
<div style="font-size:13px;line-height:1.5;color:#1e293b;">${formatMultilineHtml(note)}</div>
</div>`
		: ''
}
<div style="margin-top:22px;padding-top:16px;border-top:1px solid #e2e8f0;">
<p style="margin:0;font-size:13px;line-height:1.5;color:#1e293b;">
Kind regards,<br />
<strong>${escapeHtml(senderDisplay)}</strong><br />
<span style="color:#64748b;">${escapeHtml(companyName)}${senderEmail ? ` · ${escapeHtml(senderEmail)}` : ''}</span>
</p>
</div>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;

	const textLines = [
		`Quote Approval Confirmed — ${cleanOrderNumber}`,
		'',
		`Hi ${greetingName},`,
		'',
		`Thank you for confirming your approval for Quote ${cleanOrderNumber}. Our team has been notified and will begin processing your order shortly.`,
		'',
		`Quote Reference: ${cleanOrderNumber}`,
		`Approved By: ${ctx.approverName}`,
		`Confirmed At: ${approvedDisplay}`,
		...(po ? [`Purchase Order #: ${po}`] : []),
		`Quote Total: ${totalFormatted}`,
		...(note ? ['', 'Your Notes:', note] : []),
		'',
		'Kind regards,',
		senderDisplay,
		`${companyName}${senderEmail ? ` (${senderEmail})` : ''}`
	];

	return {
		subject,
		html,
		text: textLines.join('\n')
	};
}

export interface QuoteAdjustmentRepEmailContext {
	orderId: number;
	orderNumber: string;
	orderType: string;
	customerDisplayName: string;
	responderName: string;
	adjustmentDetails: string;
	respondedAt: string;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	orderUrl: string;
	companyBranding?: EmailCompanyBranding | null;
}

export interface QuoteAdjustmentCustomerEmailContext {
	orderNumber: string;
	customerDisplayName: string;
	responderName: string;
	adjustmentDetails: string;
	respondedAt: string;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	senderName?: string | null;
	senderEmail?: string | null;
	companyBranding?: EmailCompanyBranding | null;
}

export interface QuoteCancellationRepEmailContext {
	orderId: number;
	orderNumber: string;
	orderType: string;
	customerDisplayName: string;
	responderName: string;
	cancellationReason: string;
	respondedAt: string;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	orderUrl: string;
	companyBranding?: EmailCompanyBranding | null;
}

export interface QuoteCancellationCustomerEmailContext {
	orderNumber: string;
	customerDisplayName: string;
	responderName: string;
	cancellationReason: string;
	respondedAt: string;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	senderName?: string | null;
	senderEmail?: string | null;
	companyBranding?: EmailCompanyBranding | null;
}

function renderQuoteResponseRepEmail(params: {
	orderId: number;
	orderNumber: string;
	orderType: string;
	customerDisplayName: string;
	responderName: string;
	respondedAt: string;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	orderUrl: string;
	noteLabel: string;
	noteBody: string;
	subjectPrefix: string;
	eyebrow: string;
	headingSuffix: string;
	introHtml: string;
	introText: string;
	ctaLabel: string;
	headerBg: string;
	eyebrowColor: string;
	subColor: string;
	accentColor: string;
	noteBorderColor: string;
	noteBgColor: string;
	companyBranding?: EmailCompanyBranding | null;
}): { subject: string; html: string; text: string } {
	const cleanOrderNumber = params.orderNumber.trim() || `#${params.orderId}`;
	const brandBarHtml = renderEmailBrandBarTableRow(params.companyBranding, { padding: '16px 24px' });
	const subject = `${params.subjectPrefix}: ${cleanOrderNumber} — ${params.customerDisplayName}`;
	const taxLabel = resolveGrandTotalTaxLabel(params.taxAmount);
	const respondedDisplay = formatSydneyDateTime(params.respondedAt);
	const note = params.noteBody.trim();
	const totalFormatted = taxLabel
		? `${formatCurrency(params.grandTotal)} AUD (${taxLabel})`
		: `${formatCurrency(params.grandTotal)} AUD`;

	const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f8fafc;padding:24px 12px;">
<tr>
<td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
${brandBarHtml}
<tr>
<td style="background-color:${params.headerBg};padding:20px 24px;color:#ffffff;">
<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:${params.eyebrowColor};font-weight:700;">${escapeHtml(params.eyebrow)}</div>
<h1 style="margin:6px 0 0 0;font-size:20px;line-height:1.3;font-weight:700;color:#ffffff;">${escapeHtml(cleanOrderNumber)} ${escapeHtml(params.headingSuffix)}</h1>
<div style="margin-top:4px;font-size:13px;color:${params.subColor};">${escapeHtml(params.customerDisplayName)}</div>
</td>
</tr>
<tr>
<td style="padding:24px;">
<p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#1e293b;">
${params.introHtml}
</p>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 16px;border-collapse:separate;">
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Quote / Order #</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(cleanOrderNumber)} (${escapeHtml(params.orderType)})</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Submitted By</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(params.responderName)}</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Submitted At</td>
<td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(respondedDisplay)}</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Grand Total</td>
<td style="padding:6px 0;font-size:13px;font-weight:700;color:${params.accentColor};">${escapeHtml(totalFormatted)}</td>
</tr>
</table>
<div style="margin-top:16px;border:1px solid ${params.noteBorderColor};background:${params.noteBgColor};border-radius:8px;padding:12px 14px;">
<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${params.accentColor};margin-bottom:4px;">${escapeHtml(params.noteLabel)}</div>
<div style="font-size:13px;line-height:1.5;color:#1e293b;">${formatMultilineHtml(note)}</div>
</div>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:22px;">
<tr>
<td style="border-radius:8px;background-color:${params.accentColor};">
<a href="${escapeHtml(params.orderUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeHtml(params.ctaLabel)}</a>
</td>
</tr>
</table>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;

	const textLines = [
		`${params.eyebrow} — ${cleanOrderNumber}`,
		`Customer: ${params.customerDisplayName}`,
		`Submitted By: ${params.responderName}`,
		`Submitted At: ${respondedDisplay}`,
		`Grand Total: ${totalFormatted}`,
		'',
		`${params.noteLabel}:`,
		note,
		'',
		params.introText,
		`View Order: ${params.orderUrl}`
	];

	return {
		subject,
		html,
		text: textLines.join('\n')
	};
}

function renderQuoteResponseCustomerEmail(params: {
	orderNumber: string;
	responderName: string;
	respondedAt: string;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	senderName?: string | null;
	senderEmail?: string | null;
	subjectPrefix: string;
	eyebrow: string;
	headingPrefix: string;
	bodyParagraph: string;
	noteLabel: string;
	noteBody: string;
	headerBg: string;
	eyebrowColor: string;
	subColor: string;
	accentColor: string;
	companyBranding?: EmailCompanyBranding | null;
}): { subject: string; html: string; text: string } {
	const cleanOrderNumber = params.orderNumber.trim();
	const companyName = resolveEmailCompanyName(params.companyBranding?.companyName);
	const brandBarHtml = renderEmailBrandBarTableRow(params.companyBranding, { padding: '16px 24px' });
	const subject = `${params.subjectPrefix}: ${cleanOrderNumber} — ${companyName}`;
	const taxLabel = resolveGrandTotalTaxLabel(params.taxAmount);
	const respondedDisplay = formatSydneyDateTime(params.respondedAt);
	const note = params.noteBody.trim();
	const greetingName = extractFirstName(params.responderName) || 'there';
	const senderDisplay = params.senderName?.trim() || `${companyName} Sales`;
	const senderEmail = params.senderEmail?.trim() || '';
	const totalFormatted = taxLabel
		? `${formatCurrency(params.grandTotal)} AUD (${taxLabel})`
		: `${formatCurrency(params.grandTotal)} AUD`;

	const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f8fafc;padding:24px 12px;">
<tr>
<td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
${brandBarHtml}
<tr>
<td style="background-color:${params.headerBg};padding:20px 24px;color:#ffffff;">
<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:${params.eyebrowColor};font-weight:700;">${escapeHtml(companyName)}</div>
<h1 style="margin:6px 0 0 0;font-size:20px;line-height:1.3;font-weight:700;color:#ffffff;">${escapeHtml(params.headingPrefix)} — ${escapeHtml(cleanOrderNumber)}</h1>
<div style="margin-top:4px;font-size:13px;color:${params.subColor};">${escapeHtml(params.eyebrow)}</div>
</td>
</tr>
<tr>
<td style="padding:24px;">
<p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#1e293b;">Hi ${escapeHtml(greetingName)},</p>
<p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#1e293b;">
${escapeHtml(params.bodyParagraph)}
</p>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 16px;border-collapse:separate;">
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Quote Reference</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(cleanOrderNumber)}</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Submitted By</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(params.responderName)}</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Submitted At</td>
<td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(respondedDisplay)}</td>
</tr>
<tr>
<td style="padding:6px 0;font-size:12px;color:#64748b;">Quote Total</td>
<td style="padding:6px 0;font-size:13px;font-weight:700;color:${params.accentColor};">${escapeHtml(totalFormatted)}</td>
</tr>
</table>
<div style="margin-top:16px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;padding:12px 14px;">
<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:4px;">${escapeHtml(params.noteLabel)}</div>
<div style="font-size:13px;line-height:1.5;color:#1e293b;">${formatMultilineHtml(note)}</div>
</div>
<div style="margin-top:22px;padding-top:16px;border-top:1px solid #e2e8f0;">
<p style="margin:0;font-size:13px;line-height:1.5;color:#1e293b;">
Kind regards,<br />
<strong>${escapeHtml(senderDisplay)}</strong><br />
<span style="color:#64748b;">${escapeHtml(companyName)}${senderEmail ? ` · ${escapeHtml(senderEmail)}` : ''}</span>
</p>
</div>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;

	const textLines = [
		`${params.headingPrefix} — ${cleanOrderNumber}`,
		'',
		`Hi ${greetingName},`,
		'',
		params.bodyParagraph,
		'',
		`Quote Reference: ${cleanOrderNumber}`,
		`Submitted By: ${params.responderName}`,
		`Submitted At: ${respondedDisplay}`,
		`Quote Total: ${totalFormatted}`,
		'',
		`${params.noteLabel}:`,
		note,
		'',
		'Kind regards,',
		senderDisplay,
		`${companyName}${senderEmail ? ` (${senderEmail})` : ''}`
	];

	return {
		subject,
		html,
		text: textLines.join('\n')
	};
}

export function buildQuoteAdjustmentRepEmail(ctx: QuoteAdjustmentRepEmailContext): {
	subject: string;
	html: string;
	text: string;
} {
	const cleanOrderNumber = ctx.orderNumber.trim() || `#${ctx.orderId}`;
	return renderQuoteResponseRepEmail({
		...ctx,
		noteLabel: 'Requested Adjustments',
		noteBody: ctx.adjustmentDetails,
		subjectPrefix: 'Adjustment Requested',
		eyebrow: 'Customer Adjustment Request',
		headingSuffix: 'Adjustment Requested',
		introHtml: `<strong>${escapeHtml(ctx.responderName)}</strong> requested an adjustment on Quote <strong>${escapeHtml(cleanOrderNumber)}</strong>. The quote status remains unchanged so you can review their request, update the quote, and send a revised quote.`,
		introText: 'The quote status remains unchanged. Review the requested changes, update the quote, and send a revised quote.',
		ctaLabel: 'Review & Update Quote',
		headerBg: '#b45309',
		eyebrowColor: '#fde68a',
		subColor: '#fef3c7',
		accentColor: '#b45309',
		noteBorderColor: '#fcd34d',
		noteBgColor: '#fffbeb'
	});
}

export function buildQuoteAdjustmentCustomerEmail(ctx: QuoteAdjustmentCustomerEmailContext): {
	subject: string;
	html: string;
	text: string;
} {
	const cleanOrderNumber = ctx.orderNumber.trim();
	return renderQuoteResponseCustomerEmail({
		...ctx,
		noteLabel: 'Requested Adjustments',
		noteBody: ctx.adjustmentDetails,
		subjectPrefix: 'Adjustment Request Received',
		eyebrow: 'We are reviewing your requested changes',
		headingPrefix: 'Quote Adjustment Request Received',
		bodyParagraph: `Thank you for your feedback on Quote ${cleanOrderNumber}. Our sales team has received your adjustment request and will send you an updated quote shortly.`,
		headerBg: '#b45309',
		eyebrowColor: '#fde68a',
		subColor: '#fef3c7',
		accentColor: '#b45309'
	});
}

export function buildQuoteCancellationRepEmail(ctx: QuoteCancellationRepEmailContext): {
	subject: string;
	html: string;
	text: string;
} {
	const cleanOrderNumber = ctx.orderNumber.trim() || `#${ctx.orderId}`;
	return renderQuoteResponseRepEmail({
		...ctx,
		noteLabel: 'Cancellation Reason',
		noteBody: ctx.cancellationReason,
		subjectPrefix: 'Quote Cancellation Requested',
		eyebrow: 'Customer Cancellation Request',
		headingSuffix: 'Cancellation Requested',
		introHtml: `<strong>${escapeHtml(ctx.responderName)}</strong> submitted a cancellation request for Quote <strong>${escapeHtml(cleanOrderNumber)}</strong>. The order status was <strong>not</strong> automatically changed to Cancelled — please review the reason below and cancel the quote manually if appropriate.`,
		introText: 'Note: The order status was NOT automatically changed. Review the cancellation reason and cancel manually if confirmed.',
		ctaLabel: 'Review Quote & Status',
		headerBg: '#b91c1c',
		eyebrowColor: '#fecaca',
		subColor: '#fee2e2',
		accentColor: '#b91c1c',
		noteBorderColor: '#fca5a5',
		noteBgColor: '#fef2f2'
	});
}

export function buildQuoteCancellationCustomerEmail(ctx: QuoteCancellationCustomerEmailContext): {
	subject: string;
	html: string;
	text: string;
} {
	const cleanOrderNumber = ctx.orderNumber.trim();
	return renderQuoteResponseCustomerEmail({
		...ctx,
		noteLabel: 'Cancellation Reason',
		noteBody: ctx.cancellationReason,
		subjectPrefix: 'Quote Cancellation Request Received',
		eyebrow: 'Your cancellation request has been sent to our sales team',
		headingPrefix: 'Quote Cancellation Request Received',
		bodyParagraph: `We have received your cancellation request for Quote ${cleanOrderNumber}. Our sales team has been notified and will process your request or follow up if anything further is needed.`,
		headerBg: '#b91c1c',
		eyebrowColor: '#fecaca',
		subColor: '#fee2e2',
		accentColor: '#b91c1c'
	});
}
