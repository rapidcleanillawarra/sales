import { fail } from '@sveltejs/kit';
import {
	buildQuoteApprovedCustomerEmail,
	buildQuoteApprovedRepEmail,
	type QuoteApprovalState
} from '#lib/orders/quote-approval.ts';
import { loadPublicQuoteApprovalByToken } from '#lib/server/customer-quote.ts';
import { isEntraEmailConfigured, isValidEmailAddress, sendEmail } from '#lib/server/email.ts';
import { loadOrderCreatorSummary } from '#lib/server/order-notifications.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	const adminClient = getSupabaseAdminClient();
	if (!adminClient) {
		return {
			found: false as const,
			unavailable: true,
			state: 'revoked' as QuoteApprovalState
		};
	}

	const lookup = await loadPublicQuoteApprovalByToken(adminClient, params.token);
	if (!lookup.found) {
		return {
			found: false as const,
			unavailable: false,
			state: 'revoked' as QuoteApprovalState
		};
	}

	return {
		found: true as const,
		unavailable: false,
		state: lookup.state,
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

export const actions: Actions = {
	approve: async ({ params, request, url, getClientAddress }) => {
		const adminClient = getSupabaseAdminClient();
		if (!adminClient) {
			return fail(503, {
				error: 'Quote approval is temporarily unavailable. Please reply to your quote email instead.'
			});
		}

		const formData = await request.formData();
		const approverName = String(formData.get('approver_name') ?? '').trim();
		const purchaseOrderNumber = String(formData.get('purchase_order_number') ?? '').trim();
		const approvalNote = String(formData.get('approval_note') ?? '').trim();

		if (approverName.length < 2 || approverName.length > 100) {
			return fail(400, {
				error: 'Please enter your full name (between 2 and 100 characters) to approve this quote.',
				values: { approverName, purchaseOrderNumber, approvalNote }
			});
		}
		if (purchaseOrderNumber.length > 100) {
			return fail(400, {
				error: 'Purchase Order Number must be 100 characters or fewer.',
				values: { approverName, purchaseOrderNumber, approvalNote }
			});
		}
		if (approvalNote.length > 1000) {
			return fail(400, {
				error: 'Notes must be 1,000 characters or fewer.',
				values: { approverName, purchaseOrderNumber, approvalNote }
			});
		}

		const lookup = await loadPublicQuoteApprovalByToken(adminClient, params.token);
		if (!lookup.found) {
			return fail(404, {
				error: 'This quote link is invalid or could not be found.'
			});
		}

		if (lookup.state !== 'valid') {
			const messageByState: Record<Exclude<QuoteApprovalState, 'valid'>, string> = {
				already_approved: 'This quote has already been approved.',
				expired: 'This approval link has expired. Please request a refreshed quote link from your sales contact.',
				revoked: 'This approval link is no longer active because a newer quote was issued or the order was cancelled.',
				stale: 'This quote has been updated since this link was sent. Please request an updated quote email.'
			};
			return fail(409, {
				error: messageByState[lookup.state],
				values: { approverName, purchaseOrderNumber, approvalNote }
			});
		}

		const approvedAt = new Date().toISOString();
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

		const { data: claimedRows, error: claimError } = await adminClient
			.from('order_quote_approvals')
			.update({
				approved_at: approvedAt,
				approved_by_name: approverName,
				approved_po_number: purchaseOrderNumber || null,
				approval_note: approvalNote || null,
				approved_ip: clientIp,
				approved_user_agent: userAgent
			})
			.eq('id', lookup.approval.id)
			.is('approved_at', null)
			.is('revoked_at', null)
			.select('id');

		if (claimError) {
			return fail(500, {
				error: 'Unable to record quote approval right now. Please try again shortly.',
				values: { approverName, purchaseOrderNumber, approvalNote }
			});
		}

		if (!claimedRows || claimedRows.length === 0) {
			return fail(409, {
				error: 'This quote link has already been used or replaced.'
			});
		}

		const orderPatch: { status: string; purchase_order_number?: string } = {
			status: 'Approved'
		};
		if (purchaseOrderNumber) {
			orderPatch.purchase_order_number = purchaseOrderNumber;
		}

		await adminClient
			.from('orders')
			.update(orderPatch)
			.eq('id', lookup.approval.orderId);

		if (isEntraEmailConfigured()) {
			const creatorSummary = lookup.orderCreatedBy
				? await loadOrderCreatorSummary(adminClient, lookup.orderCreatedBy).catch(() => null)
				: null;

			const repRecipients = dedupeValidEmails([
				lookup.approval.sentByEmail,
				creatorSummary?.email,
				lookup.approval.sentFromEmail
			]);

			const customerRecipients = dedupeValidEmails(lookup.approval.sentToEmails);

			const effectivePo = purchaseOrderNumber || lookup.preview.purchaseOrderNumber || null;

			if (repRecipients.length > 0) {
				const repEmail = buildQuoteApprovedRepEmail({
					orderId: lookup.preview.orderId,
					orderNumber: lookup.preview.orderNumber,
					orderType: lookup.preview.orderType,
					customerDisplayName: lookup.preview.customerDisplayName,
					approverName,
					purchaseOrderNumber: effectivePo,
					approvalNote: approvalNote || null,
					approvedAt,
					grandTotal: lookup.preview.grandTotal,
					taxInclusive: lookup.preview.taxInclusive,
					orderUrl: `${url.origin}/admin/orders/${lookup.preview.orderId}`
				});

				await sendEmail(
					{
						to: repRecipients,
						replyTo: customerRecipients[0] ?? null,
						subject: repEmail.subject,
						html: repEmail.html,
						text: repEmail.text
					},
					{ supabase: adminClient }
				).catch(() => undefined);
			}

			if (customerRecipients.length > 0) {
				const customerEmail = buildQuoteApprovedCustomerEmail({
					orderNumber: lookup.preview.orderNumber,
					customerDisplayName: lookup.preview.customerDisplayName,
					approverName,
					purchaseOrderNumber: effectivePo,
					approvalNote: approvalNote || null,
					approvedAt,
					grandTotal: lookup.preview.grandTotal,
					taxInclusive: lookup.preview.taxInclusive,
					senderName: lookup.approval.sentByName,
					senderEmail: lookup.approval.sentFromEmail
				});

				await sendEmail(
					{
						from: lookup.approval.sentFromEmail,
						replyTo: null,
						to: customerRecipients,
						subject: customerEmail.subject,
						html: customerEmail.html,
						text: customerEmail.text
					},
					{ supabase: adminClient }
				).catch(() => undefined);
			}
		}

		return {
			approved: true,
			approverName,
			approvedAt
		};
	}
};
