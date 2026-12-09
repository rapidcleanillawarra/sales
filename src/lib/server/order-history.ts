import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '#lib/database.types.ts';
import {
	ORDER_HISTORY_CATEGORIES,
	ORDER_HISTORY_EVENT_TYPES,
	type OrderEditSnapshot,
	type OrderHistoryActorType,
	type OrderHistoryCategory,
	type OrderHistoryEntry,
	type OrderHistoryEventType,
	type OrderHistoryMetadata,
	type OrderHistorySeverity,
	type OrderSnapshotLine
} from '#lib/orders/order-history.ts';
import type { ValidatedOrderPayload } from '#lib/orders/validation.ts';
import type { ResolvedOrderShipping } from './orders.ts';
import { getSupabaseAdminClient } from './supabase-admin.ts';

type OrderRow = Database['public']['Tables']['orders']['Row'];
type OrderLineRow = Database['public']['Tables']['order_lines']['Row'];
type HistoryRow = Database['public']['Tables']['order_history_logs']['Row'];

export interface HistoryActor {
	type: OrderHistoryActorType;
	userId?: string | null;
	name?: string | null;
	email?: string | null;
	role?: string | null;
}

export interface RecordOrderHistoryInput {
	orderId: number;
	eventType: OrderHistoryEventType;
	category: OrderHistoryCategory;
	severity?: OrderHistorySeverity;
	title: string;
	description?: string | null;
	actor?: HistoryActor;
	metadata?: OrderHistoryMetadata;
	occurredAt?: string;
}

const CATEGORY_SET = new Set<string>(ORDER_HISTORY_CATEGORIES);
const EVENT_TYPE_SET = new Set<string>(ORDER_HISTORY_EVENT_TYPES);

function normalizeCategory(raw: string): OrderHistoryCategory {
	return CATEGORY_SET.has(raw) ? (raw as OrderHistoryCategory) : 'status';
}

function normalizeEventType(raw: string): OrderHistoryEventType {
	return EVENT_TYPE_SET.has(raw) ? (raw as OrderHistoryEventType) : 'status_changed';
}

function normalizeSeverity(raw: string): OrderHistorySeverity {
	if (raw === 'success' || raw === 'warning' || raw === 'error') return raw;
	return 'info';
}

function normalizeActorType(raw: string): OrderHistoryActorType {
	if (raw === 'customer' || raw === 'system') return raw;
	return 'user';
}

function parseMetadata(raw: Json): OrderHistoryMetadata {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return {};
	}
	return raw as OrderHistoryMetadata;
}

function truncateText(value: string | null | undefined, maxLen: number): string | null {
	if (value == null) return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	return trimmed.length <= maxLen ? trimmed : `${trimmed.slice(0, maxLen - 1)}…`;
}

export function mapRowToOrderHistoryEntry(row: HistoryRow): OrderHistoryEntry {
	return {
		id: row.id,
		orderId: row.order_id,
		eventType: normalizeEventType(row.event_type),
		category: normalizeCategory(row.category),
		severity: normalizeSeverity(row.severity),
		title: row.title,
		description: row.description ?? null,
		actorType: normalizeActorType(row.actor_type),
		actorUserId: row.actor_user_id ?? null,
		actorName: row.actor_name ?? null,
		actorEmail: row.actor_email ?? null,
		actorRole: row.actor_role ?? null,
		metadata: parseMetadata(row.metadata),
		occurredAt: row.occurred_at,
		createdAt: row.created_at
	};
}

/**
 * Resolves the authenticated staff actor's display name, email, and role from `profiles`.
 */
export async function resolveHistoryActor(
	supabase: SupabaseClient<Database>,
	user: { id: string; email?: string | null },
	role: string | null | undefined
): Promise<HistoryActor> {
	const fallbackEmail = user.email?.trim() || null;
	const client = getSupabaseAdminClient() ?? supabase;

	try {
		const { data } = await client
			.from('profiles')
			.select('full_name, email')
			.eq('id', user.id)
			.maybeSingle();

		return {
			type: 'user',
			userId: user.id,
			name: data?.full_name?.trim() || null,
			email: data?.email?.trim() || fallbackEmail,
			role: role ?? null
		};
	} catch {
		return {
			type: 'user',
			userId: user.id,
			name: null,
			email: fallbackEmail,
			role: role ?? null
		};
	}
}

function toInsertPayload(
	input: RecordOrderHistoryInput
): Database['public']['Tables']['order_history_logs']['Insert'] {
	const actor = input.actor ?? { type: 'system', name: 'System', role: 'system' };
	const cleanTitle = (input.title.trim() || 'Order event').slice(0, 200);
	const cleanDescription = truncateText(input.description, 4000);
	return {
		order_id: input.orderId,
		event_type: input.eventType,
		category: input.category,
		severity: input.severity ?? 'info',
		title: cleanTitle,
		description: cleanDescription,
		actor_type: actor.type,
		actor_user_id: actor.userId ?? null,
		actor_name: truncateText(actor.name, 160),
		actor_email: truncateText(actor.email, 250),
		actor_role: truncateText(actor.role, 50),
		metadata: (input.metadata ?? {}) as NonNullable<Json>,
		...(input.occurredAt ? { occurred_at: input.occurredAt } : {})
	};
}

/**
 * Best-effort append of a single order history event. Never throws so business
 * mutations and email/Maropost flows are never disrupted by audit logging.
 */
export async function recordOrderHistoryEvent(
	supabase: SupabaseClient<Database>,
	input: RecordOrderHistoryInput
): Promise<void> {
	await recordOrderHistoryEvents(supabase, [input]);
}

/**
 * Best-effort batch append of multiple order history events.
 */
export async function recordOrderHistoryEvents(
	supabase: SupabaseClient<Database>,
	inputs: readonly RecordOrderHistoryInput[]
): Promise<void> {
	if (inputs.length === 0) return;

	const writer = getSupabaseAdminClient() ?? supabase;
	const rows = inputs.map(toInsertPayload);

	try {
		const { error } = await writer.from('order_history_logs').insert(rows);
		if (error) {
			console.error('[order-history] Failed to insert history log(s):', error.message);
		}
	} catch (err) {
		console.error('[order-history] Unexpected error inserting history log(s):', err);
	}
}

/**
 * Explicitly appends a manual staff note and returns the created entry or error.
 */
export async function addOrderHistoryNote(
	supabase: SupabaseClient<Database>,
	params: {
		orderId: number;
		note: string;
		actor: HistoryActor;
	}
): Promise<
	| { ok: true; entry: OrderHistoryEntry }
	| { ok: false; status: number; error: string }
> {
	const trimmed = params.note.trim();
	if (!trimmed) {
		return { ok: false, status: 400, error: 'Please enter a note before submitting.' };
	}
	if (trimmed.length > 2000) {
		return { ok: false, status: 400, error: 'Notes must be 2,000 characters or fewer.' };
	}

	const writer = getSupabaseAdminClient() ?? supabase;
	const { data, error } = await writer
		.from('order_history_logs')
		.insert(
			toInsertPayload({
				orderId: params.orderId,
				eventType: 'note_added',
				category: 'note',
				severity: 'info',
				title: 'Note added',
				description: trimmed,
				actor: params.actor
			})
		)
		.select('*')
		.single();

	if (error || !data) {
		return {
			ok: false,
			status: 500,
			error: error?.message ?? 'Failed to save order note.'
		};
	}

	return {
		ok: true,
		entry: mapRowToOrderHistoryEntry(data)
	};
}

/**
 * Loads newest-first order history entries for the specified order.
 */
export async function loadOrderHistory(
	supabase: SupabaseClient<Database>,
	orderId: number,
	limit = 200
): Promise<OrderHistoryEntry[]> {
	const { data, error } = await supabase
		.from('order_history_logs')
		.select('*')
		.eq('order_id', orderId)
		.order('occurred_at', { ascending: false })
		.order('id', { ascending: false })
		.limit(limit);

	if (error || !data) {
		if (error) {
			console.error('[order-history] Failed to load history logs:', error.message);
		}
		return [];
	}

	return data.map(mapRowToOrderHistoryEntry);
}

export function buildSnapshotFromDbOrder(
	order: OrderRow,
	lines: readonly OrderLineRow[]
): OrderEditSnapshot {
	return {
		order_type: order.order_type,
		sales_channel: order.sales_channel,
		doc_template: order.doc_template,
		purchase_order_number: order.purchase_order_number,
		date_required: order.date_required,
		tax_reference: order.tax_reference,
		billing_first_name: order.billing_first_name,
		billing_last_name: order.billing_last_name,
		billing_company: order.billing_company,
		billing_email: order.billing_email,
		billing_phone: order.billing_phone,
		billing_street_address: order.billing_street_address,
		billing_street_address_2: order.billing_street_address_2,
		billing_suburb_city: order.billing_suburb_city,
		billing_state: order.billing_state,
		billing_postal_code: order.billing_postal_code,
		billing_country: order.billing_country,
		shipping_first_name: order.shipping_first_name,
		shipping_last_name: order.shipping_last_name,
		shipping_company: order.shipping_company,
		shipping_phone: order.shipping_phone,
		shipping_street_address: order.shipping_street_address,
		shipping_street_address_2: order.shipping_street_address_2,
		shipping_suburb_city: order.shipping_suburb_city,
		shipping_state: order.shipping_state,
		shipping_postal_code: order.shipping_postal_code,
		shipping_country: order.shipping_country,
		customer_instructions: order.customer_instructions,
		internal_notes: order.internal_notes,
		shipping_option: order.shipping_option,
		shipping_cost: Number(order.shipping_cost ?? 0),
		tax_inclusive: Boolean(order.tax_inclusive),
		tax_rate: Number(order.tax_rate ?? 10),
		surcharge_percent: Number(order.surcharge_percent ?? 0),
		grand_total: Number(order.grand_total ?? 0),
		lines: lines.map(
			(line): OrderSnapshotLine => ({
				id: line.id,
				sku: line.sku,
				name: line.name,
				status: line.status,
				qty: Number(line.qty ?? 0),
				unit_price: Number(line.unit_price ?? 0),
				buy_price: Number(line.buy_price ?? 0),
				discount_type: line.discount_type,
				discount_percent: Number(line.discount_percent ?? 0),
				discount_amount: Number(line.discount_amount ?? 0),
				coupon_discount: Number(line.coupon_discount ?? 0),
				tax_free: Boolean(line.tax_free),
				line_note: line.line_note ?? null,
				ignore_backorder: Boolean(line.ignore_backorder)
			})
		)
	};
}

export function buildSnapshotFromValidatedOrder(
	payload: ValidatedOrderPayload,
	resolvedShipping: ResolvedOrderShipping,
	grandTotal: number
): OrderEditSnapshot {
	return {
		order_type: payload.order_type,
		sales_channel: payload.sales_channel,
		doc_template: payload.doc_template,
		purchase_order_number: payload.purchase_order_number,
		date_required: payload.date_required,
		tax_reference: payload.tax_reference,
		billing_first_name: payload.billing_first_name,
		billing_last_name: payload.billing_last_name,
		billing_company: payload.billing_company,
		billing_email: payload.billing_email,
		billing_phone: payload.billing_phone,
		billing_street_address: payload.billing_street_address,
		billing_street_address_2: payload.billing_street_address_2,
		billing_suburb_city: payload.billing_suburb_city,
		billing_state: payload.billing_state,
		billing_postal_code: payload.billing_postal_code,
		billing_country: payload.billing_country,
		shipping_first_name: payload.shipping_first_name,
		shipping_last_name: payload.shipping_last_name,
		shipping_company: payload.shipping_company,
		shipping_phone: payload.shipping_phone,
		shipping_street_address: payload.shipping_street_address,
		shipping_street_address_2: payload.shipping_street_address_2,
		shipping_suburb_city: payload.shipping_suburb_city,
		shipping_state: payload.shipping_state,
		shipping_postal_code: payload.shipping_postal_code,
		shipping_country: payload.shipping_country,
		customer_instructions: payload.customer_instructions,
		internal_notes: payload.internal_notes,
		shipping_option: resolvedShipping.shippingOption,
		shipping_cost: Number(resolvedShipping.shippingCost ?? 0),
		tax_inclusive: Boolean(payload.tax_inclusive),
		tax_rate: Number(payload.tax_rate ?? 10),
		surcharge_percent: Number(payload.surcharge_percent ?? 0),
		grand_total: Number(grandTotal ?? 0),
		lines: payload.lines.map(
			(line): OrderSnapshotLine => ({
				id: line.id,
				sku: line.sku,
				name: line.name,
				status: line.status,
				qty: Number(line.qty ?? 0),
				unit_price: Number(line.unit_price ?? 0),
				buy_price: Number(line.buy_price ?? 0),
				discount_type: line.discount_type,
				discount_percent: Number(line.discount_percent ?? 0),
				discount_amount: Number(line.discount_amount ?? 0),
				coupon_discount: Number(line.coupon_discount ?? 0),
				tax_free: Boolean(line.tax_free),
				line_note: line.line_note ?? null,
				ignore_backorder: Boolean(line.ignore_backorder)
			})
		)
	};
}
