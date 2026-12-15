import type { AppRole } from '#lib/auth/rbac.ts';
import {
	getOrderDisplayNumber,
	resolveGrandTotalTaxLabel,
	type OrderStatus,
	type OrderType
} from './constants.ts';
import { renderEmailBrandBarDiv, type EmailCompanyBranding } from './email-branding.ts';

export type UnderReviewSubmitIntent = 'default' | 'save_draft' | 'quote_ready' | 'cancel';

export interface UnderReviewSubmissionResolution {
	effectiveStatus: OrderStatus;
	mode: 'standard' | 'save_draft' | 'quote_ready' | 'cancel';
	shouldNotifyQuoteReady: boolean;
	requiresResolvedRequestedLines: boolean;
}

export interface QuoteReadyEmailContext {
	orderId: number;
	orderNumber: string;
	maropostOrderId?: string | null;
	orderType: OrderType;
	customerDisplayName: string;
	recipientName: string | null;
	recipientEmail: string;
	reviewerName: string | null;
	reviewerEmail: string | null;
	lineCount: number;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	orderUrl: string;
	companyBranding?: EmailCompanyBranding | null;
}

export function normalizeUnderReviewSubmitIntent(raw: unknown): UnderReviewSubmitIntent {
	if (typeof raw !== 'string') return 'default';
	const trimmed = raw.trim();
	if (trimmed === 'save_draft' || trimmed === 'quote_ready' || trimmed === 'cancel') {
		return trimmed;
	}
	return 'default';
}

export function resolveUnderReviewSubmission(params: {
	role: AppRole | null | undefined;
	existingStatus: string;
	submittedStatus: OrderStatus;
	submitIntent: UnderReviewSubmitIntent;
}): UnderReviewSubmissionResolution {
	if (params.role !== 'superadmin' || params.existingStatus !== 'Under Review') {
		return {
			effectiveStatus: params.submittedStatus,
			mode: 'standard',
			shouldNotifyQuoteReady: false,
			requiresResolvedRequestedLines: false
		};
	}

	if (params.submitIntent === 'cancel' || params.submittedStatus === 'Cancelled') {
		return {
			effectiveStatus: 'Cancelled',
			mode: 'cancel',
			shouldNotifyQuoteReady: false,
			requiresResolvedRequestedLines: false
		};
	}

	if (params.submitIntent === 'save_draft') {
		return {
			effectiveStatus: 'Under Review',
			mode: 'save_draft',
			shouldNotifyQuoteReady: false,
			requiresResolvedRequestedLines: false
		};
	}

	if (
		params.submitIntent === 'quote_ready' ||
		params.submittedStatus === 'Under Review' ||
		params.submittedStatus === 'Quote Ready' ||
		params.submittedStatus === 'Quote'
	) {
		return {
			effectiveStatus: params.submittedStatus === 'Quote' ? 'Quote' : 'Quote Ready',
			mode: 'quote_ready',
			shouldNotifyQuoteReady: true,
			requiresResolvedRequestedLines: true
		};
	}

	return {
		effectiveStatus: params.submittedStatus,
		mode: 'standard',
		shouldNotifyQuoteReady: false,
		requiresResolvedRequestedLines: false
	};
}

export function findUnresolvedRequestedSkus(
	lines: readonly { sku: string }[],
	activeCatalogSkus: Iterable<string>
): string[] {
	const activeSet = new Set<string>();
	for (const sku of activeCatalogSkus) {
		const normalized = sku.trim().toLowerCase();
		if (normalized) {
			activeSet.add(normalized);
		}
	}

	const unresolved: string[] = [];
	const seen = new Set<string>();

	for (const line of lines) {
		const trimmedSku = line.sku.trim();
		const lower = trimmedSku.toLowerCase();
		if (!trimmedSku || activeSet.has(lower) || seen.has(lower)) {
			continue;
		}
		seen.add(lower);
		unresolved.push(trimmedSku);
	}

	return unresolved;
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function formatAudTotal(amount: number): string {
	const safe = Number.isFinite(amount) ? amount : 0;
	const formattedAbs = Math.abs(safe).toLocaleString('en-AU', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	});
	return safe < 0 ? `-$${formattedAbs}` : `$${formattedAbs}`;
}

export function buildQuoteReadyEmail(ctx: QuoteReadyEmailContext): {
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
	const recipientGreeting = ctx.recipientName?.trim()
		? `Hi ${ctx.recipientName.trim()},`
		: 'Hi there,';
	const reviewerLabel =
		ctx.reviewerName?.trim() || ctx.reviewerEmail?.trim() || 'Superadmin';
	const formattedTotal = formatAudTotal(ctx.grandTotal);
	const taxLabel = resolveGrandTotalTaxLabel(ctx.taxAmount);
	const totalDisplay = taxLabel ? `${formattedTotal} AUD (${taxLabel})` : `${formattedTotal} AUD`;
	const itemsLabel = `${ctx.lineCount} item${ctx.lineCount === 1 ? '' : 's'}`;
	const subjectOrderNumber = localOrderNumber || primaryOrderNumber;
	const subject = `Quote Ready: ${subjectOrderNumber} — ${customerDisplayName}`;

	const brandBarHtml = renderEmailBrandBarDiv(ctx.companyBranding);

	const html = [
		'<!DOCTYPE html>',
		'<html lang="en">',
		'<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>',
		'<body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,sans-serif;color:#0f172a;">',
		'  <div style="max-width:600px;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">',
		...(brandBarHtml ? [brandBarHtml] : []),
		'    <div style="background-color:#15803d;padding:20px 24px;color:#ffffff;">',
		`      <p style="margin:0;font-size:12px;font-weight:600;letter-spacing:0.05em;text-transform:uppercase;color:#bbf7d0;">Review Complete</p>`,
		`      <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;color:#ffffff;">${escapeHtml(primaryOrderNumber)} is Quote Ready</h1>`,
		'    </div>',
		'    <div style="padding:24px;">',
		`      <p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#1e293b;">${escapeHtml(recipientGreeting)}</p>`,
		`      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;">Your ${escapeHtml(ctx.orderType.toLowerCase())} <strong>${escapeHtml(primaryOrderNumber)}</strong> for <strong>${escapeHtml(customerDisplayName)}</strong> has been reviewed and updated.</p>`,
		'      <table role="presentation" style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:24px;">',
		'        <tbody>',
		'          <tr style="border-bottom:1px solid #e2e8f0;">',
		'            <td style="padding:10px 14px;font-size:13px;color:#64748b;width:40%;">Order / Quote</td>',
		`            <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(primaryOrderNumber)} (${escapeHtml(ctx.orderType)})</td>`,
		'          </tr>',
		...(showLocalRef
			? [
					'          <tr style="border-bottom:1px solid #e2e8f0;">',
					'            <td style="padding:10px 14px;font-size:13px;color:#64748b;">Local Reference</td>',
					`            <td style="padding:10px 14px;font-size:13px;font-family:monospace;color:#475569;">${escapeHtml(localOrderNumber)}</td>`,
					'          </tr>'
				]
			: []),
		'          <tr style="border-bottom:1px solid #e2e8f0;">',
		'            <td style="padding:10px 14px;font-size:13px;color:#64748b;">Customer</td>',
		`            <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(customerDisplayName)}</td>`,
		'          </tr>',
		'          <tr style="border-bottom:1px solid #e2e8f0;">',
		'            <td style="padding:10px 14px;font-size:13px;color:#64748b;">Status</td>',
		'            <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#0f766e;">Quote Ready</td>',
		'          </tr>',
		'          <tr style="border-bottom:1px solid #e2e8f0;">',
		'            <td style="padding:10px 14px;font-size:13px;color:#64748b;">Line Items</td>',
		`            <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(itemsLabel)}</td>`,
		'          </tr>',
		'          <tr style="border-bottom:1px solid #e2e8f0;">',
		'            <td style="padding:10px 14px;font-size:13px;color:#64748b;">Grand Total</td>',
		`            <td style="padding:10px 14px;font-size:13px;font-weight:700;color:#0f172a;">${escapeHtml(totalDisplay)}</td>`,
		'          </tr>',
		'          <tr>',
		'            <td style="padding:10px 14px;font-size:13px;color:#64748b;">Reviewed By</td>',
		`            <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(reviewerLabel)}</td>`,
		'          </tr>',
		'        </tbody>',
		'      </table>',
		'      <div style="text-align:left;">',
		`        <a href="${escapeHtml(ctx.orderUrl)}" style="display:inline-block;background-color:#15803d;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 20px;border-radius:8px;">View ${escapeHtml(primaryOrderNumber)}</a>`,
		'      </div>',
		'    </div>',
		'    <div style="padding:14px 24px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">',
		'      Sent automatically by Sales Admin when order review completed.',
		'    </div>',
		'  </div>',
		'</body>',
		'</html>'
	].join('\n');

	const text = [
		recipientGreeting,
		'',
		`Your ${ctx.orderType.toLowerCase()} ${primaryOrderNumber} for ${customerDisplayName} has been reviewed and updated.`,
		'',
		`Order / Quote: ${primaryOrderNumber} (${ctx.orderType})`,
		...(showLocalRef ? [`Local Reference: ${localOrderNumber}`] : []),
		`Customer: ${customerDisplayName}`,
		'Status: Quote Ready',
		`Line Items: ${itemsLabel}`,
		`Grand Total: ${totalDisplay}`,
		`Reviewed By: ${reviewerLabel}`,
		'',
		`View order: ${ctx.orderUrl}`
	].join('\n');

	return { subject, html, text };
}
