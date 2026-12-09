import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { syncOrderEmailConversations } from '#lib/server/order-email-sync.ts';
import { loadOrderCreatorSummary } from '#lib/server/order-notifications.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, url }) => {
	const { user, role } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	let body: Record<string, unknown>;
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const rawOrderId = body.orderId;
	const orderId =
		typeof rawOrderId === 'number' && Number.isSafeInteger(rawOrderId) && rawOrderId > 0
			? rawOrderId
			: null;

	if (!orderId) {
		return json({ error: 'A valid orderId is required.' }, { status: 400 });
	}

	const force = Boolean(body.force);

	const { data: order, error: lookupError } = await supabase
		.from('orders')
		.select('id, order_number, created_by, emails_last_synced_at')
		.eq('id', orderId)
		.maybeSingle();

	if (lookupError) {
		return json({ error: lookupError.message }, { status: 500 });
	}
	if (!order) {
		return json({ error: 'Order not found.' }, { status: 404 });
	}

	try {
		const [viewerSummary, creatorSummary] = await Promise.all([
			loadOrderCreatorSummary(supabase, user.id).catch(() => null),
			role !== 'sales' && order.created_by
				? loadOrderCreatorSummary(supabase, order.created_by).catch(() => null)
				: Promise.resolve(null)
		]);

		const viewerEmail = viewerSummary?.email ?? user.email ?? null;
		const creatorEmail = creatorSummary?.email ?? null;

		const result = await syncOrderEmailConversations({
			supabase,
			orderId: order.id,
			orderNumber: order.order_number,
			emailsLastSyncedAt: order.emails_last_synced_at,
			force,
			viewerRole: role,
			viewerEmail,
			creatorEmail
		});

		return json(result);
	} catch (err) {
		const message =
			err instanceof Error ? err.message : 'Failed to sync order email conversations.';
		return json({ error: message }, { status: 500 });
	}
};
