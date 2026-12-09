import { json } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth.ts';
import { loadOrderEmails } from '#lib/server/order-email-sync.ts';
import {
	addOrderHistoryNote,
	loadOrderHistory,
	resolveHistoryActor
} from '#lib/server/order-history.ts';
import type { RequestHandler } from './$types';

function parseOrderId(raw: unknown): number | null {
	if (typeof raw === 'number') {
		return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
	}
	if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
		const parsed = Number.parseInt(raw.trim(), 10);
		return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
	}
	return null;
}

export const GET: RequestHandler = async ({ locals, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const orderId = parseOrderId(url.searchParams.get('orderId'));
	if (!orderId) {
		return json({ error: 'A valid orderId is required.' }, { status: 400 });
	}

	const { data: existingOrder, error: orderError } = await supabase
		.from('orders')
		.select('id')
		.eq('id', orderId)
		.maybeSingle();

	if (orderError) {
		return json({ error: orderError.message }, { status: 500 });
	}
	if (!existingOrder) {
		return json({ error: 'Order not found.' }, { status: 404 });
	}

	const [entries, orderEmails] = await Promise.all([
		loadOrderHistory(supabase, orderId),
		loadOrderEmails(supabase, orderId)
	]);
	return json({ ok: true, entries, orderEmails });
};

export const POST: RequestHandler = async ({ locals, request, url }) => {
	const { user, role } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	let body: { orderId?: unknown; note?: unknown };
	try {
		body = (await request.json()) as { orderId?: unknown; note?: unknown };
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const orderId = parseOrderId(body?.orderId);
	if (!orderId) {
		return json({ error: 'A valid orderId is required.' }, { status: 400 });
	}

	const note = typeof body?.note === 'string' ? body.note : '';

	const { data: existingOrder, error: orderError } = await supabase
		.from('orders')
		.select('id')
		.eq('id', orderId)
		.maybeSingle();

	if (orderError) {
		return json({ error: orderError.message }, { status: 500 });
	}
	if (!existingOrder) {
		return json({ error: 'Order not found.' }, { status: 404 });
	}

	const actor = await resolveHistoryActor(supabase, user, role);
	const result = await addOrderHistoryNote(supabase, {
		orderId,
		note,
		actor
	});

	if (!result.ok) {
		return json({ error: result.error }, { status: result.status });
	}

	return json({ ok: true, entry: result.entry }, { status: 201 });
};
