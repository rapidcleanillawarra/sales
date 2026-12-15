import { extractFirstName, resolveGrandTotalTaxLabel, type OrderType } from './constants.ts';
import {
	renderEmailBrandBarTableRow,
	resolveEmailCompanyName,
	type EmailCompanyBranding
} from './email-branding.ts';
import { formatAttachmentFileSize } from './quote-attachments.ts';

export const DEFAULT_TENANT_EMAIL_DOMAINS = ['rapidcleanillawarra.com.au'] as const;

export interface OrderQuoteSendLogEntry {
	id: number;
	orderId: number;
	sentBy: string | null;
	sentByName: string | null;
	sentByEmail: string;
	fromEmail: string;
	toRecipients: string[];
	ccRecipients: string[];
	subject: string;
	includedBackorders: boolean;
	sentAt: string;
}

export interface CustomerQuoteLineItem {
	sku: string;
	title: string;
	qty: number;
	unitPrice: number;
	discountPercent: number;
	lineTotal: number;
	imageUrl?: string | null;
}

export interface CustomerQuoteBackorderGroup {
	orderNumber: string;
	status: string;
	lines: CustomerQuoteLineItem[];
}

export interface CustomerQuoteAddress {
	company?: string | null;
	firstName?: string | null;
	lastName?: string | null;
	street1?: string | null;
	street2?: string | null;
	suburb?: string | null;
	state?: string | null;
	postalCode?: string | null;
	country?: string | null;
}

export interface CustomerQuoteSenderInfo {
	fromEmail: string;
	usesLoggedInMailbox: boolean;
	fallbackReason: string | null;
	senderName: string | null;
}

export interface CustomerQuoteBrochureLink {
	title: string;
	fileName: string;
	fileUrl: string;
	fileSize: number;
	category?: string | null;
}

export interface CustomerQuoteEmailContext {
	orderId: number;
	orderNumber: string;
	subject?: string | null;
	orderType: OrderType;
	status: string;
	createdAt: string;
	dateRequired?: string | null;
	purchaseOrderNumber?: string | null;
	customerDisplayName: string;
	billingFirstName?: string | null;
	billingName?: string | null;
	shippingFirstName?: string | null;
	billingCompany?: string | null;
	billingAddress?: CustomerQuoteAddress | null;
	shippingAddress?: CustomerQuoteAddress | null;
	shippingOption?: string | null;
	customerInstructions?: string | null;
	personalMessage?: string | null;
	approvalUrl?: string | null;
	approvalExpiresAt?: string | null;
	inlineImageCidByUrl?: Record<string, string>;
	senderName?: string | null;
	senderEmail?: string | null;
	taxInclusive: boolean;
	taxRate: number;
	productSubtotal: number;
	discountSubtotal: number;
	shippingCost: number;
	surchargeAmount: number;
	taxAmount: number;
	grandTotal: number;
	lines: CustomerQuoteLineItem[];
	includeBackorders: boolean;
	backorders: CustomerQuoteBackorderGroup[];
	brochureLinks?: CustomerQuoteBrochureLink[];
	companyBranding?: EmailCompanyBranding | null;
}

export interface CustomerQuotePreviewData {
	orderId: number;
	orderNumber: string;
	orderType: OrderType;
	status: string;
	createdAt: string;
	dateRequired: string | null;
	purchaseOrderNumber: string | null;
	customerDisplayName: string;
	defaultTo: string;
	secondaryEmails: string[];
	defaultSubject: string;
	sender: CustomerQuoteSenderInfo;
	billingFirstName?: string | null;
	billingName: string | null;
	shippingFirstName?: string | null;
	billingCompany: string | null;
	billingAddress: CustomerQuoteAddress | null;
	shippingAddress: CustomerQuoteAddress | null;
	shippingOption: string | null;
	customerInstructions: string | null;
	taxInclusive: boolean;
	taxRate: number;
	productSubtotal: number;
	discountSubtotal: number;
	shippingCost: number;
	surchargeAmount: number;
	taxAmount: number;
	grandTotal: number;
	lines: CustomerQuoteLineItem[];
	backorders: CustomerQuoteBackorderGroup[];
	companyBranding?: EmailCompanyBranding | null;
}

export function canSendQuoteToCustomer(status: string | null | undefined): boolean {
	if (typeof status !== 'string') return false;
	const trimmed = status.trim();
	return (
		trimmed === 'Quote Ready' ||
		trimmed === 'Quote' ||
		trimmed === 'Quote Sent' ||
		trimmed === 'Quote Adjustment'
	);
}

export function buildDefaultCustomerQuoteSubject(
	orderNumber: string,
	companyName?: string | null
): string {
	const cleanNumber = orderNumber.trim() || 'Draft';
	const brandName = resolveEmailCompanyName(companyName);
	return `Quote ${cleanNumber} — ${brandName}`;
}

export function resolveCustomerQuoteSender(params: {
	currentUserEmail?: string | null;
	defaultSenderEmail: string;
	tenantDomains?: readonly string[];
}): {
	fromEmail: string;
	usesLoggedInMailbox: boolean;
	fallbackReason: string | null;
} {
	const normalizedDefault = params.defaultSenderEmail.trim().toLowerCase();
	const normalizedUser = params.currentUserEmail?.trim().toLowerCase() ?? '';
	const domains = (params.tenantDomains ?? DEFAULT_TENANT_EMAIL_DOMAINS)
		.map((d) => d.trim().toLowerCase())
		.filter(Boolean);

	const atIndex = normalizedUser.lastIndexOf('@');
	if (atIndex > 0 && atIndex < normalizedUser.length - 1) {
		const userDomain = normalizedUser.slice(atIndex + 1);
		if (domains.includes(userDomain)) {
			return {
				fromEmail: normalizedUser,
				usesLoggedInMailbox: true,
				fallbackReason: null
			};
		}
		const domainLabel =
			domains.length > 1
				? `your organization's verified domains (${domains.join(', ')})`
				: domains[0] ?? 'the tenant domain';
		return {
			fromEmail: normalizedDefault,
			usesLoggedInMailbox: false,
			fallbackReason: `Your login (${normalizedUser}) is outside ${domainLabel}, so quotes will send from ${normalizedDefault}.`
		};
	}

	return {
		fromEmail: normalizedDefault,
		usesLoggedInMailbox: false,
		fallbackReason: `No tenant mailbox was found for your login, so quotes will send from ${normalizedDefault}.`
	};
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

function formatQty(value: number): string {
	const numeric = Number.isFinite(value) ? value : 0;
	return Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(2).replace(/\.?0+$/, '');
}

function formatPercent(value: number): string {
	const numeric = Number.isFinite(value) ? value : 0;
	return Number.isInteger(numeric) ? `${numeric}%` : `${numeric.toFixed(2).replace(/\.?0+$/, '')}%`;
}

function formatDisplayDate(isoOrDate: string | null | undefined): string | null {
	if (!isoOrDate?.trim()) return null;
	const parsed = new Date(isoOrDate);
	if (Number.isNaN(parsed.getTime())) {
		return isoOrDate.trim();
	}
	return parsed.toLocaleDateString('en-AU', {
		day: '2-digit',
		month: 'short',
		year: 'numeric',
		timeZone: 'Australia/Sydney'
	});
}

function formatAddressLines(address: CustomerQuoteAddress | null | undefined): string[] {
	if (!address) return [];
	const lines: string[] = [];
	const personName = [address.firstName?.trim(), address.lastName?.trim()].filter(Boolean).join(' ');
	if (address.company?.trim()) lines.push(address.company.trim());
	if (personName && personName !== address.company?.trim()) lines.push(personName);
	if (address.street1?.trim()) lines.push(address.street1.trim());
	if (address.street2?.trim()) lines.push(address.street2.trim());
	const cityLine = [address.suburb?.trim(), address.state?.trim(), address.postalCode?.trim()]
		.filter(Boolean)
		.join(' ');
	if (cityLine) lines.push(cityLine);
	if (address.country?.trim() && address.country.trim().toLowerCase() !== 'australia') {
		lines.push(address.country.trim());
	}
	return lines;
}

export function sanitizeEmailImageUrl(url: string | null | undefined): string | null {
	if (typeof url !== 'string') return null;
	const trimmed = url.trim();
	if (!trimmed || trimmed.length > 1000) return null;
	return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function sanitizeApprovalUrl(url: string | null | undefined): string | null {
	if (typeof url !== 'string') return null;
	const trimmed = url.trim();
	if (!trimmed || trimmed.length > 2000) return null;
	if (trimmed === '#preview-approval-link' || /^https?:\/\//i.test(trimmed)) {
		return trimmed;
	}
	return null;
}

function formatExpiryDateTime(iso: string | null | undefined): string | null {
	if (!iso?.trim()) return null;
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

function appendQueryParam(url: string, key: string, value: string): string {
	try {
		const parsed = new URL(url);
		parsed.searchParams.set(key, value);
		return parsed.toString();
	} catch {
		const sep = url.includes('?') ? '&' : '?';
		return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
	}
}

function renderQuoteItemCellContent(params: {
	line: CustomerQuoteLineItem;
	showThumbnailColumn: boolean;
	thumbnailSize: number;
	imgBorderColor: string;
	placeholderBorderColor: string;
	placeholderBgColor: string;
	inlineImageCidByUrl?: Record<string, string>;
	inlineSku?: boolean;
}): string {
	const {
		line,
		showThumbnailColumn,
		thumbnailSize,
		imgBorderColor,
		placeholderBorderColor,
		placeholderBgColor,
		inlineImageCidByUrl,
		inlineSku = false
	} = params;
	const titleText = line.title || line.sku || 'Item';
	const skuHtml = line.sku
		? inlineSku
			? ` <span style="font-family:monospace;font-size:11px;color:#64748b;">(${escapeHtml(line.sku)})</span>`
			: `<div style="margin-top:2px;font-family:monospace;font-size:11px;color:#64748b;">SKU: ${escapeHtml(line.sku)}</div>`
		: '';
	const textBlock = inlineSku
		? `<strong>${escapeHtml(titleText)}</strong>${skuHtml}`
		: `<div style="font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(titleText)}</div>${skuHtml}`;

	if (!showThumbnailColumn) {
		return textBlock;
	}

	const safeImageUrl = sanitizeEmailImageUrl(line.imageUrl);
	const cid = safeImageUrl ? inlineImageCidByUrl?.[safeImageUrl] : undefined;
	const resolvedSrc = safeImageUrl ? (cid ? `cid:${cid}` : safeImageUrl) : null;
	const radius = thumbnailSize >= 44 ? 6 : 4;
	const thumbHtml = resolvedSrc
		? `<img src="${escapeHtml(resolvedSrc)}" alt="${escapeHtml(titleText)}" width="${thumbnailSize}" height="${thumbnailSize}" style="display:block;width:${thumbnailSize}px;height:${thumbnailSize}px;object-fit:contain;background-color:#ffffff;border:1px solid ${imgBorderColor};border-radius:${radius}px;" />`
		: `<div style="width:${thumbnailSize}px;height:${thumbnailSize}px;line-height:${thumbnailSize}px;text-align:center;font-size:9px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:#94a3b8;background-color:${placeholderBgColor};border:1px dashed ${placeholderBorderColor};border-radius:${radius}px;">No img</div>`;

	return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
		<tr>
			<td style="width:${thumbnailSize + 10}px;padding-right:10px;vertical-align:${inlineSku ? 'middle' : 'top'};">
				${thumbHtml}
			</td>
			<td style="vertical-align:${inlineSku ? 'middle' : 'top'};">
				${textBlock}
			</td>
		</tr>
	</table>`;
}

export function resolveCustomerQuoteGreetingName(
	ctx: Pick<
		CustomerQuoteEmailContext,
		| 'billingFirstName'
		| 'billingName'
		| 'shippingFirstName'
		| 'billingCompany'
		| 'billingAddress'
		| 'shippingAddress'
	>
): string {
	const explicitBillingFirst =
		ctx.billingFirstName !== undefined
			? ctx.billingFirstName?.trim() || ''
			: ctx.billingAddress?.firstName !== undefined
				? ctx.billingAddress.firstName?.trim() || ''
				: extractFirstName(ctx.billingName);
	if (explicitBillingFirst) return explicitBillingFirst;

	const shippingFirst =
		ctx.shippingFirstName?.trim() || ctx.shippingAddress?.firstName?.trim() || '';
	if (shippingFirst) return shippingFirst;

	const companyName =
		ctx.billingCompany?.trim() ||
		ctx.billingAddress?.company?.trim() ||
		ctx.shippingAddress?.company?.trim() ||
		'';
	if (companyName) return companyName;

	return 'there';
}

export function buildCustomerQuoteEmail(ctx: CustomerQuoteEmailContext): {
	subject: string;
	html: string;
	text: string;
} {
	const cleanOrderNumber = ctx.orderNumber.trim() || `#${ctx.orderId}`;
	const companyName = resolveEmailCompanyName(ctx.companyBranding?.companyName);
	const brandBarHtml = renderEmailBrandBarTableRow(ctx.companyBranding, { padding: '16px 28px' });
	const subject =
		ctx.subject?.trim() || buildDefaultCustomerQuoteSubject(cleanOrderNumber, companyName);
	const taxLabel = resolveGrandTotalTaxLabel(ctx.taxAmount);
	const greetingName = resolveCustomerQuoteGreetingName(ctx);
	const personalMessage = ctx.personalMessage?.trim() ?? '';
	const instructions = ctx.customerInstructions?.trim() ?? '';
	const issuedDate = formatDisplayDate(ctx.createdAt);
	const requiredDate = formatDisplayDate(ctx.dateRequired);
	const hasDiscounts = ctx.lines.some((line) => Number(line.discountPercent) > 0);
	const billingAddressLines = formatAddressLines(ctx.billingAddress);
	const shippingAddressLines = formatAddressLines(ctx.shippingAddress);
	const backorderGroups = ctx.includeBackorders
		? ctx.backorders.filter((group) => group.lines.length > 0)
		: [];
	const senderDisplay = ctx.senderName?.trim() || `${companyName} Sales Team`;
	const senderEmail = ctx.senderEmail?.trim() || null;
	const safeApprovalUrl = sanitizeApprovalUrl(ctx.approvalUrl);
	const approveUrl = safeApprovalUrl ? appendQueryParam(safeApprovalUrl, 'action', 'approve') : null;
	const adjustUrl = safeApprovalUrl ? appendQueryParam(safeApprovalUrl, 'action', 'adjust') : null;
	const cancelUrl = safeApprovalUrl ? appendQueryParam(safeApprovalUrl, 'action', 'cancel') : null;
	const expiryDisplay = formatExpiryDateTime(ctx.approvalExpiresAt);

	const approvalCtaHtml =
		safeApprovalUrl && approveUrl && adjustUrl && cancelUrl
			? `<div style="margin-top:24px;border:1px solid #cbd5e1;background:#f8fafc;border-radius:10px;padding:18px 20px;text-align:center;">
				<div style="font-size:14px;font-weight:700;color:#0f172a;">Respond to this quote</div>
				<p style="margin:6px 0 14px 0;font-size:13px;line-height:1.5;color:#475569;">
					Approve this quote, request an adjustment, or submit a cancellation online without logging in.
				</p>
				<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;">
					<tr>
						<td style="padding:4px;">
							<table role="presentation" cellpadding="0" cellspacing="0">
								<tr>
									<td style="border-radius:8px;background-color:#047857;">
										<a href="${escapeHtml(approveUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 18px;font-size:13px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">
											Approve Quote
										</a>
									</td>
								</tr>
							</table>
						</td>
						<td style="padding:4px;">
							<table role="presentation" cellpadding="0" cellspacing="0">
								<tr>
									<td style="border-radius:8px;background-color:#d97706;">
										<a href="${escapeHtml(adjustUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 18px;font-size:13px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">
											Request Adjustment
										</a>
									</td>
								</tr>
							</table>
						</td>
						<td style="padding:4px;">
							<table role="presentation" cellpadding="0" cellspacing="0">
								<tr>
									<td style="border-radius:8px;background-color:#dc2626;">
										<a href="${escapeHtml(cancelUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 18px;font-size:13px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">
											Cancel Quote
										</a>
									</td>
								</tr>
							</table>
						</td>
					</tr>
				</table>
				${
					expiryDisplay
						? `<div style="margin-top:10px;font-size:12px;color:#475569;">This quote response link is valid until <strong>${escapeHtml(expiryDisplay)}</strong> (Sydney time).</div>`
						: ''
				}
			</div>`
			: '';

	const itemRowsHtml =
		ctx.lines.length > 0
			? ctx.lines
					.map((line) => {
						const discountCell = hasDiscounts
							? `<td style="padding:10px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-size:13px;color:#475569;white-space:nowrap;">${
									line.discountPercent > 0 ? escapeHtml(formatPercent(line.discountPercent)) : '—'
								}</td>`
							: '';

						return `<tr>
							<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top;">
								${renderQuoteItemCellContent({
									line,
									showThumbnailColumn: true,
									thumbnailSize: 52,
									imgBorderColor: '#e2e8f0',
									placeholderBorderColor: '#cbd5e1',
									placeholderBgColor: '#f8fafc',
									inlineImageCidByUrl: ctx.inlineImageCidByUrl
								})}
							</td>
							<td style="padding:10px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-size:13px;color:#0f172a;white-space:nowrap;">${escapeHtml(formatQty(line.qty))}</td>
							<td style="padding:10px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-size:13px;color:#0f172a;white-space:nowrap;">${escapeHtml(formatCurrency(line.unitPrice))}</td>
							${discountCell}
							<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;font-size:13px;font-weight:600;color:#0f172a;white-space:nowrap;">${escapeHtml(formatCurrency(line.lineTotal))}</td>
						</tr>`;
					})
					.join('')
			: `<tr>
					<td colspan="${hasDiscounts ? 5 : 4}" style="padding:16px;text-align:center;font-size:13px;color:#64748b;">No line items on this quote.</td>
				</tr>`;

	const metadataRows: Array<[string, string]> = [
		['Quote Reference', cleanOrderNumber],
		...(issuedDate ? [['Quote Date', issuedDate] as [string, string]] : []),
		...(requiredDate ? [['Date Required', requiredDate] as [string, string]] : []),
		...(ctx.purchaseOrderNumber?.trim()
			? [['Purchase Order #', ctx.purchaseOrderNumber.trim()] as [string, string]]
			: []),
		...(ctx.shippingOption?.trim()
			? [['Delivery Method', ctx.shippingOption.trim()] as [string, string]]
			: [])
	];

	const metadataHtml = metadataRows
		.map(
			([label, value]) => `<tr>
				<td style="padding:5px 0;font-size:12px;color:#64748b;width:150px;">${escapeHtml(label)}</td>
				<td style="padding:5px 0;font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(value)}</td>
			</tr>`
		)
		.join('');

	const totalsRowsHtml = [
		`<tr>
			<td style="padding:5px 0;font-size:13px;color:#475569;">Product Subtotal</td>
			<td style="padding:5px 0;text-align:right;font-size:13px;color:#0f172a;font-weight:500;">${escapeHtml(formatCurrency(ctx.productSubtotal))}</td>
		</tr>`,
		ctx.discountSubtotal > 0
			? `<tr>
				<td style="padding:5px 0;font-size:13px;color:#047857;">Discount</td>
				<td style="padding:5px 0;text-align:right;font-size:13px;color:#047857;font-weight:600;">-${escapeHtml(formatCurrency(ctx.discountSubtotal))}</td>
			</tr>`
			: '',
		ctx.shippingCost > 0 || ctx.shippingOption?.trim()
			? `<tr>
				<td style="padding:5px 0;font-size:13px;color:#475569;">Shipping${ctx.shippingOption?.trim() ? ` (${escapeHtml(ctx.shippingOption.trim())})` : ''}</td>
				<td style="padding:5px 0;text-align:right;font-size:13px;color:#0f172a;font-weight:500;">${escapeHtml(formatCurrency(ctx.shippingCost))}</td>
			</tr>`
			: '',
		ctx.surchargeAmount > 0
			? `<tr>
				<td style="padding:5px 0;font-size:13px;color:#475569;">Surcharge</td>
				<td style="padding:5px 0;text-align:right;font-size:13px;color:#0f172a;font-weight:500;">${escapeHtml(formatCurrency(ctx.surchargeAmount))}</td>
			</tr>`
			: '',
		`<tr>
			<td style="padding:5px 0;font-size:13px;color:#475569;">GST (${escapeHtml(formatPercent(ctx.taxRate))})${ctx.taxInclusive ? ' included' : ''}</td>
			<td style="padding:5px 0;text-align:right;font-size:13px;color:#0f172a;font-weight:500;">${escapeHtml(formatCurrency(ctx.taxAmount))}</td>
		</tr>`,
		`<tr>
			<td style="padding:10px 0 2px 0;border-top:2px solid #cbd5e1;font-size:15px;font-weight:700;color:#0f172a;">Grand Total (AUD)</td>
			<td style="padding:10px 0 2px 0;border-top:2px solid #cbd5e1;text-align:right;font-size:16px;font-weight:700;color:#047857;">${escapeHtml(formatCurrency(ctx.grandTotal))}${taxLabel ? ` <span style="font-size:12px;font-weight:500;color:#475569;">${escapeHtml(taxLabel)}</span>` : ''}</td>
		</tr>`
	]
		.filter(Boolean)
		.join('');

	const addressColumnsHtml =
		billingAddressLines.length > 0 || shippingAddressLines.length > 0
			? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:18px 0 20px 0;border-collapse:collapse;">
					<tr>
						${
							billingAddressLines.length > 0
								? `<td style="width:50%;vertical-align:top;padding-right:10px;">
										<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;">
											<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Billing Details</div>
											<div style="font-size:13px;line-height:1.5;color:#1e293b;">${billingAddressLines.map(escapeHtml).join('<br />')}</div>
										</div>
									</td>`
								: ''
						}
						${
							shippingAddressLines.length > 0
								? `<td style="width:50%;vertical-align:top;padding-left:${billingAddressLines.length > 0 ? '10px' : '0'};">
										<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;">
											<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Delivery Address</div>
											<div style="font-size:13px;line-height:1.5;color:#1e293b;">${shippingAddressLines.map(escapeHtml).join('<br />')}</div>
										</div>
									</td>`
								: ''
						}
					</tr>
				</table>`
			: '';

	const backordersHtml =
		backorderGroups.length > 0
			? `<div style="margin-top:22px;border:1px solid #fde68a;background:#fffbeb;border-radius:8px;padding:14px 16px;">
					<div style="font-size:13px;font-weight:700;color:#92400e;">Items on Backorder (Pending Stock)</div>
					<p style="margin:4px 0 12px 0;font-size:12px;line-height:1.5;color:#78350f;">
						The following items are currently on backorder pending stock availability and are listed separately for your reference:
					</p>
					${backorderGroups
						.map((group) => {
							return `<div style="margin-top:10px;background:#ffffff;border:1px solid #fcd34d;border-radius:6px;overflow:hidden;">
								<div style="padding:7px 12px;background:#fef3c7;font-size:12px;font-weight:600;color:#92400e;">
									${escapeHtml(group.orderNumber)} — ${escapeHtml(group.status)}
								</div>
								<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;">
									${group.lines
										.map(
											(line) => `<tr>
												<td style="padding:7px 12px;border-top:1px solid #fef3c7;font-size:12px;color:#0f172a;vertical-align:middle;">
													${renderQuoteItemCellContent({
														line,
														showThumbnailColumn: true,
														thumbnailSize: 40,
														imgBorderColor: '#fcd34d',
														placeholderBorderColor: '#fcd34d',
														placeholderBgColor: '#fffbeb',
														inlineImageCidByUrl: ctx.inlineImageCidByUrl,
														inlineSku: true
													})}
												</td>
												<td style="padding:7px 12px;border-top:1px solid #fef3c7;text-align:right;font-size:12px;font-weight:600;color:#0f172a;white-space:nowrap;vertical-align:middle;">
													Qty: ${escapeHtml(formatQty(line.qty))}
												</td>
											</tr>`
										)
										.join('')}
								</table>
							</div>`;
						})
						.join('')}
				</div>`
			: '';

	const instructionsHtml = instructions
		? `<div style="margin-top:18px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;padding:12px 14px;">
				<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;margin-bottom:5px;">Customer Instructions</div>
				<div style="font-size:13px;line-height:1.5;color:#1e293b;">${formatMultilineHtml(instructions)}</div>
			</div>`
		: '';

	const personalMessageHtml = personalMessage
		? `<div style="margin:0 0 18px 0;border-left:3px solid #047857;background:#f0fdf4;border-radius:0 8px 8px 0;padding:12px 14px;font-size:14px;line-height:1.55;color:#1e293b;">
				${formatMultilineHtml(personalMessage)}
			</div>`
		: '';

	const safeBrochureLinks = (ctx.brochureLinks ?? []).filter((item) => {
		const safeUrl = sanitizeEmailImageUrl(item.fileUrl);
		return Boolean(safeUrl && item.title?.trim());
	});

	const brochureLinksHtml =
		safeBrochureLinks.length > 0
			? `<div style="margin-top:20px;border:1px solid #cbd5e1;background:#f8fafc;border-radius:10px;padding:16px 18px;">
				<div style="font-size:13px;font-weight:700;color:#0f172a;">Brochures &amp; Product Sheets</div>
				<p style="margin:4px 0 12px 0;font-size:12px;line-height:1.5;color:#475569;">
					Download supporting brochures and technical sheets for the items in this quote:
				</p>
				<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;">
					${safeBrochureLinks
						.map((item) => {
							const safeUrl = sanitizeEmailImageUrl(item.fileUrl)!;
							const metaParts = [
								item.category?.trim() || '',
								item.fileName?.trim() || '',
								item.fileSize > 0 ? formatAttachmentFileSize(item.fileSize) : ''
							].filter(Boolean);
							return `<tr>
								<td style="padding:8px 10px;background:#ffffff;border:1px solid #e2e8f0;border-radius:6px;">
									<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;">
										<tr>
											<td style="vertical-align:middle;padding-right:12px;">
												<div style="font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(item.title.trim())}</div>
												${
													metaParts.length > 0
														? `<div style="margin-top:2px;font-size:11px;color:#64748b;">${escapeHtml(metaParts.join(' · '))}</div>`
														: ''
												}
											</td>
											<td align="right" style="vertical-align:middle;white-space:nowrap;">
												<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:7px 12px;border-radius:6px;background-color:#047857;font-size:12px;font-weight:600;color:#ffffff;text-decoration:none;">
													View / Download
												</a>
											</td>
										</tr>
									</table>
								</td>
							</tr>
							<tr><td style="height:6px;font-size:1px;line-height:1px;">&nbsp;</td></tr>`;
						})
						.join('')}
				</table>
			</div>`
			: '';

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
<table role="presentation" cellpadding="0" cellspacing="0" width="660" style="max-width:660px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
${brandBarHtml}
<tr>
<td style="background-color:#047857;padding:20px 28px;color:#ffffff;">
<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#a7f3d0;font-weight:700;">${escapeHtml(companyName)}</div>
<h1 style="margin:6px 0 0 0;font-size:21px;line-height:1.3;font-weight:700;color:#ffffff;">Quote ${escapeHtml(cleanOrderNumber)}</h1>
<div style="margin-top:4px;font-size:13px;color:#d1fae5;">Prepared for ${escapeHtml(ctx.customerDisplayName)}</div>
</td>
</tr>
<tr>
<td style="padding:24px 28px;">
<p style="margin:0 0 14px 0;font-size:15px;line-height:1.5;color:#1e293b;">Hi ${escapeHtml(greetingName)},</p>
${personalMessageHtml}
<p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#334155;">
Thank you for your enquiry. Please find your quote details below from ${escapeHtml(companyName)}.
</p>

<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 16px;border-collapse:separate;">
${metadataHtml}
</table>

${addressColumnsHtml}

<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;border-collapse:collapse;">
<thead>
<tr style="background:#f1f5f9;">
<th style="padding:10px 12px;text-align:left;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Item</th>
<th style="padding:10px 10px;text-align:right;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Qty</th>
<th style="padding:10px 10px;text-align:right;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Unit Price</th>
${
	hasDiscounts
		? '<th style="padding:10px 10px;text-align:right;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Discount</th>'
		: ''
}
<th style="padding:10px 12px;text-align:right;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Total</th>
</tr>
</thead>
<tbody>
${itemRowsHtml}
</tbody>
</table>

<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:16px;border-collapse:collapse;">
<tr>
<td style="width:45%;"></td>
<td style="width:55%;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;">
${totalsRowsHtml}
</table>
</td>
</tr>
</table>

${backordersHtml}
${instructionsHtml}
${brochureLinksHtml}
${approvalCtaHtml}

<div style="margin-top:24px;padding-top:18px;border-top:1px solid #e2e8f0;">
<p style="margin:0 0 12px 0;font-size:13px;line-height:1.6;color:#475569;">
${
	safeApprovalUrl
		? 'You can approve this quote, request an adjustment, or submit a cancellation using the buttons above, or reply directly to this email.'
		: 'Please reply directly to this email if you would like to proceed with this quote or request any adjustments.'
}
</p>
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

	const textLines: string[] = [
		subject,
		`Prepared for: ${ctx.customerDisplayName}`,
		'',
		`Hi ${greetingName},`,
		''
	];

	if (personalMessage) {
		textLines.push(personalMessage, '');
	}

	textLines.push(
		`Thank you for your enquiry. Please find your quote details below from ${companyName}.`,
		''
	);

	for (const [label, value] of metadataRows) {
		textLines.push(`${label}: ${value}`);
	}

	if (billingAddressLines.length > 0) {
		textLines.push('', 'Billing Details:', ...billingAddressLines);
	}
	if (shippingAddressLines.length > 0) {
		textLines.push('', 'Delivery Address:', ...shippingAddressLines);
	}

	textLines.push('', 'Quote Items:');
	for (const line of ctx.lines) {
		const parts = [
			`- ${line.title || line.sku || 'Item'}`,
			line.sku ? `[${line.sku}]` : '',
			`x${formatQty(line.qty)}`,
			`@ ${formatCurrency(line.unitPrice)}`,
			line.discountPercent > 0 ? `(-${formatPercent(line.discountPercent)})` : '',
			`= ${formatCurrency(line.lineTotal)}`
		].filter(Boolean);
		textLines.push(parts.join(' '));
	}

	textLines.push(
		'',
		`Product Subtotal: ${formatCurrency(ctx.productSubtotal)}`,
		...(ctx.discountSubtotal > 0 ? [`Discount: -${formatCurrency(ctx.discountSubtotal)}`] : []),
		...(ctx.shippingCost > 0 || ctx.shippingOption?.trim()
			? [
					`Shipping${ctx.shippingOption?.trim() ? ` (${ctx.shippingOption.trim()})` : ''}: ${formatCurrency(ctx.shippingCost)}`
				]
			: []),
		...(ctx.surchargeAmount > 0 ? [`Surcharge: ${formatCurrency(ctx.surchargeAmount)}`] : []),
		`GST (${formatPercent(ctx.taxRate)})${ctx.taxInclusive ? ' included' : ''}: ${formatCurrency(ctx.taxAmount)}`,
		`Grand Total (AUD): ${formatCurrency(ctx.grandTotal)}${taxLabel ? ` ${taxLabel}` : ''}`
	);

	if (backorderGroups.length > 0) {
		textLines.push('', 'Items on Backorder (Pending Stock):');
		for (const group of backorderGroups) {
			textLines.push(`${group.orderNumber} (${group.status}):`);
			for (const line of group.lines) {
				textLines.push(
					`  - ${line.title || line.sku}${line.sku ? ` [${line.sku}]` : ''} x${formatQty(line.qty)}`
				);
			}
		}
	}

	if (instructions) {
		textLines.push('', 'Customer Instructions:', instructions);
	}

	if (safeBrochureLinks.length > 0) {
		textLines.push('', 'Brochures & Product Sheets:');
		for (const item of safeBrochureLinks) {
			const sizeLabel = item.fileSize > 0 ? ` (${formatAttachmentFileSize(item.fileSize)})` : '';
			textLines.push(`- ${item.title.trim()}${sizeLabel}: ${item.fileUrl.trim()}`);
		}
	}

	if (safeApprovalUrl && approveUrl && adjustUrl && cancelUrl) {
		textLines.push(
			'',
			'Respond to this Quote Online:',
			`Approve Quote: ${approveUrl}`,
			`Request Adjustment: ${adjustUrl}`,
			`Cancel Quote: ${cancelUrl}`,
			...(expiryDisplay ? [`Valid until: ${expiryDisplay} (Sydney time)`] : [])
		);
	}

	textLines.push(
		'',
		safeApprovalUrl
			? 'You can approve this quote, request an adjustment, or submit a cancellation using the links above, or reply directly to this email.'
			: 'Please reply directly to this email if you would like to proceed with this quote or request any adjustments.',
		'',
		'Kind regards,',
		senderDisplay,
		`${companyName}${senderEmail ? ` (${senderEmail})` : ''}`
	);

	return {
		subject,
		html,
		text: textLines.join('\n')
	};
}

export function toCustomerQuoteEmailContext(
	preview: CustomerQuotePreviewData,
	options: {
		subject?: string | null;
		personalMessage?: string | null;
		includeBackorders: boolean;
		approvalUrl?: string | null;
		approvalExpiresAt?: string | null;
		inlineImageCidByUrl?: Record<string, string>;
		logoCid?: string | null;
		brochureLinks?: CustomerQuoteBrochureLink[];
	}
): CustomerQuoteEmailContext {
	const companyBranding =
		preview.companyBranding || options.logoCid
			? {
					...(preview.companyBranding ?? {}),
					...(options.logoCid ? { logoCid: options.logoCid } : {})
				}
			: undefined;

	return {
		orderId: preview.orderId,
		orderNumber: preview.orderNumber,
		subject: options.subject ?? null,
		orderType: preview.orderType,
		status: preview.status,
		createdAt: preview.createdAt,
		dateRequired: preview.dateRequired,
		purchaseOrderNumber: preview.purchaseOrderNumber,
		customerDisplayName: preview.customerDisplayName,
		billingFirstName: preview.billingFirstName ?? null,
		billingName: preview.billingName,
		shippingFirstName: preview.shippingFirstName ?? null,
		billingCompany: preview.billingCompany,
		billingAddress: preview.billingAddress,
		shippingAddress: preview.shippingAddress,
		shippingOption: preview.shippingOption,
		customerInstructions: preview.customerInstructions,
		personalMessage: options.personalMessage ?? null,
		approvalUrl: options.approvalUrl ?? null,
		approvalExpiresAt: options.approvalExpiresAt ?? null,
		inlineImageCidByUrl: options.inlineImageCidByUrl,
		companyBranding,
		senderName: preview.sender.senderName,
		senderEmail: preview.sender.fromEmail,
		taxInclusive: preview.taxInclusive,
		taxRate: preview.taxRate,
		productSubtotal: preview.productSubtotal,
		discountSubtotal: preview.discountSubtotal,
		shippingCost: preview.shippingCost,
		surchargeAmount: preview.surchargeAmount,
		taxAmount: preview.taxAmount,
		grandTotal: preview.grandTotal,
		lines: preview.lines,
		includeBackorders: options.includeBackorders,
		backorders: preview.backorders,
		brochureLinks: options.brochureLinks
	};
}
