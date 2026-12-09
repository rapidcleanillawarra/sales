import type { CustomerQuotePreviewData } from './customer-quote-email.ts';
import type { OrderType } from './constants.ts';

export const QUOTE_APPROVAL_EXPIRY_OPTIONS = [7, 14, 30] as const;
export type QuoteApprovalExpiryDays = (typeof QUOTE_APPROVAL_EXPIRY_OPTIONS)[number];
export const DEFAULT_QUOTE_APPROVAL_EXPIRY_DAYS: QuoteApprovalExpiryDays = 14;

export type QuoteApprovalState =
	| 'valid'
	| 'already_approved'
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
	taxInclusive: boolean;
	orderUrl: string;
}

export interface QuoteApprovedCustomerEmailContext {
	orderNumber: string;
	customerDisplayName: string;
	approverName: string;
	purchaseOrderNumber?: string | null;
	approvalNote?: string | null;
	approvedAt: string;
	grandTotal: number;
	taxInclusive: boolean;
	senderName?: string | null;
	senderEmail?: string | null;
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
		revokedAt?: string | null;
		expiresAt: string;
		quoteSnapshotHash: string;
	};
	currentOrderStatus?: string | null;
	currentSnapshotHash: string;
	now?: Date;
}): QuoteApprovalState {
	const { approval, currentOrderStatus, currentSnapshotHash, now = new Date() } = params;

	if (approval.approvedAt) {
		return 'already_approved';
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
	const taxLabel = ctx.taxInclusive ? 'incl. GST' : 'excl. GST';
	const approvedDisplay = formatSydneyDateTime(ctx.approvedAt);
	const po = ctx.purchaseOrderNumber?.trim() || '';
	const note = ctx.approvalNote?.trim() || '';
	const totalFormatted = `${formatCurrency(ctx.grandTotal)} AUD (${taxLabel})`;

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
	const subject = `Quote Approved: ${cleanOrderNumber} — Rapid Clean Illawarra`;
	const taxLabel = ctx.taxInclusive ? 'incl. GST' : 'excl. GST';
	const approvedDisplay = formatSydneyDateTime(ctx.approvedAt);
	const po = ctx.purchaseOrderNumber?.trim() || '';
	const note = ctx.approvalNote?.trim() || '';
	const totalFormatted = `${formatCurrency(ctx.grandTotal)} AUD (${taxLabel})`;
	const senderDisplay = ctx.senderName?.trim() || 'Rapid Clean Illawarra Sales Team';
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
<tr>
<td style="background-color:#047857;padding:20px 24px;color:#ffffff;">
<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#a7f3d0;font-weight:700;">Rapid Clean Illawarra</div>
<h1 style="margin:6px 0 0 0;font-size:20px;line-height:1.3;font-weight:700;color:#ffffff;">Quote Approval Confirmed</h1>
<div style="margin-top:4px;font-size:13px;color:#d1fae5;">Quote ${escapeHtml(cleanOrderNumber)} · ${escapeHtml(ctx.customerDisplayName)}</div>
</td>
</tr>
<tr>
<td style="padding:24px;">
<p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#1e293b;">
Hi ${escapeHtml(ctx.approverName)},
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
<span style="color:#64748b;">Rapid Clean Illawarra${senderEmail ? ` · ${escapeHtml(senderEmail)}` : ''}</span>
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
		`Hi ${ctx.approverName},`,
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
		`Rapid Clean Illawarra${senderEmail ? ` (${senderEmail})` : ''}`
	];

	return {
		subject,
		html,
		text: textLines.join('\n')
	};
}
