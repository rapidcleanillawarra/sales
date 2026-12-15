import { fail } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createDefaultCompanyProfile, type CompanyProfile } from '#lib/company-profile.ts';
import type { Database } from '#lib/database.types.ts';
import {
	resolveEmailCompanyName,
	sanitizeEmailWebsiteUrl,
	type EmailCompanyBranding
} from '#lib/orders/email-branding.ts';
import { isOrderMaropostSourceOfTruth } from '#lib/orders/maropost-order.ts';
import {
	buildQuoteAdjustmentCustomerEmail,
	buildQuoteAdjustmentRepEmail,
	buildQuoteApprovedCustomerEmail,
	buildQuoteApprovedRepEmail,
	buildQuoteCancellationCustomerEmail,
	buildQuoteCancellationRepEmail,
	type QuoteApprovalState,
	type QuoteResponseAction
} from '#lib/orders/quote-approval.ts';
import { getCompanyProfile } from '#lib/server/company-profile.ts';
import {
	loadPublicQuoteApprovalByToken,
	type PublicQuoteApprovalLookupResult
} from '#lib/server/customer-quote.ts';
import {
	isEntraEmailConfigured,
	isValidEmailAddress,
	sendEmail,
	type EmailAttachment
} from '#lib/server/email.ts';
import { buildInlineCompanyLogoImage } from '#lib/server/email-inline-images.ts';
import {
	recordOrderHistoryEvents,
	type RecordOrderHistoryInput
} from '#lib/server/order-history.ts';
import { loadOrderCreatorSummary } from '#lib/server/order-notifications.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import type { Actions, PageServerLoad } from './$types';

const NON_VALID_STATE_MESSAGES: Record<Exclude<QuoteApprovalState, 'valid'>, string> = {
	already_approved: 'This quote has already been approved.',
	adjustment_requested: 'An adjustment request has already been submitted for this quote.',
	cancellation_requested: 'A cancellation request has already been submitted for this quote.',
	expired:
		'This quote response link has expired. Please request a refreshed quote link from your sales contact.',
	revoked:
		'This quote link is no longer active because a newer quote was issued or the order was cancelled.',
	stale: 'This quote has been updated since this link was sent. Please request an updated quote email.'
};

function parseActionParam(raw: string | null): QuoteResponseAction {
	const cleaned = raw?.trim().toLowerCase();
	if (cleaned === 'adjust' || cleaned === 'cancel') {
		return cleaned;
	}
	return 'approve';
}

function sanitizePublicLogoUrl(url: string | null | undefined): string | null {
	if (typeof url !== 'string') return null;
	const trimmed = url.trim();
	if (!trimmed || trimmed.length > 1000 || !/^https?:\/\//i.test(trimmed)) {
		return null;
	}
	try {
		const parsed = new URL(trimmed);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : null;
	} catch {
		return null;
	}
}

function buildPublicQuoteBranding(
	profile: Pick<CompanyProfile, 'companyName' | 'logoUrl' | 'website'> | null | undefined
) {
	return {
		companyName: resolveEmailCompanyName(profile?.companyName),
		logoUrl: sanitizePublicLogoUrl(profile?.logoUrl),
		website: sanitizeEmailWebsiteUrl(profile?.website)
	};
}

export const load: PageServerLoad = async ({ params, url }) => {
	const initialAction = parseActionParam(url.searchParams.get('action'));
	const adminClient = getSupabaseAdminClient();
	if (!adminClient) {
		return {
			found: false as const,
			unavailable: true,
			state: 'revoked' as QuoteApprovalState,
			initialAction,
			companyBranding: buildPublicQuoteBranding(null)
		};
	}

	const [lookup, companyProfile] = await Promise.all([
		loadPublicQuoteApprovalByToken(adminClient, params.token),
		getCompanyProfile(adminClient).catch(() => createDefaultCompanyProfile())
	]);
	const companyBranding = buildPublicQuoteBranding(companyProfile);

	if (!lookup.found) {
		return {
			found: false as const,
			unavailable: false,
			state: 'revoked' as QuoteApprovalState,
			initialAction,
			companyBranding
		};
	}

	return {
		found: true as const,
		unavailable: false,
		state: lookup.state,
		initialAction,
		companyBranding,
		approval: lookup.approval,
		quote: {
			...lookup.preview,
			defaultTo: '',
			secondaryEmails: [] as string[]
		},
		orderStatus: lookup.orderStatus
	};
};

function dedupeValidEmails(candidates: Array<string | null | undefined>): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const raw of candidates) {
		const trimmed = raw?.trim() ?? '';
		if (!trimmed || !isValidEmailAddress(trimmed)) continue;
		const key = trimmed.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(trimmed);
	}
	return result;
}

function extractClientMetadata(request: Request, getClientAddress: () => string) {
	let clientIp: string | null = null;
	try {
		clientIp = getClientAddress();
	} catch {
		clientIp =
			request.headers.get('cf-connecting-ip') ||
			request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
			null;
	}
	const userAgent = request.headers.get('user-agent')?.slice(0, 500) || null;
	return { clientIp, userAgent };
}

async function resolveOpenQuoteApproval(
	adminClient: SupabaseClient<Database>,
	token: string
): Promise<
	| { ok: true; lookup: Extract<PublicQuoteApprovalLookupResult, { found: true }> }
	| { ok: false; status: 404 | 409; error: string }
> {
	const lookup = await loadPublicQuoteApprovalByToken(adminClient, token);
	if (!lookup.found) {
		return {
			ok: false,
			status: 404,
			error: 'This quote link is invalid or could not be found.'
		};
	}
	if (lookup.state !== 'valid') {
		return {
			ok: false,
			status: 409,
			error: NON_VALID_STATE_MESSAGES[lookup.state]
		};
	}
	return { ok: true, lookup };
}

async function claimOpenQuoteApproval(
	adminClient: SupabaseClient<Database>,
	approvalId: number,
	patch: Database['public']['Tables']['order_quote_approvals']['Update']
): Promise<{ ok: true } | { ok: false; status: 409 | 500; error: string }> {
	const { data: claimedRows, error: claimError } = await adminClient
		.from('order_quote_approvals')
		.update(patch)
		.eq('id', approvalId)
		.is('approved_at', null)
		.is('responded_at', null)
		.is('revoked_at', null)
		.select('id');

	if (claimError) {
		return {
			ok: false,
			status: 500,
			error: 'Unable to record your quote response right now. Please try again shortly.'
		};
	}
	if (!claimedRows || claimedRows.length === 0) {
		return {
			ok: false,
			status: 409,
			error: 'This quote link has already been used or replaced.'
		};
	}
	return { ok: true };
}

interface QuoteResponseEmailDispatchSummary {
	configured: boolean;
	repSent: boolean;
	repRecipients: string[];
	repError: string | null;
	customerSent: boolean;
	customerRecipients: string[];
	customerError: string | null;
}

async function resolveQuoteResponseBranding(
	baseBranding: EmailCompanyBranding | null | undefined
): Promise<{ branding: EmailCompanyBranding | undefined; attachments: EmailAttachment[] }> {
	if (!baseBranding) return { branding: undefined, attachments: [] };
	if (!isEntraEmailConfigured()) return { branding: baseBranding, attachments: [] };
	const inlineLogo = await buildInlineCompanyLogoImage(baseBranding.logoUrl);
	return {
		branding: inlineLogo.logoCid ? { ...baseBranding, logoCid: inlineLogo.logoCid } : baseBranding,
		attachments: inlineLogo.attachment ? [inlineLogo.attachment] : []
	};
}

async function dispatchQuoteResponseEmails(params: {
	adminClient: SupabaseClient<Database>;
	lookup: Extract<PublicQuoteApprovalLookupResult, { found: true }>;
	repEmail: { subject: string; html: string; text: string };
	customerEmail: { subject: string; html: string; text: string };
	attachments?: EmailAttachment[];
}): Promise<QuoteResponseEmailDispatchSummary> {
	if (!isEntraEmailConfigured()) {
		return {
			configured: false,
			repSent: false,
			repRecipients: [],
			repError: null,
			customerSent: false,
			customerRecipients: [],
			customerError: null
		};
	}

	const { adminClient, lookup, repEmail, customerEmail, attachments } = params;
	const attachmentPayload =
		attachments && attachments.length > 0 ? { attachments } : {};
	const creatorSummary = lookup.orderCreatedBy
		? await loadOrderCreatorSummary(adminClient, lookup.orderCreatedBy).catch(() => null)
		: null;

	const repRecipients = dedupeValidEmails([
		lookup.approval.sentByEmail,
		creatorSummary?.email,
		lookup.approval.sentFromEmail
	]);
	const customerRecipients = dedupeValidEmails(lookup.approval.sentToEmails);

	let repSent = false;
	let repError: string | null = null;
	if (repRecipients.length > 0) {
		try {
			await sendEmail(
				{
					to: repRecipients,
					replyTo: customerRecipients[0] ?? null,
					subject: repEmail.subject,
					html: repEmail.html,
					text: repEmail.text,
					...attachmentPayload
				},
				{ supabase: adminClient }
			);
			repSent = true;
		} catch (err) {
			repError = err instanceof Error ? err.message : 'Failed to email sales rep.';
			console.error('[quote-response] Failed to email sales rep:', err);
		}
	}

	let customerSent = false;
	let customerError: string | null = null;
	if (customerRecipients.length > 0) {
		try {
			await sendEmail(
				{
					from: lookup.approval.sentFromEmail,
					replyTo: null,
					to: customerRecipients,
					subject: customerEmail.subject,
					html: customerEmail.html,
					text: customerEmail.text,
					...attachmentPayload
				},
				{ supabase: adminClient }
			);
			customerSent = true;
		} catch (err) {
			customerError =
				err instanceof Error ? err.message : 'Failed to email customer confirmation.';
			console.error('[quote-response] Failed to email customer confirmation:', err);
		}
	}

	return {
		configured: true,
		repSent,
		repRecipients,
		repError,
		customerSent,
		customerRecipients,
		customerError
	};
}

function buildQuoteResponseEmailHistoryEvent(params: {
	orderId: number;
	responseLabel: string;
	dispatch: QuoteResponseEmailDispatchSummary;
}): RecordOrderHistoryInput | null {
	const { orderId, responseLabel, dispatch } = params;
	if (!dispatch.configured) return null;

	const allRecipients = [...dispatch.repRecipients, ...dispatch.customerRecipients];
	if (allRecipients.length === 0) return null;

	const errors = [
		dispatch.repError ? `Sales rep email: ${dispatch.repError}` : null,
		dispatch.customerError ? `Customer confirmation: ${dispatch.customerError}` : null
	].filter((item): item is string => Boolean(item));

	if (errors.length > 0) {
		return {
			orderId,
			eventType: 'email_quote_response_failed',
			category: 'email',
			severity: 'warning',
			title: `${responseLabel} notification email failed`,
			description: errors.join('; '),
			actor: { type: 'system', name: 'Email System', role: 'system' },
			metadata: {
				recipients: allRecipients,
				warning: errors.join('; ')
			}
		};
	}

	return {
		orderId,
		eventType: 'email_quote_response_sent',
		category: 'email',
		severity: 'info',
		title: `${responseLabel} notification emails sent`,
		description: `Notified ${allRecipients.join(', ')}`,
		actor: { type: 'system', name: 'Email System', role: 'system' },
		metadata: {
			recipients: allRecipients
		}
	};
}

export const actions: Actions = {
	approve: async ({ params, request, url, getClientAddress }) => {
		const adminClient = getSupabaseAdminClient();
		if (!adminClient) {
			return fail(503, {
				action: 'approve' as QuoteResponseAction,
				error: 'Quote approval is temporarily unavailable. Please reply to your quote email instead.'
			});
		}

		const formData = await request.formData();
		const approverName = String(formData.get('approver_name') ?? '').trim();
		const purchaseOrderNumber = String(formData.get('purchase_order_number') ?? '').trim();
		const approvalNote = String(formData.get('approval_note') ?? '').trim();
		const values = { approverName, purchaseOrderNumber, approvalNote };

		if (approverName.length < 2 || approverName.length > 120) {
			return fail(400, {
				action: 'approve' as QuoteResponseAction,
				error: 'Please enter your full name (between 2 and 120 characters) to approve this quote.',
				values
			});
		}
		if (purchaseOrderNumber.length > 100) {
			return fail(400, {
				action: 'approve' as QuoteResponseAction,
				error: 'Purchase Order Number must be 100 characters or fewer.',
				values
			});
		}
		if (approvalNote.length > 1000) {
			return fail(400, {
				action: 'approve' as QuoteResponseAction,
				error: 'Notes must be 1,000 characters or fewer.',
				values
			});
		}

		const resolved = await resolveOpenQuoteApproval(adminClient, params.token);
		if (!resolved.ok) {
			return fail(resolved.status, {
				action: 'approve' as QuoteResponseAction,
				error: resolved.error,
				values
			});
		}

		const nowIso = new Date().toISOString();
		const { clientIp, userAgent } = extractClientMetadata(request, getClientAddress);
		const claim = await claimOpenQuoteApproval(adminClient, resolved.lookup.approval.id, {
			approved_at: nowIso,
			approved_by_name: approverName,
			approved_po_number: purchaseOrderNumber || null,
			approval_note: approvalNote || null,
			approved_ip: clientIp,
			approved_user_agent: userAgent,
			response_action: 'approve',
			responded_at: nowIso,
			responded_by_name: approverName,
			response_note: approvalNote || null,
			responded_ip: clientIp,
			responded_user_agent: userAgent
		});
		if (!claim.ok) {
			return fail(claim.status, {
				action: 'approve' as QuoteResponseAction,
				error: claim.error,
				values
			});
		}

		const orderPatch: { status: string; purchase_order_number?: string } = {
			status: 'Quote Approved'
		};
		if (purchaseOrderNumber) {
			orderPatch.purchase_order_number = purchaseOrderNumber;
		}
		await adminClient.from('orders').update(orderPatch).eq('id', resolved.lookup.approval.orderId);

		const effectivePo =
			purchaseOrderNumber || resolved.lookup.preview.purchaseOrderNumber || null;

		const canUpdateToCancelled = !isOrderMaropostSourceOfTruth({
			status: resolved.lookup.orderStatus,
			maropostOrderId: resolved.lookup.orderMaropostId
		});

		let cancelStatusUpdateError: { message: string } | null = null;
		if (canUpdateToCancelled && resolved.lookup.orderStatus !== 'Cancelled') {
			const { error: statusUpdateErr } = await adminClient
				.from('orders')
				.update({ status: 'Cancelled' })
				.eq('id', resolved.lookup.approval.orderId);
			if (statusUpdateErr) {
				cancelStatusUpdateError = { message: statusUpdateErr.message };
			}
		}

		const { branding: companyBranding, attachments: emailAttachments } =
			await resolveQuoteResponseBranding(resolved.lookup.preview.companyBranding);

		const emailDispatch = await dispatchQuoteResponseEmails({
			adminClient,
			lookup: resolved.lookup,
			attachments: emailAttachments,
			repEmail: buildQuoteApprovedRepEmail({
				orderId: resolved.lookup.preview.orderId,
				orderNumber: resolved.lookup.preview.orderNumber,
				orderType: resolved.lookup.preview.orderType,
				customerDisplayName: resolved.lookup.preview.customerDisplayName,
				approverName,
				purchaseOrderNumber: effectivePo,
				approvalNote: approvalNote || null,
				approvedAt: nowIso,
				grandTotal: resolved.lookup.preview.grandTotal,
				taxAmount: resolved.lookup.preview.taxAmount,
				taxInclusive: resolved.lookup.preview.taxInclusive,
				orderUrl: `${url.origin}/admin/orders/${resolved.lookup.preview.orderId}`,
				companyBranding
			}),
			customerEmail: buildQuoteApprovedCustomerEmail({
				orderNumber: resolved.lookup.preview.orderNumber,
				customerDisplayName: resolved.lookup.preview.customerDisplayName,
				approverName,
				purchaseOrderNumber: effectivePo,
				approvalNote: approvalNote || null,
				approvedAt: nowIso,
				grandTotal: resolved.lookup.preview.grandTotal,
				taxAmount: resolved.lookup.preview.taxAmount,
				taxInclusive: resolved.lookup.preview.taxInclusive,
				senderName: resolved.lookup.approval.sentByName,
				senderEmail: resolved.lookup.approval.sentFromEmail,
				companyBranding
			})
		});

		const approveHistoryEvents: RecordOrderHistoryInput[] = [
			{
				orderId: resolved.lookup.approval.orderId,
				eventType: 'quote_approved',
				category: 'quote',
				severity: 'success',
				title: 'Customer approved quote',
				description: approvalNote || (purchaseOrderNumber ? `PO #: ${purchaseOrderNumber}` : null),
				actor: {
					type: 'customer',
					name: approverName,
					role: 'customer'
				},
				occurredAt: nowIso,
				metadata: {
					approvalId: resolved.lookup.approval.id,
					quoteLogId: resolved.lookup.approval.quoteLogId,
					responseAction: 'approve',
					previousStatus: resolved.lookup.orderStatus,
					nextStatus: 'Quote Approved',
					purchaseOrderNumber: purchaseOrderNumber || null,
					note: approvalNote || null
				}
			}
		];
		const approveEmailEvent = buildQuoteResponseEmailHistoryEvent({
			orderId: resolved.lookup.approval.orderId,
			responseLabel: 'Quote approval',
			dispatch: emailDispatch
		});
		if (approveEmailEvent) approveHistoryEvents.push(approveEmailEvent);
		await recordOrderHistoryEvents(adminClient, approveHistoryEvents);

		return {
			approved: true,
			action: 'approve' as QuoteResponseAction,
			approverName,
			approvedAt: nowIso
		};
	},

	requestAdjustment: async ({ params, request, url, getClientAddress }) => {
		const adminClient = getSupabaseAdminClient();
		if (!adminClient) {
			return fail(503, {
				action: 'adjust' as QuoteResponseAction,
				error:
					'Adjustment requests are temporarily unavailable. Please reply to your quote email instead.'
			});
		}

		const formData = await request.formData();
		const responderName = String(formData.get('responder_name') ?? '').trim();
		const adjustmentDetails = String(formData.get('adjustment_details') ?? '').trim();
		const values = { responderName, adjustmentDetails };

		if (responderName.length < 2 || responderName.length > 120) {
			return fail(400, {
				action: 'adjust' as QuoteResponseAction,
				error: 'Please enter your name (between 2 and 120 characters).',
				values
			});
		}
		if (adjustmentDetails.length < 5 || adjustmentDetails.length > 2000) {
			return fail(400, {
				action: 'adjust' as QuoteResponseAction,
				error:
					'Please explain the adjustments you would like requested (between 5 and 2,000 characters).',
				values
			});
		}

		const resolved = await resolveOpenQuoteApproval(adminClient, params.token);
		if (!resolved.ok) {
			return fail(resolved.status, {
				action: 'adjust' as QuoteResponseAction,
				error: resolved.error,
				values
			});
		}

		const nowIso = new Date().toISOString();
		const { clientIp, userAgent } = extractClientMetadata(request, getClientAddress);
		const claim = await claimOpenQuoteApproval(adminClient, resolved.lookup.approval.id, {
			response_action: 'adjust',
			responded_at: nowIso,
			responded_by_name: responderName,
			response_note: adjustmentDetails,
			responded_ip: clientIp,
			responded_user_agent: userAgent
		});
		if (!claim.ok) {
			return fail(claim.status, {
				action: 'adjust' as QuoteResponseAction,
				error: claim.error,
				values
			});
		}

		const { error: statusUpdateError } = await adminClient
			.from('orders')
			.update({ status: 'Quote Adjustment' })
			.eq('id', resolved.lookup.approval.orderId);

		const canUpdateToCancelled = !isOrderMaropostSourceOfTruth({
			status: resolved.lookup.orderStatus,
			maropostOrderId: resolved.lookup.orderMaropostId
		});

		let cancelStatusUpdateError: { message: string } | null = null;
		if (canUpdateToCancelled && resolved.lookup.orderStatus !== 'Cancelled') {
			const { error: statusUpdateErr } = await adminClient
				.from('orders')
				.update({ status: 'Cancelled' })
				.eq('id', resolved.lookup.approval.orderId);
			if (statusUpdateErr) {
				cancelStatusUpdateError = { message: statusUpdateErr.message };
			}
		}

		const { branding: companyBranding, attachments: emailAttachments } =
			await resolveQuoteResponseBranding(resolved.lookup.preview.companyBranding);

		const emailDispatch = await dispatchQuoteResponseEmails({
			adminClient,
			lookup: resolved.lookup,
			attachments: emailAttachments,
			repEmail: buildQuoteAdjustmentRepEmail({
				orderId: resolved.lookup.preview.orderId,
				orderNumber: resolved.lookup.preview.orderNumber,
				orderType: resolved.lookup.preview.orderType,
				customerDisplayName: resolved.lookup.preview.customerDisplayName,
				responderName,
				adjustmentDetails,
				respondedAt: nowIso,
				grandTotal: resolved.lookup.preview.grandTotal,
				taxAmount: resolved.lookup.preview.taxAmount,
				taxInclusive: resolved.lookup.preview.taxInclusive,
				orderUrl: `${url.origin}/admin/orders/${resolved.lookup.preview.orderId}`,
				companyBranding
			}),
			customerEmail: buildQuoteAdjustmentCustomerEmail({
				orderNumber: resolved.lookup.preview.orderNumber,
				customerDisplayName: resolved.lookup.preview.customerDisplayName,
				responderName,
				adjustmentDetails,
				respondedAt: nowIso,
				grandTotal: resolved.lookup.preview.grandTotal,
				taxAmount: resolved.lookup.preview.taxAmount,
				taxInclusive: resolved.lookup.preview.taxInclusive,
				senderName: resolved.lookup.approval.sentByName,
				senderEmail: resolved.lookup.approval.sentFromEmail,
				companyBranding
			})
		});

		const adjustHistoryEvents: RecordOrderHistoryInput[] = [
			{
				orderId: resolved.lookup.approval.orderId,
				eventType: 'quote_adjustment_requested',
				category: 'quote',
				severity: 'warning',
				title: 'Customer requested quote adjustment',
				description: adjustmentDetails,
				actor: {
					type: 'customer',
					name: responderName,
					role: 'customer'
				},
				occurredAt: nowIso,
				metadata: {
					approvalId: resolved.lookup.approval.id,
					quoteLogId: resolved.lookup.approval.quoteLogId,
					responseAction: 'adjust',
					...(!statusUpdateError && resolved.lookup.orderStatus !== 'Quote Adjustment'
						? {
								previousStatus: resolved.lookup.orderStatus,
								nextStatus: 'Quote Adjustment'
							}
						: {}),
					...(statusUpdateError
						? {
								warning: `failed to update order status to Quote Adjustment (${statusUpdateError.message})`
							}
						: {}),
					note: adjustmentDetails
				}
			}
		];
		const adjustEmailEvent = buildQuoteResponseEmailHistoryEvent({
			orderId: resolved.lookup.approval.orderId,
			responseLabel: 'Quote adjustment',
			dispatch: emailDispatch
		});
		if (adjustEmailEvent) adjustHistoryEvents.push(adjustEmailEvent);
		await recordOrderHistoryEvents(adminClient, adjustHistoryEvents);

		return {
			success: true,
			action: 'adjust' as QuoteResponseAction,
			responderName,
			respondedAt: nowIso,
			adjustmentDetails
		};
	},

	requestCancellation: async ({ params, request, url, getClientAddress }) => {
		const adminClient = getSupabaseAdminClient();
		if (!adminClient) {
			return fail(503, {
				action: 'cancel' as QuoteResponseAction,
				error:
					'Cancellation requests are temporarily unavailable. Please reply to your quote email instead.'
			});
		}

		const formData = await request.formData();
		const responderName = String(formData.get('responder_name') ?? '').trim();
		const cancellationReason = String(formData.get('cancellation_reason') ?? '').trim();
		const values = { responderName, cancellationReason };

		if (responderName.length < 2 || responderName.length > 120) {
			return fail(400, {
				action: 'cancel' as QuoteResponseAction,
				error: 'Please enter your name (between 2 and 120 characters).',
				values
			});
		}
		if (cancellationReason.length < 5 || cancellationReason.length > 2000) {
			return fail(400, {
				action: 'cancel' as QuoteResponseAction,
				error:
					'Please explain why you would like to cancel this quote (between 5 and 2,000 characters).',
				values
			});
		}

		const resolved = await resolveOpenQuoteApproval(adminClient, params.token);
		if (!resolved.ok) {
			return fail(resolved.status, {
				action: 'cancel' as QuoteResponseAction,
				error: resolved.error,
				values
			});
		}

		const nowIso = new Date().toISOString();
		const { clientIp, userAgent } = extractClientMetadata(request, getClientAddress);
		const claim = await claimOpenQuoteApproval(adminClient, resolved.lookup.approval.id, {
			response_action: 'cancel',
			responded_at: nowIso,
			responded_by_name: responderName,
			response_note: cancellationReason,
			responded_ip: clientIp,
			responded_user_agent: userAgent
		});
		if (!claim.ok) {
			return fail(claim.status, {
				action: 'cancel' as QuoteResponseAction,
				error: claim.error,
				values
			});
		}

		const canUpdateToCancelled = !isOrderMaropostSourceOfTruth({
			status: resolved.lookup.orderStatus,
			maropostOrderId: resolved.lookup.orderMaropostId
		});

		let cancelStatusUpdateError: { message: string } | null = null;
		if (canUpdateToCancelled && resolved.lookup.orderStatus !== 'Cancelled') {
			const { error: statusUpdateErr } = await adminClient
				.from('orders')
				.update({ status: 'Cancelled' })
				.eq('id', resolved.lookup.approval.orderId);
			if (statusUpdateErr) {
				cancelStatusUpdateError = { message: statusUpdateErr.message };
			}
		}

		const { branding: companyBranding, attachments: emailAttachments } =
			await resolveQuoteResponseBranding(resolved.lookup.preview.companyBranding);

		const emailDispatch = await dispatchQuoteResponseEmails({
			adminClient,
			lookup: resolved.lookup,
			attachments: emailAttachments,
			repEmail: buildQuoteCancellationRepEmail({
				orderId: resolved.lookup.preview.orderId,
				orderNumber: resolved.lookup.preview.orderNumber,
				orderType: resolved.lookup.preview.orderType,
				customerDisplayName: resolved.lookup.preview.customerDisplayName,
				responderName,
				cancellationReason,
				respondedAt: nowIso,
				grandTotal: resolved.lookup.preview.grandTotal,
				taxAmount: resolved.lookup.preview.taxAmount,
				taxInclusive: resolved.lookup.preview.taxInclusive,
				orderUrl: `${url.origin}/admin/orders/${resolved.lookup.preview.orderId}`,
				companyBranding
			}),
			customerEmail: buildQuoteCancellationCustomerEmail({
				orderNumber: resolved.lookup.preview.orderNumber,
				customerDisplayName: resolved.lookup.preview.customerDisplayName,
				responderName,
				cancellationReason,
				respondedAt: nowIso,
				grandTotal: resolved.lookup.preview.grandTotal,
				taxAmount: resolved.lookup.preview.taxAmount,
				taxInclusive: resolved.lookup.preview.taxInclusive,
				senderName: resolved.lookup.approval.sentByName,
				senderEmail: resolved.lookup.approval.sentFromEmail,
				companyBranding
			})
		});

		const cancelHistoryEvents: RecordOrderHistoryInput[] = [
			{
				orderId: resolved.lookup.approval.orderId,
				eventType: 'quote_cancellation_requested',
				category: 'quote',
				severity: 'warning',
				title: 'Customer cancelled quote',
				description: cancellationReason,
				actor: {
					type: 'customer',
					name: responderName,
					role: 'customer'
				},
				occurredAt: nowIso,
				metadata: {
					approvalId: resolved.lookup.approval.id,
					quoteLogId: resolved.lookup.approval.quoteLogId,
					responseAction: 'cancel',
					...(canUpdateToCancelled &&
					!cancelStatusUpdateError &&
					resolved.lookup.orderStatus !== 'Cancelled'
						? {
								previousStatus: resolved.lookup.orderStatus,
								nextStatus: 'Cancelled'
							}
						: {}),
					...(cancelStatusUpdateError
						? {
								warning: `failed to update order status to Cancelled (${cancelStatusUpdateError.message})`
							}
						: {}),
					note: cancellationReason
				}
			}
		];
		const cancelEmailEvent = buildQuoteResponseEmailHistoryEvent({
			orderId: resolved.lookup.approval.orderId,
			responseLabel: 'Quote cancellation',
			dispatch: emailDispatch
		});
		if (cancelEmailEvent) cancelHistoryEvents.push(cancelEmailEvent);
		await recordOrderHistoryEvents(adminClient, cancelHistoryEvents);

		return {
			success: true,
			action: 'cancel' as QuoteResponseAction,
			responderName,
			respondedAt: nowIso,
			cancellationReason
		};
	}
};
