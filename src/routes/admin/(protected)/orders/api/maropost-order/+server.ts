import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { MaropostApiError } from '#lib/server/maropost.ts';
import {
	executeOrderMaropostPush,
	previewOrderMaropostSplit
} from '#lib/server/maropost-orders.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import {
	recordOrderHistoryEvent,
	recordOrderHistoryEvents,
	resolveHistoryActor,
	type RecordOrderHistoryInput
} from '#lib/server/order-history.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, url, fetch }) => {
	const { user, role } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;
	const writeClient = getSupabaseAdminClient() ?? supabase;

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const action = typeof body.action === 'string' ? body.action.trim() : '';
	const rawOrderId = body.orderId;
	const orderId =
		typeof rawOrderId === 'number' && Number.isSafeInteger(rawOrderId) && rawOrderId > 0
			? rawOrderId
			: null;

	if (!orderId) {
		return json({ error: 'A valid orderId is required.' }, { status: 400 });
	}

	try {
		if (action === 'preview') {
			const result = await previewOrderMaropostSplit({
				supabase,
				fetch,
				orderId
			});
			if (!result.ok) {
				return json({ error: result.error }, { status: result.status });
			}
			return json(result);
		}

		if (action === 'submit') {
			const holdWholeOrder = Boolean(body.holdWholeOrder);
			const ignoreBackorderLineIds = Array.isArray(body.ignoreBackorderLineIds)
				? body.ignoreBackorderLineIds.filter(
						(id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
					)
				: undefined;

			const { data: existingOrder } = await supabase
				.from('orders')
				.select('order_number, status')
				.eq('id', orderId)
				.maybeSingle();

			const actor = await resolveHistoryActor(supabase, user, role);

			const result = await executeOrderMaropostPush({
				supabase,
				writeClient,
				fetch,
				orderId,
				holdWholeOrder,
				ignoreBackorderLineIds
			});
			if (!result.ok) {
				if (existingOrder) {
					await recordOrderHistoryEvent(supabase, {
						orderId,
						eventType: 'maropost_sync_failed',
						category: 'maropost',
						severity: 'error',
						title: 'Maropost order creation failed',
						description: result.error,
						actor,
						metadata: { error: result.error }
					});
				}
				return json({ error: result.error }, { status: result.status });
			}

			const previousStatus = existingOrder?.status ?? null;
			const events: RecordOrderHistoryInput[] = [];

			if (result.action === 'held_backorder') {
				events.push({
					orderId,
					eventType: 'maropost_held_backorder',
					category: 'maropost',
					severity: 'warning',
					title: 'Held locally as Backorder',
					description: 'Moved to Backorder locally (not sent to Maropost).',
					actor,
					metadata: {
						previousStatus: previousStatus ?? undefined,
						nextStatus: result.finalStatus,
						warnings: result.warnings
					}
				});
			} else if (result.action === 'split_and_created') {
				events.push({
					orderId,
					eventType: 'maropost_order_split',
					category: 'maropost',
					severity: 'success',
					title: 'Split & created Quote in Maropost',
					description: result.childBackorder
						? `Maropost ID ${result.maropostOrderId} · Backorder ${result.childBackorder.orderNumber} created`
						: `Maropost ID ${result.maropostOrderId}`,
					actor,
					metadata: {
						previousStatus: previousStatus ?? undefined,
						nextStatus: result.finalStatus,
						maropostOrderId: result.maropostOrderId,
						childBackorder: result.childBackorder,
						warnings: result.warnings
					}
				});

				if (result.childBackorder) {
					events.push({
						orderId: result.childBackorder.id,
						eventType: 'backorder_created',
						category: 'status',
						severity: 'warning',
						title: 'Backorder created',
						description: `Split from parent order ${result.orderNumber} (Maropost ${result.maropostOrderId})`,
						actor,
						metadata: {
							orderNumber: result.childBackorder.orderNumber,
							status: 'Backorder',
							parentOrderId: orderId,
							parentOrderNumber: result.orderNumber,
							maropostOrderId: result.maropostOrderId
						}
					});
				}
			} else {
				events.push({
					orderId,
					eventType: 'maropost_order_created',
					category: 'maropost',
					severity: 'success',
					title: 'Created Quote in Maropost',
					description: `Maropost Order ID: ${result.maropostOrderId}`,
					actor,
					metadata: {
						previousStatus: previousStatus ?? undefined,
						nextStatus: result.finalStatus,
						maropostOrderId: result.maropostOrderId,
						warnings: result.warnings
					}
				});
			}

			await recordOrderHistoryEvents(supabase, events);
			return json(result);
		}

		return json({ error: 'Unsupported action. Use "preview" or "submit".' }, { status: 400 });
	} catch (err) {
		const message =
			err instanceof MaropostApiError || err instanceof Error
				? err.message
				: 'Failed to process Maropost order request.';
		const status = err instanceof MaropostApiError ? 502 : 500;
		return json({ error: message }, { status });
	}
};
