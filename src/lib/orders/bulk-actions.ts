import type { AppRole } from '#lib/auth/rbac.ts';
import { isOrderLockedForRole } from './constants.ts';
import { isOrderMaropostSourceOfTruth } from './maropost-order.ts';
import { canCancelOrder } from './status-flow.ts';

export const MAX_BULK_ORDER_IDS = 100;

export interface BulkActionOrderTarget {
	id: number;
	order_number: string;
	status: string;
	maropost_order_id: string | null;
}

export type BulkDeleteSkipReason = 'maropost' | 'locked';
export type BulkCancelSkipReason = 'already_cancelled' | 'maropost' | 'locked';

export interface BulkActionPartition<T extends BulkActionOrderTarget, R extends string> {
	eligible: T[];
	skipped: Array<{ order: T; reason: R }>;
}

export function flattenOrdersWithBackorders<T extends { id: number; backorders?: readonly T[] }>(
	orders: readonly T[],
	collapsedParents?: Readonly<Record<number, boolean>>
): T[] {
	const result: T[] = [];
	for (const order of orders) {
		result.push(order);
		if (order.backorders && order.backorders.length > 0 && !collapsedParents?.[order.id]) {
			for (const backorder of order.backorders) {
				result.push(backorder);
			}
		}
	}
	return result;
}

export function canBulkDeleteOrder(params: {
	status: string;
	role: AppRole | null | undefined;
	maropostOrderId?: string | null;
}): boolean {
	return (
		!isOrderLockedForRole(params.status, params.role) &&
		!isOrderMaropostSourceOfTruth({
			status: params.status,
			maropostOrderId: params.maropostOrderId
		})
	);
}

export function canBulkCancelOrder(params: {
	status: string;
	role: AppRole | null | undefined;
	maropostOrderId?: string | null;
}): boolean {
	return canCancelOrder(params);
}

export function partitionBulkDeleteOrders<T extends BulkActionOrderTarget>(
	orders: readonly T[],
	role: AppRole | null | undefined
): BulkActionPartition<T, BulkDeleteSkipReason> {
	const eligible: T[] = [];
	const skipped: Array<{ order: T; reason: BulkDeleteSkipReason }> = [];

	for (const order of orders) {
		if (
			isOrderMaropostSourceOfTruth({
				status: order.status,
				maropostOrderId: order.maropost_order_id
			})
		) {
			skipped.push({ order, reason: 'maropost' });
			continue;
		}
		if (isOrderLockedForRole(order.status, role)) {
			skipped.push({ order, reason: 'locked' });
			continue;
		}
		eligible.push(order);
	}

	return { eligible, skipped };
}

export function partitionBulkCancelOrders<T extends BulkActionOrderTarget>(
	orders: readonly T[],
	role: AppRole | null | undefined
): BulkActionPartition<T, BulkCancelSkipReason> {
	const eligible: T[] = [];
	const skipped: Array<{ order: T; reason: BulkCancelSkipReason }> = [];

	for (const order of orders) {
		if (
			canCancelOrder({
				status: order.status,
				role,
				maropostOrderId: order.maropost_order_id
			})
		) {
			eligible.push(order);
			continue;
		}

		if (
			isOrderMaropostSourceOfTruth({
				status: order.status,
				maropostOrderId: order.maropost_order_id
			})
		) {
			skipped.push({ order, reason: 'maropost' });
			continue;
		}

		if (order.status.trim() === 'Cancelled') {
			skipped.push({ order, reason: 'already_cancelled' });
			continue;
		}

		skipped.push({ order, reason: 'locked' });
	}

	return { eligible, skipped };
}

export function parseBulkOrderIds(formData: FormData, maxCount = MAX_BULK_ORDER_IDS): number[] {
	if (maxCount <= 0) return [];

	const seen = new Set<number>();
	const ids: number[] = [];

	for (const rawEntry of formData.getAll('orderIds')) {
		if (typeof rawEntry !== 'string') continue;
		for (const part of rawEntry.split(',')) {
			const trimmed = part.trim();
			if (!/^\d+$/.test(trimmed)) continue;
			const parsed = Number.parseInt(trimmed, 10);
			if (!Number.isSafeInteger(parsed) || parsed <= 0 || seen.has(parsed)) continue;
			seen.add(parsed);
			ids.push(parsed);
			if (ids.length >= maxCount) {
				return ids;
			}
		}
	}

	return ids;
}
