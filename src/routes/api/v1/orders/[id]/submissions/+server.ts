import { json } from '@sveltejs/kit';
import {
	AGENT_SUBMISSION_ACTIONS,
	parseAgentSubmissionAction
} from '#lib/orders/agent-api.ts';
import {
	ORDER_FIELD_LIMITS,
	ORDER_TYPE_OPTIONS,
	buildOrderCustomerDisplayName,
	type OrderType
} from '#lib/orders/constants.ts';
import { isMaropostQuoteSyncStatus } from '#lib/orders/maropost-order.ts';
import { findUnresolvedRequestedSkus } from '#lib/orders/quote-ready-email.ts';
import {
	canCancelOrder,
	canMarkQuoteApproved,
	canOverrideOrderStatus,
	canReopenCancelledOrder,
	canSubmitForReview,
	isValidOverrideTargetStatus
} from '#lib/orders/status-flow.ts';
import {
	loadOrderAndLinesByIdOrNumber,
	readAgentJsonBody,
	requireAgentApiAuth,
	resolveAgentRequestor,
	revokeOpenQuoteApprovalLinks,
	sendCustomerQuoteFromAgent,
	type OrderLineRow,
	type OrderRow
} from '#lib/server/agent-api.ts';
import {
	convertMaropostQuoteToNewOrder,
	executeOrderMaropostPush,
	previewOrderMaropostSplit,
	syncOrderFromMaropost,
	syncUpdatedQuoteToMaropost
} from '#lib/server/maropost-orders.ts';
import {
	addOrderHistoryNote,
	recordOrderHistoryEvent,
	recordOrderHistoryEvents,
	type RecordOrderHistoryInput
} from '#lib/server/order-history.ts';
import {
	notifyOrderCreatorQuoteReady,
	notifyOrderForReview
} from '#lib/server/order-notifications.ts';
import { lookupActiveProductsBySkus } from '#lib/server/products.ts';
import type { RequestHandler } from './$types';

function readBoolFlag(value: unknown, fallback: boolean): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		if (normalized === 'true' || normalized === '1' || normalized === 'on' || normalized === 'yes') {
			return true;
		}
		if (normalized === 'false' || normalized === '0' || normalized === 'off' || normalized === 'no') {
			return false;
		}
	}
	return fallback;
}

function resolveOrderType(raw: string): OrderType {
	return ORDER_TYPE_OPTIONS.includes(raw as OrderType) ? (raw as OrderType) : 'Sales Order';
}

function mapLinesForForReviewEmail(lines: readonly OrderLineRow[]) {
	return lines
		.filter((line) => Number(line.qty) > 0)
		.map((line) => ({
			sku: line.sku,
			name: line.name,
			qty: Number(line.qty ?? 0),
			unit_price: Number(line.unit_price ?? 0),
			line_total: Number(line.line_total ?? 0),
			tax_free: Boolean(line.tax_free),
			line_note: line.line_note ?? null
		}));
}

async function loadRefreshedOrder(
	supabase: Parameters<typeof loadOrderAndLinesByIdOrNumber>[0],
	orderId: number,
	fallback: OrderRow
): Promise<OrderRow> {
	const refreshed = await loadOrderAndLinesByIdOrNumber(supabase, String(orderId));
	return refreshed.ok ? refreshed.order : fallback;
}

export const POST: RequestHandler = async ({ request, params, url, fetch }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const bodyRes = await readAgentJsonBody(request);
	if (!bodyRes.ok) return bodyRes.response;
	const { body } = bodyRes;

	const requestorRes = await resolveAgentRequestor(supabase, request, body);
	if (!requestorRes.ok) return requestorRes.response;
	const { requestor } = requestorRes;

	const action = parseAgentSubmissionAction(body.action);
	if (!action) {
		return json(
			{
				ok: false,
				error: `Invalid or missing action. Allowed actions: ${AGENT_SUBMISSION_ACTIONS.join(', ')}.`
			},
			{ status: 400 }
		);
	}

	const loaded = await loadOrderAndLinesByIdOrNumber(supabase, params.id);
	if (!loaded.ok) {
		return json({ ok: false, error: loaded.error }, { status: loaded.status });
	}
	const { order: existingOrder, lines: existingLines } = loaded;
	const activeLines = existingLines.filter((line) => Number(line.qty) > 0);
	const orderType = resolveOrderType(existingOrder.order_type);
	const shouldNotify = readBoolFlag(body.notify, true);

	if (action === 'start_review') {
		if (existingOrder.status === 'Under Review') {
			return json({ ok: true, action, order: existingOrder, already_under_review: true });
		}
		if (existingOrder.status !== 'For Review') {
			return json(
				{
					ok: false,
					error: `Order is currently "${existingOrder.status}" and cannot be moved to Under Review.`
				},
				{ status: 409 }
			);
		}

		const { data: updatedRow, error: updateError } = await supabase
			.from('orders')
			.update({ status: 'Under Review' })
			.eq('id', existingOrder.id)
			.eq('status', 'For Review')
			.select('*')
			.maybeSingle();

		if (updateError) {
			return json({ ok: false, error: updateError.message }, { status: 500 });
		}
		if (!updatedRow) {
			return json(
				{ ok: false, error: 'Order status changed before review could start. Please retry.' },
				{ status: 409 }
			);
		}

		await recordOrderHistoryEvent(supabase, {
			orderId: existingOrder.id,
			eventType: 'review_started',
			category: 'status',
			severity: 'info',
			title: 'Review started',
			description: 'Status changed from For Review to Under Review',
			actor: requestor.historyActor,
			metadata: {
				previousStatus: 'For Review',
				nextStatus: 'Under Review',
				viaAgentApi: true
			}
		});

		return json({ ok: true, action, order: updatedRow });
	}

	if (action === 'mark_quote_ready') {
		if (existingOrder.status !== 'For Review' && existingOrder.status !== 'Under Review') {
			return json(
				{
					ok: false,
					error: `Orders with status "${existingOrder.status}" cannot be marked Quote Ready via mark_quote_ready.`
				},
				{ status: 409 }
			);
		}

		const lineSkus = activeLines.map((line) => line.sku).filter(Boolean);
		const activeCatalogProducts =
			lineSkus.length > 0 ? await lookupActiveProductsBySkus(supabase, lineSkus) : [];
		const unresolvedSkus = findUnresolvedRequestedSkus(
			activeLines,
			activeCatalogProducts.map((product) => product.sku)
		);
		if (unresolvedSkus.length > 0) {
			return json(
				{
					ok: false,
					error: `All "Will be requested" products must be resolved before marking as Quote Ready. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`
				},
				{ status: 400 }
			);
		}

		const { data: updatedOrder, error: updateError } = await supabase
			.from('orders')
			.update({ status: 'Quote Ready' })
			.eq('id', existingOrder.id)
			.select('*')
			.single();

		if (updateError) {
			return json({ ok: false, error: updateError.message }, { status: 500 });
		}

		const quoteReadyNotification = shouldNotify
			? await notifyOrderCreatorQuoteReady({
					supabase,
					orderId: existingOrder.id,
					orderNumber: existingOrder.order_number,
					maropostOrderId: existingOrder.maropost_order_id,
					orderType,
					customerDisplayName: buildOrderCustomerDisplayName(existingOrder),
					createdByUserId: existingOrder.created_by,
					fallbackRecipientEmail: existingOrder.requestor_email,
					fallbackRecipientName: existingOrder.requestor_name,
					reviewerUserId: requestor.matchedUserId,
					reviewerEmail: requestor.emailAddress,
					reviewerName: requestor.profileName,
					lineCount: activeLines.length,
					grandTotal: Number(existingOrder.grand_total ?? 0),
					taxAmount: Number(existingOrder.tax_amount ?? 0),
					taxInclusive: Boolean(existingOrder.tax_inclusive),
					origin: url.origin
				})
			: null;

		const events: RecordOrderHistoryInput[] = [
			{
				orderId: existingOrder.id,
				eventType: 'review_approved',
				category: 'status',
				severity: 'success',
				title: 'Review approved',
				description: `Status moved from ${existingOrder.status} to Quote Ready`,
				actor: requestor.historyActor,
				metadata: {
					previousStatus: existingOrder.status,
					nextStatus: 'Quote Ready',
					grandTotal: Number(existingOrder.grand_total ?? 0),
					viaAgentApi: true
				}
			}
		];

		if (quoteReadyNotification) {
			events.push(
				quoteReadyNotification.sent
					? {
							orderId: existingOrder.id,
							eventType: 'email_quote_ready_sent',
							category: 'email',
							severity: 'info',
							title: 'Quote Ready email sent',
							description: `Notified ${quoteReadyNotification.recipientEmail ?? 'creator'}`,
							actor: requestor.historyActor,
							metadata: {
								recipientEmail: quoteReadyNotification.recipientEmail,
								viaAgentApi: true
							}
						}
					: {
							orderId: existingOrder.id,
							eventType: 'email_quote_ready_failed',
							category: 'email',
							severity: 'warning',
							title: 'Quote Ready email not sent',
							description: quoteReadyNotification.warning ?? 'Notification email was not sent.',
							actor: requestor.historyActor,
							metadata: {
								recipientEmail: quoteReadyNotification.recipientEmail,
								warning: quoteReadyNotification.warning,
								viaAgentApi: true
							}
						}
			);
		}

		await recordOrderHistoryEvents(supabase, events);

		return json({
			ok: true,
			action,
			order: updatedOrder,
			notification: quoteReadyNotification
		});
	}

	if (action === 'submit_for_review') {
		if (
			!canSubmitForReview({
				status: existingOrder.status,
				role: 'superadmin',
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return json(
				{
					ok: false,
					error: `Orders with status "${existingOrder.status}" cannot be submitted for review.`
				},
				{ status: 409 }
			);
		}

		const nowIso = new Date().toISOString();
		const { data: updatedOrder, error: updateError } = await supabase
			.from('orders')
			.update({ status: 'For Review' })
			.eq('id', existingOrder.id)
			.select('*')
			.single();

		if (updateError) {
			return json({ ok: false, error: updateError.message }, { status: 500 });
		}

		await revokeOpenQuoteApprovalLinks(supabase, existingOrder.id, nowIso);

		const forReviewNotification = shouldNotify
			? await notifyOrderForReview({
					supabase,
					orderId: existingOrder.id,
					orderNumber: existingOrder.order_number,
					maropostOrderId: existingOrder.maropost_order_id,
					orderType,
					trigger: 'status_changed',
					previousStatus: existingOrder.status,
					customerDisplayName: buildOrderCustomerDisplayName(existingOrder),
					actorUserId: requestor.matchedUserId,
					actorEmail: requestor.emailAddress,
					actorName: requestor.profileName,
					salesChannel: existingOrder.sales_channel,
					purchaseOrderNumber: existingOrder.purchase_order_number,
					dateRequired: existingOrder.date_required,
					shippingOption: existingOrder.shipping_option,
					shippingCost: Number(existingOrder.shipping_cost ?? 0),
					lines: mapLinesForForReviewEmail(existingLines),
					grandTotal: Number(existingOrder.grand_total ?? 0),
					taxAmount: Number(existingOrder.tax_amount ?? 0),
					taxInclusive: Boolean(existingOrder.tax_inclusive),
					customerInstructions: existingOrder.customer_instructions,
					internalNotes: existingOrder.internal_notes,
					origin: url.origin
				})
			: null;

		const events: RecordOrderHistoryInput[] = [
			{
				orderId: existingOrder.id,
				eventType: 'status_changed',
				category: 'status',
				severity: 'info',
				title: 'Status changed to For Review',
				description: `${existingOrder.status} → For Review`,
				actor: requestor.historyActor,
				metadata: {
					previousStatus: existingOrder.status,
					nextStatus: 'For Review',
					viaAgentApi: true
				}
			}
		];

		if (forReviewNotification) {
			events.push(
				forReviewNotification.sent
					? {
							orderId: existingOrder.id,
							eventType: 'email_for_review_sent',
							category: 'email',
							severity: 'info',
							title: 'For Review email sent',
							description: `Notified ${forReviewNotification.recipients.join(', ')}`,
							actor: requestor.historyActor,
							metadata: {
								recipients: forReviewNotification.recipients,
								fromEmail: forReviewNotification.fromEmail ?? null,
								viaAgentApi: true
							}
						}
					: {
							orderId: existingOrder.id,
							eventType: 'email_for_review_failed',
							category: 'email',
							severity: 'warning',
							title: 'For Review email not sent',
							description: forReviewNotification.warning ?? 'Notification email was not sent.',
							actor: requestor.historyActor,
							metadata: {
								recipients: forReviewNotification.recipients,
								warning: forReviewNotification.warning,
								viaAgentApi: true
							}
						}
			);
		}

		await recordOrderHistoryEvents(supabase, events);

		return json({
			ok: true,
			action,
			order: updatedOrder,
			notification: forReviewNotification
		});
	}

	if (action === 'send_quote') {
		const quoteRes = await sendCustomerQuoteFromAgent({
			supabase,
			fetchFn: fetch,
			orderId: existingOrder.id,
			origin: url.origin,
			body,
			requestor
		});

		if (!quoteRes.ok) {
			return json({ ok: false, error: quoteRes.error }, { status: quoteRes.status });
		}

		const order = await loadRefreshedOrder(supabase, existingOrder.id, existingOrder);
		return json({
			ok: true,
			action,
			order,
			quote: {
				status: quoteRes.status,
				sent_at: quoteRes.sentAt,
				expires_at: quoteRes.expiresAt,
				approval_url: quoteRes.approvalUrl,
				quote_log_id: quoteRes.quoteLogId,
				sent_to: quoteRes.sentTo,
				to_recipients: quoteRes.toRecipients,
				cc_recipients: quoteRes.ccRecipients,
				from_email: quoteRes.fromEmail,
				brochure_count: quoteRes.brochureCount,
				warning: quoteRes.warning
			}
		});
	}

	if (action === 'mark_quote_approved') {
		if (
			!canMarkQuoteApproved({
				status: existingOrder.status,
				role: 'superadmin',
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return json(
				{
					ok: false,
					error: `Orders with status "${existingOrder.status}" cannot be marked as Quote Approved.`
				},
				{ status: 409 }
			);
		}

		const purchaseOrderNumber =
			typeof body.purchase_order_number === 'string' ? body.purchase_order_number.trim() : '';
		const approvalNote =
			typeof body.approval_note === 'string' ? body.approval_note.trim() : '';

		if (purchaseOrderNumber.length > ORDER_FIELD_LIMITS.purchase_order_number) {
			return json(
				{
					ok: false,
					error: `purchase_order_number must be ${ORDER_FIELD_LIMITS.purchase_order_number} characters or fewer.`
				},
				{ status: 400 }
			);
		}
		if (approvalNote.length > 1000) {
			return json(
				{ ok: false, error: 'approval_note must be 1,000 characters or fewer.' },
				{ status: 400 }
			);
		}

		const lineSkus = activeLines.map((line) => line.sku).filter(Boolean);
		const activeCatalogProducts =
			lineSkus.length > 0 ? await lookupActiveProductsBySkus(supabase, lineSkus) : [];
		const unresolvedSkus = findUnresolvedRequestedSkus(
			activeLines,
			activeCatalogProducts.map((product) => product.sku)
		);
		if (unresolvedSkus.length > 0) {
			return json(
				{
					ok: false,
					error: `All "Will be requested" products must be resolved before marking as Quote Approved. Unresolved SKU${unresolvedSkus.length === 1 ? '' : 's'}: ${unresolvedSkus.join(', ')}.`
				},
				{ status: 400 }
			);
		}

		const orderPatch: { status: string; purchase_order_number?: string } = {
			status: 'Quote Approved'
		};
		if (purchaseOrderNumber) {
			orderPatch.purchase_order_number = purchaseOrderNumber;
		}

		const nowIso = new Date().toISOString();
		const { data: updatedOrder, error: updateError } = await supabase
			.from('orders')
			.update(orderPatch)
			.eq('id', existingOrder.id)
			.select('*')
			.single();

		if (updateError) {
			return json({ ok: false, error: updateError.message }, { status: 500 });
		}

		await revokeOpenQuoteApprovalLinks(supabase, existingOrder.id, nowIso);

		const descParts = [
			purchaseOrderNumber ? `PO #: ${purchaseOrderNumber}` : null,
			approvalNote || null
		].filter(Boolean);

		await recordOrderHistoryEvent(supabase, {
			orderId: existingOrder.id,
			eventType: 'quote_approved',
			category: 'quote',
			severity: 'success',
			title: 'Quote marked as approved',
			description:
				descParts.length > 0
					? descParts.join(' · ')
					: `${existingOrder.status} → Quote Approved`,
			actor: requestor.historyActor,
			occurredAt: nowIso,
			metadata: {
				previousStatus: existingOrder.status,
				nextStatus: 'Quote Approved',
				manualApproval: true,
				purchaseOrderNumber: purchaseOrderNumber || null,
				note: approvalNote || null,
				viaAgentApi: true
			}
		});

		return json({ ok: true, action, order: updatedOrder });
	}

	if (action === 'preview_maropost') {
		const previewRes = await previewOrderMaropostSplit({
			supabase,
			fetch,
			orderId: existingOrder.id
		});
		if (!previewRes.ok) {
			return json({ ok: false, error: previewRes.error }, { status: previewRes.status });
		}
		return json({ ok: true, action, order: existingOrder, preview: previewRes.preview });
	}

	if (action === 'push_maropost') {
		const holdWholeOrder = readBoolFlag(body.hold_whole_order ?? body.holdWholeOrder, false);
		const rawIgnoreIds = body.ignore_backorder_line_ids ?? body.ignoreBackorderLineIds;
		const ignoreBackorderLineIds = Array.isArray(rawIgnoreIds)
			? rawIgnoreIds.filter(
					(id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
				)
			: undefined;

		const result = await executeOrderMaropostPush({
			supabase,
			writeClient: supabase,
			fetch,
			orderId: existingOrder.id,
			holdWholeOrder,
			ignoreBackorderLineIds
		});

		if (!result.ok) {
			await recordOrderHistoryEvent(supabase, {
				orderId: existingOrder.id,
				eventType: 'maropost_sync_failed',
				category: 'maropost',
				severity: 'error',
				title: 'Maropost order creation failed',
				description: result.error,
				actor: requestor.historyActor,
				metadata: { error: result.error, viaAgentApi: true }
			});
			return json({ ok: false, error: result.error }, { status: result.status });
		}

		const events: RecordOrderHistoryInput[] = [];
		if (result.action === 'held_backorder') {
			events.push({
				orderId: existingOrder.id,
				eventType: 'maropost_held_backorder',
				category: 'maropost',
				severity: 'warning',
				title: 'Held locally as Backorder',
				description: 'Moved to Backorder locally (not sent to Maropost).',
				actor: requestor.historyActor,
				metadata: {
					previousStatus: existingOrder.status,
					nextStatus: result.finalStatus,
					warnings: result.warnings,
					viaAgentApi: true
				}
			});
		} else if (result.action === 'split_and_created') {
			events.push({
				orderId: existingOrder.id,
				eventType: 'maropost_order_split',
				category: 'maropost',
				severity: 'success',
				title: 'Split & created order in Maropost',
				description: result.childBackorder
					? `Maropost ID ${result.maropostOrderId} · Backorder ${result.childBackorder.orderNumber} created`
					: `Maropost ID ${result.maropostOrderId}`,
				actor: requestor.historyActor,
				metadata: {
					previousStatus: existingOrder.status,
					nextStatus: result.finalStatus,
					maropostOrderId: result.maropostOrderId,
					childBackorder: result.childBackorder,
					warnings: result.warnings,
					viaAgentApi: true
				}
			});
			if (result.childBackorder) {
				events.push({
					orderId: result.childBackorder.id,
					eventType: 'backorder_created',
					category: 'status',
					severity: 'info',
					title: 'Backorder created from split',
					description: `Split from ${existingOrder.order_number} (Maropost ID ${result.maropostOrderId})`,
					actor: requestor.historyActor,
					metadata: {
						parentOrderId: existingOrder.id,
						parentOrderNumber: existingOrder.order_number,
						maropostOrderId: result.maropostOrderId,
						viaAgentApi: true
					}
				});
			}
		} else {
			events.push({
				orderId: existingOrder.id,
				eventType: 'maropost_order_created',
				category: 'maropost',
				severity: 'success',
				title: 'Created order in Maropost',
				description: `Maropost ID ${result.maropostOrderId}`,
				actor: requestor.historyActor,
				metadata: {
					previousStatus: existingOrder.status,
					nextStatus: result.finalStatus,
					maropostOrderId: result.maropostOrderId,
					warnings: result.warnings,
					viaAgentApi: true
				}
			});
		}
		await recordOrderHistoryEvents(supabase, events);

		const order = await loadRefreshedOrder(supabase, existingOrder.id, existingOrder);
		return json({ ok: true, action, order, maropost_result: result });
	}

	if (action === 'convert_quote_to_new') {
		const result = await convertMaropostQuoteToNewOrder({
			supabase,
			writeClient: supabase,
			fetch,
			orderId: existingOrder.id
		});

		if (!result.ok) {
			if (result.status !== 404 && result.status !== 400) {
				await recordOrderHistoryEvent(supabase, {
					orderId: existingOrder.id,
					eventType: 'maropost_sync_failed',
					category: 'maropost',
					severity: 'error',
					title: 'Failed to change Maropost Quote to New',
					description: result.error,
					actor: requestor.historyActor,
					metadata: { error: result.error, viaAgentApi: true }
				});
			}
			return json({ ok: false, error: result.error }, { status: result.status });
		}

		await recordOrderHistoryEvents(supabase, [
			{
				orderId: existingOrder.id,
				eventType: 'status_changed',
				category: 'status',
				severity: 'info',
				title: 'Status changed to New',
				description: `${result.previousStatus} → New`,
				actor: requestor.historyActor,
				metadata: {
					previousStatus: result.previousStatus,
					nextStatus: 'New',
					maropostOrderId: result.maropostOrderId,
					viaAgentApi: true
				}
			},
			{
				orderId: existingOrder.id,
				eventType: 'maropost_quote_updated',
				category: 'maropost',
				severity: 'success',
				title: 'Converted Maropost Quote to New order',
				description: result.alreadyNewInMaropost
					? `Maropost Order ID: ${result.maropostOrderId} (already New in Maropost)`
					: `Maropost Order ID: ${result.maropostOrderId} (${result.previousStatus} → New)`,
				actor: requestor.historyActor,
				metadata: {
					previousStatus: result.previousStatus,
					nextStatus: 'New',
					maropostOrderId: result.maropostOrderId,
					warnings: result.warnings,
					viaAgentApi: true
				}
			}
		]);

		const order = await loadRefreshedOrder(supabase, existingOrder.id, existingOrder);
		return json({ ok: true, action, order, maropost_result: result });
	}

	if (action === 'sync_from_maropost') {
		const pullResult = await syncOrderFromMaropost({
			supabase,
			writeClient: supabase,
			fetch,
			order: existingOrder,
			existingLines
		});
		if (!pullResult.ok) {
			return json({ ok: false, error: pullResult.error }, { status: 502 });
		}
		if (pullResult.skipped) {
			return json({
				ok: true,
				action,
				order: existingOrder,
				lines: existingLines,
				sync: { skipped: true, changed: false }
			});
		}
		return json({
			ok: true,
			action,
			order: pullResult.updatedOrder,
			lines: pullResult.updatedLines,
			sync: {
				skipped: false,
				changed: pullResult.changed,
				statusChanged: pullResult.statusChanged,
				previousStatus: pullResult.previousStatus,
				nextStatus: pullResult.nextStatus,
				rawMaropostStatus: pullResult.rawMaropostStatus,
				changeSummary: pullResult.changeSummary,
				syncedAt: pullResult.syncedAt
			}
		});
	}

	if (action === 'cancel') {
		if (
			!canCancelOrder({
				status: existingOrder.status,
				role: 'superadmin',
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return json(
				{
					ok: false,
					error: `Orders with status "${existingOrder.status}" cannot be cancelled here.`
				},
				{ status: 409 }
			);
		}

		const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
		if (reason.length > 1000) {
			return json(
				{ ok: false, error: 'reason must be 1,000 characters or fewer.' },
				{ status: 400 }
			);
		}

		const nowIso = new Date().toISOString();

		if (existingOrder.maropost_order_id && isMaropostQuoteSyncStatus(existingOrder.status)) {
			const maropostSync = await syncUpdatedQuoteToMaropost({
				supabase,
				writeClient: supabase,
				fetch,
				orderId: existingOrder.id,
				targetStatus: 'Cancelled'
			});

			if (!maropostSync.ok) {
				await recordOrderHistoryEvent(supabase, {
					orderId: existingOrder.id,
					eventType: 'maropost_sync_failed',
					category: 'maropost',
					severity: 'error',
					title: 'Maropost quote cancellation failed',
					description: maropostSync.error,
					actor: requestor.historyActor,
					metadata: { error: maropostSync.error, viaAgentApi: true }
				});
				return json({ ok: false, error: maropostSync.error }, { status: maropostSync.status });
			}
		} else {
			const { error: updateError } = await supabase
				.from('orders')
				.update({ status: 'Cancelled' })
				.eq('id', existingOrder.id);
			if (updateError) {
				return json({ ok: false, error: updateError.message }, { status: 500 });
			}
		}

		await revokeOpenQuoteApprovalLinks(supabase, existingOrder.id, nowIso);

		await recordOrderHistoryEvent(supabase, {
			orderId: existingOrder.id,
			eventType: 'status_changed',
			category: 'status',
			severity: 'warning',
			title: 'Order cancelled',
			description: reason
				? `${existingOrder.status} → Cancelled · Reason: ${reason}`
				: `${existingOrder.status} → Cancelled`,
			actor: requestor.historyActor,
			occurredAt: nowIso,
			metadata: {
				previousStatus: existingOrder.status,
				nextStatus: 'Cancelled',
				note: reason || null,
				viaAgentApi: true
			}
		});

		const order = await loadRefreshedOrder(supabase, existingOrder.id, existingOrder);
		return json({ ok: true, action, order });
	}

	if (action === 'reopen') {
		if (
			!canReopenCancelledOrder({
				status: existingOrder.status,
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return json(
				{
					ok: false,
					error: `Orders with status "${existingOrder.status}" cannot be reopened.`
				},
				{ status: 409 }
			);
		}

		const { data: updatedOrder, error: updateError } = await supabase
			.from('orders')
			.update({ status: 'For Review' })
			.eq('id', existingOrder.id)
			.select('*')
			.single();

		if (updateError) {
			return json({ ok: false, error: updateError.message }, { status: 500 });
		}

		const forReviewNotification = shouldNotify
			? await notifyOrderForReview({
					supabase,
					orderId: existingOrder.id,
					orderNumber: existingOrder.order_number,
					maropostOrderId: existingOrder.maropost_order_id,
					orderType,
					trigger: 'status_changed',
					previousStatus: 'Cancelled',
					customerDisplayName: buildOrderCustomerDisplayName(existingOrder),
					actorUserId: requestor.matchedUserId,
					actorEmail: requestor.emailAddress,
					actorName: requestor.profileName,
					salesChannel: existingOrder.sales_channel,
					purchaseOrderNumber: existingOrder.purchase_order_number,
					dateRequired: existingOrder.date_required,
					shippingOption: existingOrder.shipping_option,
					shippingCost: Number(existingOrder.shipping_cost ?? 0),
					lines: mapLinesForForReviewEmail(existingLines),
					grandTotal: Number(existingOrder.grand_total ?? 0),
					taxAmount: Number(existingOrder.tax_amount ?? 0),
					taxInclusive: Boolean(existingOrder.tax_inclusive),
					customerInstructions: existingOrder.customer_instructions,
					internalNotes: existingOrder.internal_notes,
					origin: url.origin
				})
			: null;

		const events: RecordOrderHistoryInput[] = [
			{
				orderId: existingOrder.id,
				eventType: 'status_changed',
				category: 'status',
				severity: 'info',
				title: 'Order reopened for review',
				description: 'Cancelled → For Review',
				actor: requestor.historyActor,
				metadata: {
					previousStatus: 'Cancelled',
					nextStatus: 'For Review',
					reopened: true,
					viaAgentApi: true
				}
			}
		];

		if (forReviewNotification) {
			events.push(
				forReviewNotification.sent
					? {
							orderId: existingOrder.id,
							eventType: 'email_for_review_sent',
							category: 'email',
							severity: 'info',
							title: 'For Review email sent',
							description: `Notified ${forReviewNotification.recipients.join(', ')}`,
							actor: requestor.historyActor,
							metadata: {
								recipients: forReviewNotification.recipients,
								fromEmail: forReviewNotification.fromEmail ?? null,
								viaAgentApi: true
							}
						}
					: {
							orderId: existingOrder.id,
							eventType: 'email_for_review_failed',
							category: 'email',
							severity: 'warning',
							title: 'For Review email not sent',
							description: forReviewNotification.warning ?? 'Notification email was not sent.',
							actor: requestor.historyActor,
							metadata: {
								recipients: forReviewNotification.recipients,
								warning: forReviewNotification.warning,
								viaAgentApi: true
							}
						}
			);
		}

		await recordOrderHistoryEvents(supabase, events);

		return json({
			ok: true,
			action,
			order: updatedOrder,
			notification: forReviewNotification
		});
	}

	if (action === 'override_status') {
		if (
			!canOverrideOrderStatus({
				status: existingOrder.status,
				role: 'superadmin',
				maropostOrderId: existingOrder.maropost_order_id
			})
		) {
			return json(
				{
					ok: false,
					error: 'This order is managed in Maropost and its status cannot be overridden locally.'
				},
				{ status: 403 }
			);
		}

		const targetStatus =
			typeof body.target_status === 'string' ? body.target_status.trim() : '';
		const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

		if (!isValidOverrideTargetStatus(existingOrder.status, targetStatus)) {
			return json(
				{
					ok: false,
					error: 'Please select a valid target_status different from the current status.'
				},
				{ status: 400 }
			);
		}
		if (reason.length < 3 || reason.length > 1000) {
			return json(
				{
					ok: false,
					error: 'Please provide an override reason (between 3 and 1,000 characters).'
				},
				{ status: 400 }
			);
		}

		const nowIso = new Date().toISOString();
		const { data: updatedOrder, error: updateError } = await supabase
			.from('orders')
			.update({ status: targetStatus })
			.eq('id', existingOrder.id)
			.select('*')
			.single();

		if (updateError) {
			return json({ ok: false, error: updateError.message }, { status: 500 });
		}

		if (targetStatus === 'For Review' || targetStatus === 'Cancelled') {
			await revokeOpenQuoteApprovalLinks(supabase, existingOrder.id, nowIso);
		}

		await recordOrderHistoryEvent(supabase, {
			orderId: existingOrder.id,
			eventType: 'status_changed',
			category: 'status',
			severity: 'warning',
			title: `Status overridden to ${targetStatus}`,
			description: `${existingOrder.status} → ${targetStatus} · Reason: ${reason}`,
			actor: requestor.historyActor,
			occurredAt: nowIso,
			metadata: {
				previousStatus: existingOrder.status,
				nextStatus: targetStatus,
				override: true,
				reason,
				viaAgentApi: true
			}
		});

		return json({ ok: true, action, order: updatedOrder });
	}

	// action === 'add_note'
	const note = typeof body.note === 'string' ? body.note : '';
	const noteRes = await addOrderHistoryNote(supabase, {
		orderId: existingOrder.id,
		note,
		actor: requestor.historyActor
	});

	if (!noteRes.ok) {
		return json({ ok: false, error: noteRes.error }, { status: noteRes.status });
	}

	return json({ ok: true, action, order: existingOrder, entry: noteRes.entry });
};
