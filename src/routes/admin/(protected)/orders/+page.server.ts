import { fail } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import {
	parseBulkOrderIds,
	partitionBulkCancelOrders,
	partitionBulkDeleteOrders
} from '#lib/orders/bulk-actions.ts';
import { isOrderLockedForRole, normalizeShippingOption } from '#lib/orders/constants.ts';
import {
	isMaropostQuoteSyncStatus,
	isOrderMaropostSourceOfTruth
} from '#lib/orders/maropost-order.ts';
import {
	normalizeOrderCreatorFilter,
	normalizeOrderListPageSize,
	normalizeOrderShowCancelledFilter,
	normalizeOrderUnreadFilter
} from '#lib/orders/list-filters-storage.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { loadAccountManagers, sanitizeSearchQuery } from '#lib/server/customers.ts';
import { syncUpdatedQuoteToMaropost } from '#lib/server/maropost-orders.ts';
import { loadUnreadOrderIdsForUser } from '#lib/server/notifications.ts';
import {
	recordOrderHistoryEvent,
	recordOrderHistoryEvents,
	resolveHistoryActor,
	type RecordOrderHistoryInput
} from '#lib/server/order-history.ts';
import { loadAllShippingOptionNames } from '#lib/server/shipping.ts';
import { getSupabaseAdminClient } from '#lib/server/supabase-admin.ts';
import type { Actions, PageServerLoad } from './$types';

export interface OrderCreatorOption {
	id: string;
	label: string;
}

const ORDER_LIST_SELECT = `
	id,
	order_number,
	parent_order_id,
	maropost_order_id,
	order_type,
	status,
	customer_id,
	billing_company,
	billing_first_name,
	billing_last_name,
	billing_email,
	shipping_company,
	shipping_first_name,
	shipping_last_name,
	purchase_order_number,
	shipping_option,
	shipping_cost,
	grand_total,
	amount_owed,
	created_at,
	created_by,
	requestor_email,
	requestor_name
` as const;

export interface OrderCreatorInfo {
	id: string;
	name: string | null;
	email: string;
}

export interface OrderListRow {
	id: number;
	order_number: string;
	parent_order_id: number | null;
	maropost_order_id: string | null;
	order_type: string;
	status: string;
	customer_id: number | null;
	billing_company: string | null;
	billing_first_name: string | null;
	billing_last_name: string | null;
	billing_email: string | null;
	shipping_company: string | null;
	shipping_first_name: string | null;
	shipping_last_name: string | null;
	purchase_order_number: string | null;
	shipping_option: string;
	shipping_cost: number;
	grand_total: number;
	amount_owed: number;
	created_at: string;
	created_by: string | null;
	requestor_email?: string | null;
	requestor_name?: string | null;
	creator: OrderCreatorInfo | null;
	backorders: OrderListRow[];
}

type RawOrderListRow = Omit<OrderListRow, 'backorders' | 'creator'>;

function mapOrderRow(row: RawOrderListRow): OrderListRow {
	return {
		id: row.id,
		order_number: row.order_number,
		parent_order_id: row.parent_order_id,
		maropost_order_id: row.maropost_order_id,
		order_type: row.order_type,
		status: row.status,
		customer_id: row.customer_id,
		billing_company: row.billing_company,
		billing_first_name: row.billing_first_name,
		billing_last_name: row.billing_last_name,
		billing_email: row.billing_email,
		shipping_company: row.shipping_company,
		shipping_first_name: row.shipping_first_name,
		shipping_last_name: row.shipping_last_name,
		purchase_order_number: row.purchase_order_number,
		shipping_option: normalizeShippingOption(row.shipping_option),
		shipping_cost: Number(row.shipping_cost ?? 0),
		grand_total: Number(row.grand_total ?? 0),
		amount_owed: Number(row.amount_owed ?? 0),
		created_at: row.created_at,
		created_by: row.created_by,
		requestor_email: row.requestor_email ?? null,
		requestor_name: row.requestor_name ?? null,
		creator: null,
		backorders: []
	};
}

function sortBackorders(rows: OrderListRow[]): OrderListRow[] {
	return [...rows].sort((a, b) => {
		const timeDiff = Date.parse(a.created_at) - Date.parse(b.created_at);
		if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;
		return a.id - b.id;
	});
}

async function attachOrderCreators(
	supabase: SupabaseClient<Database>,
	orders: OrderListRow[]
): Promise<void> {
	const creatorIdSet = new Set<string>();
	for (const order of orders) {
		const id = order.created_by?.trim();
		if (id) creatorIdSet.add(id);
		for (const backorder of order.backorders) {
			const boId = backorder.created_by?.trim();
			if (boId) creatorIdSet.add(boId);
		}
	}

	const creatorIds = Array.from(creatorIdSet);
	const creatorMap = new Map<string, OrderCreatorInfo>();

	if (creatorIds.length > 0) {
		const lookupClient = getSupabaseAdminClient() ?? supabase;
		const { data: profiles, error } = await lookupClient
			.from('profiles')
			.select('id, full_name, email')
			.in('id', creatorIds);

		if (!error && profiles) {
			for (const profile of profiles) {
				const name = profile.full_name?.trim() || null;
				const email = (profile.email ?? '').trim();
				if (!name && !email) continue;
				creatorMap.set(profile.id, {
					id: profile.id,
					name,
					email
				});
			}
		}
	}

	const resolveCreator = (order: OrderListRow): OrderCreatorInfo | null => {
		const id = order.created_by?.trim();
		if (id) {
			const matched = creatorMap.get(id);
			if (matched) return matched;
		}
		const reqEmail = order.requestor_email?.trim() || '';
		const reqName = order.requestor_name?.trim() || null;
		if (reqEmail || reqName) {
			return {
				id: id || '',
				name: reqName,
				email: reqEmail
			};
		}
		return null;
	};

	for (const order of orders) {
		order.creator = resolveCreator(order);
		for (const backorder of order.backorders) {
			backorder.creator = resolveCreator(backorder);
		}
	}
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const { user } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const q = url.searchParams.get('q')?.trim() ?? '';
	const status = url.searchParams.get('status')?.trim() ?? '';
	const shipping = url.searchParams.get('shipping')?.trim() ?? '';
	const showCancelled = normalizeOrderShowCancelledFilter(url.searchParams.get('showCancelled'));
	const unread = normalizeOrderUnreadFilter(url.searchParams.get('unread'));
	const deleted = url.searchParams.get('deleted') === '1';

	const rawCreator = url.searchParams.get('creator')?.trim() ?? '';
	const creator = normalizeOrderCreatorFilter(rawCreator);
	const creatorUserIdFilter = creator === 'all' ? null : creator;

	const rawPage = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
	const requestedPage = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
	const pageSize = normalizeOrderListPageSize(url.searchParams.get('pageSize'));

	const sanitizedQuery = sanitizeSearchQuery(q);
	const shouldGroupFromRoots = !sanitizedQuery && !status && !shipping && !unread;
	const includeCancelled = showCancelled || status === 'Cancelled' || unread;

	const unreadOrderIds = unread ? await loadUnreadOrderIdsForUser(supabase, user.id) : null;

	const buildOrdersQuery = (targetPage: number) => {
		const from = (targetPage - 1) * pageSize;
		const to = from + pageSize - 1;

		let query = supabase
			.from('orders')
			.select(ORDER_LIST_SELECT, { count: 'exact' })
			.order('created_at', { ascending: false })
			.range(from, to);

		if (unreadOrderIds !== null) {
			query = query.in('id', unreadOrderIds);
		}

		if (shouldGroupFromRoots) {
			query = query.is('parent_order_id', null);
		}

		if (creatorUserIdFilter) {
			query = query.eq('created_by', creatorUserIdFilter);
		}

		if (sanitizedQuery) {
			const pattern = `%${sanitizedQuery}%`;
			query = query.or(
				`order_number.ilike.${pattern},maropost_order_id.ilike.${pattern},billing_company.ilike.${pattern},billing_first_name.ilike.${pattern},billing_last_name.ilike.${pattern},billing_email.ilike.${pattern},shipping_company.ilike.${pattern},purchase_order_number.ilike.${pattern}`
			);
		}

		if (status) {
			query = query.eq('status', status);
		} else if (!includeCancelled) {
			query = query.neq('status', 'Cancelled');
		}

		if (shipping) {
			if (shipping.toLowerCase() === 'special shipping') {
				query = query.or('shipping_option.ilike.Special Shipping,shipping_option.ilike.Special Shipping |%');
			} else {
				query = query.eq('shipping_option', shipping);
			}
		}

		return query;
	};

	const [initialOrdersResult, shippingOptions, accountManagers] = await Promise.all([
		unreadOrderIds !== null && unreadOrderIds.length === 0
			? Promise.resolve({ data: [], count: 0, error: null })
			: buildOrdersQuery(requestedPage),
		loadAllShippingOptionNames(supabase),
		loadAccountManagers(supabase)
	]);

	let page = requestedPage;
	let { data, count, error } = initialOrdersResult;
	if (!error && typeof count === 'number') {
		if (count === 0) {
			page = 1;
		} else {
			const maxPage = Math.max(1, Math.ceil(count / pageSize));
			if (page > maxPage) {
				page = maxPage;
				const clampedResult = await buildOrdersQuery(page);
				data = clampedResult.data;
				count = clampedResult.count;
				error = clampedResult.error;
			}
		}
	}

	const creatorOptions: OrderCreatorOption[] = accountManagers.map((manager) => ({
		id: manager.id,
		label: manager.full_name?.trim() || manager.email
	}));
	if (!creatorOptions.some((opt) => opt.id === user.id)) {
		creatorOptions.unshift({
			id: user.id,
			label: user.email?.trim() || 'Me'
		});
	}

	const filters = { q, status, shipping, creator, showCancelled, unread };

	if (error) {
		return {
			orders: [] as OrderListRow[],
			shippingOptions,
			creatorOptions,
			totalCount: 0,
			page,
			pageSize,
			filters,
			deleted,
			loadError: error.message
		};
	}

	if (shouldGroupFromRoots) {
		const rootOrders = (data ?? []).map(mapOrderRow);
		if (rootOrders.length > 0) {
			let childQuery = supabase
				.from('orders')
				.select(ORDER_LIST_SELECT)
				.in(
					'parent_order_id',
					rootOrders.map((order) => order.id)
				)
				.order('created_at', { ascending: true })
				.order('id', { ascending: true });

			if (!includeCancelled) {
				childQuery = childQuery.neq('status', 'Cancelled');
			}

			const { data: childData, error: childError } = await childQuery;

			if (childError) {
				await attachOrderCreators(supabase, rootOrders);
				return {
					orders: rootOrders,
					shippingOptions,
					creatorOptions,
					totalCount: count ?? rootOrders.length,
					page,
					pageSize,
					filters,
					deleted,
					loadError: childError.message
				};
			}

			const childrenByParent = new Map<number, OrderListRow[]>();
			for (const row of childData ?? []) {
				if (row.parent_order_id === null) continue;
				const mapped = mapOrderRow(row);
				const list = childrenByParent.get(row.parent_order_id);
				if (list) {
					list.push(mapped);
				} else {
					childrenByParent.set(row.parent_order_id, [mapped]);
				}
			}

			for (const order of rootOrders) {
				order.backorders = sortBackorders(childrenByParent.get(order.id) ?? []);
			}
		}

		await attachOrderCreators(supabase, rootOrders);

		return {
			orders: rootOrders,
			shippingOptions,
			creatorOptions,
			totalCount: count ?? rootOrders.length,
			page,
			pageSize,
			filters,
			deleted,
			loadError: null
		};
	}

	const matchedOrders = (data ?? []).map(mapOrderRow);
	const matchedById = new Map(matchedOrders.map((order) => [order.id, order]));
	const topLevelOrders: OrderListRow[] = [];

	for (const order of matchedOrders) {
		if (order.parent_order_id !== null && matchedById.has(order.parent_order_id)) {
			matchedById.get(order.parent_order_id)!.backorders.push(order);
		} else {
			topLevelOrders.push(order);
		}
	}

	if (!status) {
		const rootIds = topLevelOrders
			.filter((order) => order.parent_order_id === null)
			.map((order) => order.id);

		if (rootIds.length > 0) {
			let childQuery = supabase
				.from('orders')
				.select(ORDER_LIST_SELECT)
				.in('parent_order_id', rootIds)
				.order('created_at', { ascending: true })
				.order('id', { ascending: true });

			if (!includeCancelled) {
				childQuery = childQuery.neq('status', 'Cancelled');
			}

			if (shipping) {
				if (shipping.toLowerCase() === 'special shipping') {
					childQuery = childQuery.or(
						'shipping_option.ilike.Special Shipping,shipping_option.ilike.Special Shipping |%'
					);
				} else {
					childQuery = childQuery.eq('shipping_option', shipping);
				}
			}

			const { data: childData, error: childError } = await childQuery;
			if (childError) {
				await attachOrderCreators(supabase, topLevelOrders);
				return {
					orders: topLevelOrders,
					shippingOptions,
					creatorOptions,
					totalCount: count ?? matchedOrders.length,
					page,
					pageSize,
					filters,
					deleted,
					loadError: childError.message
				};
			}

			for (const row of childData ?? []) {
				if (row.parent_order_id === null) continue;
				const parent = matchedById.get(row.parent_order_id);
				if (!parent) continue;
				if (!parent.backorders.some((existing) => existing.id === row.id)) {
					parent.backorders.push(mapOrderRow(row));
				}
			}
		}
	}

	for (const order of topLevelOrders) {
		if (order.backorders.length > 0) {
			order.backorders = sortBackorders(order.backorders);
		}
	}

	await attachOrderCreators(supabase, topLevelOrders);

	return {
		orders: topLevelOrders,
		shippingOptions,
		creatorOptions,
		totalCount: count ?? matchedOrders.length,
		page,
		pageSize,
		filters,
		deleted,
		loadError: null
	};
};

export const actions: Actions = {
	delete: async ({ request, locals, url }) => {
		const { role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const orderIdRaw = String(formData.get('orderId') ?? '').trim();
		const orderId = Number.parseInt(orderIdRaw, 10);

		if (!Number.isInteger(orderId) || orderId <= 0) {
			return fail(400, { error: 'Invalid order ID.' });
		}

		const { data: existing, error: lookupError } = await supabase
			.from('orders')
			.select('status, maropost_order_id')
			.eq('id', orderId)
			.maybeSingle();

		if (lookupError) {
			return fail(500, { error: lookupError.message });
		}
		if (
			existing &&
			isOrderMaropostSourceOfTruth({
				status: existing.status,
				maropostOrderId: existing.maropost_order_id
			})
		) {
			return fail(403, {
				error: 'This order is managed in Maropost and cannot be deleted from this app.'
			});
		}
		if (existing && isOrderLockedForRole(existing.status, role)) {
			return fail(403, {
				error: 'This order is currently Under Review and cannot be deleted by sales users.'
			});
		}

		const { error: deleteError } = await supabase.from('orders').delete().eq('id', orderId);

		if (deleteError) {
			return fail(500, { error: deleteError.message });
		}

		return { deleted: true };
	},

	bulkDelete: async ({ request, locals, url }) => {
		const { role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const orderIds = parseBulkOrderIds(formData);
		if (orderIds.length === 0) {
			return fail(400, { error: 'Select at least one order to delete.' });
		}

		const { data: rows, error: lookupError } = await supabase
			.from('orders')
			.select('id, order_number, status, maropost_order_id')
			.in('id', orderIds);

		if (lookupError) {
			return fail(500, { error: lookupError.message });
		}

		const { eligible, skipped } = partitionBulkDeleteOrders(rows ?? [], role);
		const missingCount = Math.max(0, orderIds.length - (rows?.length ?? 0));
		const skippedCount = skipped.length + missingCount;

		if (eligible.length === 0) {
			if ((rows?.length ?? 0) === 0) {
				return fail(404, { error: 'None of the selected orders were found.' });
			}
			return fail(403, {
				error: 'None of the selected orders can be deleted (locked or managed in Maropost).'
			});
		}

		const eligibleIds = eligible.map((order) => order.id);
		const { error: deleteError } = await supabase.from('orders').delete().in('id', eligibleIds);

		if (deleteError) {
			return fail(500, { error: deleteError.message });
		}

		return {
			bulkAction: 'delete' as const,
			deletedCount: eligibleIds.length,
			skippedCount,
			processedOrderIds: eligibleIds
		};
	},

	bulkCancel: async ({ request, locals, url, fetch }) => {
		const { user, role } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const orderIds = parseBulkOrderIds(formData);
		if (orderIds.length === 0) {
			return fail(400, { error: 'Select at least one order to cancel.' });
		}

		const cancellationReason = String(formData.get('cancellation_reason') ?? '').trim();
		if (cancellationReason.length > 1000) {
			return fail(400, {
				error: 'Cancellation reason must be 1,000 characters or fewer.'
			});
		}

		const { data: rows, error: lookupError } = await supabase
			.from('orders')
			.select('id, order_number, status, maropost_order_id')
			.in('id', orderIds);

		if (lookupError) {
			return fail(500, { error: lookupError.message });
		}

		const { eligible, skipped } = partitionBulkCancelOrders(rows ?? [], role);
		const missingCount = Math.max(0, orderIds.length - (rows?.length ?? 0));
		const skippedCount = skipped.length + missingCount;

		if (eligible.length === 0) {
			if ((rows?.length ?? 0) === 0) {
				return fail(404, { error: 'None of the selected orders were found.' });
			}
			return fail(409, { error: 'None of the selected orders can be cancelled.' });
		}

		const actor = await resolveHistoryActor(supabase, user, role);
		const nowIso = new Date().toISOString();

		const maropostQuoteOrders = eligible.filter(
			(order) => order.maropost_order_id && isMaropostQuoteSyncStatus(order.status)
		);
		const localOnlyOrders = eligible.filter(
			(order) => !(order.maropost_order_id && isMaropostQuoteSyncStatus(order.status))
		);

		const cancelledOrders: typeof eligible = [];
		const failedOrders: Array<{ orderNumber: string; error: string }> = [];

		if (localOnlyOrders.length > 0) {
			const localIds = localOnlyOrders.map((order) => order.id);
			const { error: updateError } = await supabase
				.from('orders')
				.update({ status: 'Cancelled' })
				.in('id', localIds);

			if (updateError) {
				for (const order of localOnlyOrders) {
					failedOrders.push({ orderNumber: order.order_number, error: updateError.message });
				}
			} else {
				cancelledOrders.push(...localOnlyOrders);
			}
		}

		for (const order of maropostQuoteOrders) {
			const writeClient = getSupabaseAdminClient() ?? supabase;
			const maropostSync = await syncUpdatedQuoteToMaropost({
				supabase,
				writeClient,
				fetch,
				orderId: order.id,
				targetStatus: 'Cancelled'
			});

			if (!maropostSync.ok) {
				await recordOrderHistoryEvent(supabase, {
					orderId: order.id,
					eventType: 'maropost_sync_failed',
					category: 'maropost',
					severity: 'error',
					title: 'Maropost quote cancellation failed',
					description: maropostSync.error,
					actor,
					metadata: { error: maropostSync.error }
				});
				failedOrders.push({ orderNumber: order.order_number, error: maropostSync.error });
			} else {
				cancelledOrders.push(order);
			}
		}

		const cancelledIds = cancelledOrders.map((order) => order.id);

		if (cancelledOrders.length > 0) {
			const writer = getSupabaseAdminClient() ?? supabase;
			await writer
				.from('order_quote_approvals')
				.update({ revoked_at: nowIso })
				.in('order_id', cancelledIds)
				.is('approved_at', null)
				.is('responded_at', null)
				.is('revoked_at', null);

			const historyInputs: RecordOrderHistoryInput[] = cancelledOrders.map((order) => ({
				orderId: order.id,
				eventType: 'status_changed',
				category: 'status',
				severity: 'warning',
				title: 'Order cancelled',
				description: cancellationReason
					? `${order.status} → Cancelled · Reason: ${cancellationReason}`
					: `${order.status} → Cancelled`,
				actor,
				occurredAt: nowIso,
				metadata: {
					previousStatus: order.status,
					nextStatus: 'Cancelled',
					note: cancellationReason || null
				}
			}));
			await recordOrderHistoryEvents(supabase, historyInputs);
		}

		if (cancelledOrders.length === 0) {
			return fail(502, {
				error:
					failedOrders.length === 1
						? failedOrders[0].error
						: `Failed to cancel ${failedOrders.length} selected orders.`
			});
		}

		return {
			bulkAction: 'cancel' as const,
			cancelledCount: cancelledOrders.length,
			skippedCount,
			failedCount: failedOrders.length,
			failedMessages: failedOrders.map((item) => `${item.orderNumber}: ${item.error}`),
			processedOrderIds: cancelledIds
		};
	}
};
