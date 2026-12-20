import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import type { OrderType } from '#lib/orders/constants.ts';
import {
	buildOrderForReviewEmail,
	resolveForReviewEmailSender,
	shouldFallbackForReviewSenderError,
	type ForReviewEmailLineItem
} from '#lib/orders/for-review-email.ts';
import { buildQuoteReadyEmail } from '#lib/orders/quote-ready-email.ts';
import {
	getEmailConfig,
	getStoredEmailSettings,
	isEntraEmailConfigured,
	isValidEmailAddress,
	resolveTenantEmailDomains,
	sendEmail
} from '#lib/server/email.ts';
import { loadCompanyEmailBranding } from '#lib/server/email-branding.ts';
import { lookupActiveProductsBySkus } from '#lib/server/products.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';

export interface OrderCreatorSummary {
	name: string | null;
	email: string;
}

export interface QuoteReadyNotificationResult {
	attempted: boolean;
	sent: boolean;
	recipientEmail: string | null;
	recipientName: string | null;
	warning: string | null;
}

export interface OrderForReviewNotificationResult {
	attempted: boolean;
	sent: boolean;
	recipients: string[];
	fromEmail?: string | null;
	warning: string | null;
}

export async function loadOrderCreatorSummary(
	supabase: SupabaseClient<Database>,
	createdByUserId: string | null
): Promise<OrderCreatorSummary | null> {
	const userId = createdByUserId?.trim();
	if (!userId) return null;

	const lookupClient = getSupabaseAdminClient() ?? supabase;
	const { data, error } = await lookupClient
		.from('profiles')
		.select('email, full_name')
		.eq('id', userId)
		.maybeSingle();

	if (error || !data) {
		return null;
	}

	const email = (data.email ?? '').trim();
	if (!email) {
		return null;
	}

	return {
		name: data.full_name?.trim() || null,
		email
	};
}

export async function notifyOrderCreatorQuoteReady(params: {
	supabase: SupabaseClient<Database>;
	orderId: number;
	orderNumber: string;
	maropostOrderId?: string | null;
	orderType: OrderType;
	customerDisplayName: string;
	createdByUserId: string | null;
	fallbackRecipientEmail?: string | null;
	fallbackRecipientName?: string | null;
	reviewerUserId: string | null;
	reviewerEmail: string | null;
	reviewerName?: string | null;
	lineCount: number;
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	origin: string;
}): Promise<QuoteReadyNotificationResult> {
	const profileCreator = await loadOrderCreatorSummary(params.supabase, params.createdByUserId);
	const fallbackEmail = (params.fallbackRecipientEmail ?? '').trim();
	const creator: OrderCreatorSummary | null =
		profileCreator && isValidEmailAddress(profileCreator.email)
			? profileCreator
			: fallbackEmail && isValidEmailAddress(fallbackEmail)
				? {
						email: fallbackEmail,
						name: params.fallbackRecipientName?.trim() || null
					}
				: profileCreator;

	if (!creator || !isValidEmailAddress(creator.email)) {
		return {
			attempted: false,
			sent: false,
			recipientEmail: creator?.email ?? (fallbackEmail || null),
			recipientName: creator?.name ?? (params.fallbackRecipientName?.trim() || null),
			warning: 'No valid email address is recorded for the order creator.'
		};
	}

	try {
		const [emailConfig, reviewerSummary, companyEmailBranding] = await Promise.all([
			getEmailConfig(params.supabase),
			params.reviewerUserId
				? loadOrderCreatorSummary(params.supabase, params.reviewerUserId)
				: Promise.resolve(null),
			loadCompanyEmailBranding(params.supabase, { inlineLogo: true })
		]);
		const reviewerName = reviewerSummary?.name ?? (params.reviewerName?.trim() || null);
		const reviewerEmail = reviewerSummary?.email ?? (params.reviewerEmail?.trim() || null);
		const fromMailbox =
			reviewerEmail && isValidEmailAddress(reviewerEmail) ? reviewerEmail : undefined;

		if (!isEntraEmailConfigured() || (!fromMailbox && !emailConfig.senderEmail)) {
			return {
				attempted: false,
				sent: false,
				recipientEmail: creator.email,
				recipientName: creator.name,
				warning: 'Email notifications are not configured (check Settings → Email).'
			};
		}

		const orderUrl = new URL(`/admin/orders/${params.orderId}`, params.origin).toString();
		const emailContent = buildQuoteReadyEmail({
			orderId: params.orderId,
			orderNumber: params.orderNumber,
			maropostOrderId: params.maropostOrderId ?? null,
			orderType: params.orderType,
			customerDisplayName: params.customerDisplayName,
			recipientName: creator.name,
			recipientEmail: creator.email,
			reviewerName,
			reviewerEmail,
			lineCount: params.lineCount,
			grandTotal: params.grandTotal,
			taxAmount: params.taxAmount,
			taxInclusive: params.taxInclusive,
			orderUrl,
			companyBranding: companyEmailBranding.branding
		});

		await sendEmail(
			{
				...(fromMailbox ? { from: fromMailbox, replyTo: null } : {}),
				to: creator.name ? { address: creator.email, name: creator.name } : creator.email,
				subject: emailContent.subject,
				html: emailContent.html,
				text: emailContent.text,
				...(companyEmailBranding.attachment
					? { attachments: [companyEmailBranding.attachment] }
					: {})
			},
			{
				supabase: params.supabase
			}
		);

		return {
			attempted: true,
			sent: true,
			recipientEmail: creator.email,
			recipientName: creator.name,
			warning: null
		};
	} catch (err) {
		return {
			attempted: true,
			sent: false,
			recipientEmail: creator.email,
			recipientName: creator.name,
			warning:
				err instanceof Error
					? err.message
					: 'Failed to send Quote Ready email notification.'
		};
	}
}

export async function notifyOrderForReview(params: {
	supabase: SupabaseClient<Database>;
	orderId: number;
	orderNumber: string;
	maropostOrderId?: string | null;
	orderType: OrderType;
	trigger: 'created' | 'status_changed';
	previousStatus?: string | null;
	customerDisplayName: string;
	actorUserId: string | null;
	actorEmail: string | null;
	actorName?: string | null;
	salesChannel?: string | null;
	purchaseOrderNumber?: string | null;
	dateRequired?: string | null;
	shippingOption?: string | null;
	shippingCost?: number;
	lines: readonly {
		sku: string;
		name: string;
		qty: number;
		unit_price: number;
		line_total: number;
		tax_free: boolean;
		line_note: string | null;
	}[];
	grandTotal: number;
	taxAmount?: number | null;
	taxInclusive: boolean;
	customerInstructions?: string | null;
	internalNotes?: string | null;
	origin: string;
}): Promise<OrderForReviewNotificationResult> {
	let recipients: string[] = [];

	try {
		const [emailConfig, storedSettings, actorSummary, tenantDomainsRes, companyEmailBranding] =
			await Promise.all([
				getEmailConfig(params.supabase),
				getStoredEmailSettings(params.supabase),
				loadOrderCreatorSummary(params.supabase, params.actorUserId),
				resolveTenantEmailDomains(params.supabase).catch(() => null),
				loadCompanyEmailBranding(params.supabase, { inlineLogo: true })
			]);

		recipients = storedSettings.forReviewRecipients;

		if (recipients.length === 0) {
			return {
				attempted: false,
				sent: false,
				recipients: [],
				fromEmail: null,
				warning: 'No For Review notification recipients are configured (check Settings → Email).'
			};
		}

		const submitterName = params.actorName?.trim() || actorSummary?.name || null;
		const submitterEmail = actorSummary?.email ?? (params.actorEmail?.trim() || null);
		const resolvedSender = resolveForReviewEmailSender({
			submitterEmail,
			defaultSenderEmail: emailConfig.senderEmail,
			tenantDomains: tenantDomainsRes?.domains
		});

		if (!isEntraEmailConfigured() || !resolvedSender.fromEmail) {
			return {
				attempted: false,
				sent: false,
				recipients,
				fromEmail: null,
				warning: 'Email notifications are not configured (check Settings → Email).'
			};
		}

		const activeCatalogProducts = await lookupActiveProductsBySkus(
			params.supabase,
			params.lines.map((line) => line.sku)
		);

		const activeSkuSet = new Set(
			activeCatalogProducts.map((product) => product.sku.trim().toLowerCase()).filter(Boolean)
		);

		const emailLines: ForReviewEmailLineItem[] = params.lines.map((line) => {
			const trimmedSku = line.sku.trim();
			const trimmedName = line.name.trim();
			return {
				sku: trimmedSku,
				name: trimmedName,
				qty: line.qty,
				unitPrice: line.unit_price,
				lineTotal: line.line_total,
				taxFree: line.tax_free,
				isRequested: Boolean(
					(trimmedSku || trimmedName) && !activeSkuSet.has(trimmedSku.toLowerCase())
				),
				lineNote: line.line_note
			};
		});

		const orderUrl = new URL(`/admin/orders/${params.orderId}`, params.origin).toString();

		const emailContent = buildOrderForReviewEmail({
			orderId: params.orderId,
			orderNumber: params.orderNumber,
			maropostOrderId: params.maropostOrderId ?? null,
			orderType: params.orderType,
			trigger: params.trigger,
			previousStatus: params.previousStatus ?? null,
			customerDisplayName: params.customerDisplayName,
			salesChannel: params.salesChannel ?? null,
			purchaseOrderNumber: params.purchaseOrderNumber ?? null,
			dateRequired: params.dateRequired ?? null,
			shippingOption: params.shippingOption ?? null,
			shippingCost: params.shippingCost,
			submitterName,
			submitterEmail,
			lines: emailLines,
			grandTotal: params.grandTotal,
			taxAmount: params.taxAmount,
			taxInclusive: params.taxInclusive,
			customerInstructions: params.customerInstructions ?? null,
			internalNotes: params.internalNotes ?? null,
			orderUrl,
			companyBranding: companyEmailBranding.branding
		});

		const logoAttachments = companyEmailBranding.attachment
			? { attachments: [companyEmailBranding.attachment] }
			: {};

		const submitterReplyTo =
			submitterEmail && isValidEmailAddress(submitterEmail)
				? submitterName
					? { address: submitterEmail, name: submitterName }
					: submitterEmail
				: undefined;

		let actualFromEmail = resolvedSender.fromEmail;

		if (resolvedSender.usesSubmitterMailbox) {
			try {
				await sendEmail(
					{
						from: resolvedSender.fromEmail,
						replyTo: null,
						to: recipients,
						subject: emailContent.subject,
						html: emailContent.html,
						text: emailContent.text,
						...logoAttachments
					},
					{
						supabase: params.supabase
					}
				);
			} catch (primaryErr) {
				if (
					resolvedSender.fallbackSenderEmail &&
					shouldFallbackForReviewSenderError(primaryErr)
				) {
					await sendEmail(
						{
							from: resolvedSender.fallbackSenderEmail,
							...(submitterReplyTo ? { replyTo: submitterReplyTo } : {}),
							to: recipients,
							subject: emailContent.subject,
							html: emailContent.html,
							text: emailContent.text,
							...logoAttachments
						},
						{
							supabase: params.supabase
						}
					);
					actualFromEmail = resolvedSender.fallbackSenderEmail;
				} else {
					throw primaryErr;
				}
			}
		} else {
			await sendEmail(
				{
					from: resolvedSender.fromEmail,
					...(submitterReplyTo ? { replyTo: submitterReplyTo } : {}),
					to: recipients,
					subject: emailContent.subject,
					html: emailContent.html,
					text: emailContent.text,
					...logoAttachments
				},
				{
					supabase: params.supabase
				}
			);
		}

		return {
			attempted: true,
			sent: true,
			recipients,
			fromEmail: actualFromEmail,
			warning: null
		};
	} catch (err) {
		return {
			attempted: true,
			sent: false,
			recipients,
			warning:
				err instanceof Error
					? err.message
					: 'Failed to send For Review email notification.'
		};
	}
}
