import { ORDER_STATUS_OPTIONS } from './constants.ts';

export const ORDER_LIST_FILTERS_STORAGE_PREFIX = 'sales-admin:orders-list-filters';
export const ORDER_LIST_FILTERS_STORAGE_VERSION = 1;
export const ORDER_LIST_FILTER_QUERY_KEYS = [
	'q',
	'status',
	'shipping',
	'creator',
	'showCancelled',
	'unread',
	'page',
	'pageSize'
] as const;
export const ORDER_LIST_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export type OrderListPageSize = (typeof ORDER_LIST_PAGE_SIZE_OPTIONS)[number];
export const DEFAULT_ORDER_LIST_PAGE_SIZE: OrderListPageSize = 25;

export type PaginationItem = number | 'ellipsis';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OrderListFilters {
	q: string;
	status: string;
	shipping: string;
	creator: string;
	showCancelled: boolean;
	unread: boolean;
}

export const DEFAULT_ORDER_LIST_FILTERS: OrderListFilters = {
	q: '',
	status: '',
	shipping: '',
	creator: 'all',
	showCancelled: false,
	unread: false
};

export interface SavedOrderListFilters {
	version: typeof ORDER_LIST_FILTERS_STORAGE_VERSION;
	updatedAt: string;
	filters: OrderListFilters;
}

export interface NormalizeOrderListFiltersOptions {
	validStatuses?: readonly string[];
	validShippingOptions?: readonly string[];
	validCreatorIds?: readonly string[];
}

export interface LoadOrderListFiltersOptions extends NormalizeOrderListFiltersOptions {
	storage?: Storage | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveStorage(storage?: Storage | null): Storage | null {
	if (storage !== undefined) return storage;
	if (typeof window === 'undefined') return null;
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

export function buildOrderListFiltersStorageKey(userId?: string | null): string {
	const trimmed = userId?.trim();
	return trimmed
		? `${ORDER_LIST_FILTERS_STORAGE_PREFIX}:${trimmed}`
		: ORDER_LIST_FILTERS_STORAGE_PREFIX;
}

export function normalizeOrderCreatorFilter(raw?: string | null): string {
	const trimmed = typeof raw === 'string' ? raw.trim() : '';
	if (!trimmed || trimmed === 'all') return 'all';
	return UUID_RE.test(trimmed) ? trimmed : 'all';
}

export function normalizeOrderShowCancelledFilter(raw?: string | boolean | null): boolean {
	if (raw === true) return true;
	if (typeof raw !== 'string') return false;
	const trimmed = raw.trim().toLowerCase();
	return trimmed === '1' || trimmed === 'true';
}

export function normalizeOrderUnreadFilter(raw?: string | boolean | null): boolean {
	if (raw === true) return true;
	if (typeof raw !== 'string') return false;
	const trimmed = raw.trim().toLowerCase();
	return trimmed === '1' || trimmed === 'true';
}

export function normalizeOrderListFilters(
	raw?: Partial<OrderListFilters> | null,
	options?: NormalizeOrderListFiltersOptions
): OrderListFilters {
	const q = typeof raw?.q === 'string' ? raw.q.trim() : '';

	const validStatuses = options?.validStatuses ?? ORDER_STATUS_OPTIONS;
	const rawStatus = typeof raw?.status === 'string' ? raw.status.trim() : '';
	const migratedStatus = rawStatus === 'Approved' ? 'Quote Approved' : rawStatus;
	const status = migratedStatus && validStatuses.includes(migratedStatus) ? migratedStatus : '';

	const rawShipping = typeof raw?.shipping === 'string' ? raw.shipping.trim() : '';
	const shipping =
		rawShipping &&
		(!options?.validShippingOptions || options.validShippingOptions.includes(rawShipping))
			? rawShipping
			: '';

	const normalizedCreator = normalizeOrderCreatorFilter(raw?.creator);
	const creator =
		normalizedCreator !== 'all' &&
		options?.validCreatorIds &&
		!options.validCreatorIds.includes(normalizedCreator)
			? 'all'
			: normalizedCreator;

	const showCancelled = normalizeOrderShowCancelledFilter(raw?.showCancelled);
	const unread = normalizeOrderUnreadFilter(raw?.unread);

	return {
		q,
		status,
		shipping,
		creator,
		showCancelled,
		unread
	};
}

export function hasActiveOrderListFilters(filters: OrderListFilters): boolean {
	return Boolean(
		filters.q ||
			filters.status ||
			filters.shipping ||
			filters.creator !== DEFAULT_ORDER_LIST_FILTERS.creator ||
			filters.showCancelled ||
			filters.unread
	);
}

export function hasExplicitOrderListFilterParams(searchParams: Pick<URLSearchParams, 'has'>): boolean {
	return ORDER_LIST_FILTER_QUERY_KEYS.some((key) => searchParams.has(key));
}

export function normalizeOrderListPageSize(raw?: string | number | null): OrderListPageSize {
	const parsed =
		typeof raw === 'number'
			? raw
			: typeof raw === 'string' && raw.trim()
				? Number.parseInt(raw.trim(), 10)
				: Number.NaN;
	if ((ORDER_LIST_PAGE_SIZE_OPTIONS as readonly number[]).includes(parsed)) {
		return parsed as OrderListPageSize;
	}
	return DEFAULT_ORDER_LIST_PAGE_SIZE;
}

export function buildPaginationItems(currentPage: number, totalPages: number): PaginationItem[] {
	const safeTotal = Number.isFinite(totalPages) && totalPages >= 1 ? Math.floor(totalPages) : 1;
	const safeCurrent = Math.min(
		safeTotal,
		Math.max(1, Number.isFinite(currentPage) ? Math.floor(currentPage) : 1)
	);

	if (safeTotal <= 7) {
		return Array.from({ length: safeTotal }, (_, index) => index + 1);
	}

	if (safeCurrent <= 4) {
		return [1, 2, 3, 4, 5, 'ellipsis', safeTotal];
	}

	if (safeCurrent >= safeTotal - 3) {
		return [
			1,
			'ellipsis',
			safeTotal - 4,
			safeTotal - 3,
			safeTotal - 2,
			safeTotal - 1,
			safeTotal
		];
	}

	return [1, 'ellipsis', safeCurrent - 1, safeCurrent, safeCurrent + 1, 'ellipsis', safeTotal];
}

export function buildOrderListHref(
	filters: Partial<OrderListFilters>,
	options?: { page?: number; pageSize?: number; deleted?: boolean }
): string {
	const normalized = normalizeOrderListFilters(filters);
	const params = new URLSearchParams();

	if (normalized.q) params.set('q', normalized.q);
	if (normalized.status) params.set('status', normalized.status);
	if (normalized.shipping) params.set('shipping', normalized.shipping);
	if (normalized.creator && normalized.creator !== DEFAULT_ORDER_LIST_FILTERS.creator) {
		params.set('creator', normalized.creator);
	}
	if (normalized.showCancelled) {
		params.set('showCancelled', '1');
	}
	if (normalized.unread) {
		params.set('unread', '1');
	}
	if (options?.page && Number.isInteger(options.page) && options.page > 1) {
		params.set('page', String(options.page));
	}
	if (options?.pageSize !== undefined) {
		const normalizedPageSize = normalizeOrderListPageSize(options.pageSize);
		if (normalizedPageSize !== DEFAULT_ORDER_LIST_PAGE_SIZE) {
			params.set('pageSize', String(normalizedPageSize));
		}
	}
	if (options?.deleted) {
		params.set('deleted', '1');
	}

	const qs = params.toString();
	return qs ? `/admin/orders?${qs}` : '/admin/orders';
}

export function clearOrderListFilters(storageKey: string, storage?: Storage | null): void {
	const targetStorage = resolveStorage(storage);
	if (!targetStorage) return;
	try {
		targetStorage.removeItem(storageKey);
	} catch {
		// Ignore storage quota or private-mode errors
	}
}

export function loadOrderListFilters(
	storageKey: string,
	options?: LoadOrderListFiltersOptions
): OrderListFilters | null {
	const targetStorage = resolveStorage(options?.storage);
	if (!targetStorage) return null;

	let rawText: string | null = null;
	try {
		rawText = targetStorage.getItem(storageKey);
	} catch {
		return null;
	}

	if (!rawText) return null;

	try {
		const parsed: unknown = JSON.parse(rawText);
		if (
			!isRecord(parsed) ||
			parsed.version !== ORDER_LIST_FILTERS_STORAGE_VERSION ||
			!isRecord(parsed.filters)
		) {
			clearOrderListFilters(storageKey, targetStorage);
			return null;
		}

		const rawFilters: Partial<OrderListFilters> = {
			q: typeof parsed.filters.q === 'string' ? parsed.filters.q : '',
			status: typeof parsed.filters.status === 'string' ? parsed.filters.status : '',
			shipping: typeof parsed.filters.shipping === 'string' ? parsed.filters.shipping : '',
			creator: typeof parsed.filters.creator === 'string' ? parsed.filters.creator : 'all',
			showCancelled: parsed.filters.showCancelled === true,
			unread: parsed.filters.unread === true
		};

		const baseNormalized = normalizeOrderListFilters(rawFilters);
		if (!hasActiveOrderListFilters(baseNormalized)) {
			clearOrderListFilters(storageKey, targetStorage);
			return null;
		}

		const normalized = normalizeOrderListFilters(rawFilters, options);
		if (!hasActiveOrderListFilters(normalized)) {
			return null;
		}

		return normalized;
	} catch {
		clearOrderListFilters(storageKey, targetStorage);
		return null;
	}
}

export function saveOrderListFilters(
	storageKey: string,
	filters: Partial<OrderListFilters>,
	storage?: Storage | null
): OrderListFilters | null {
	const targetStorage = resolveStorage(storage);
	const normalized = normalizeOrderListFilters(filters);

	if (!hasActiveOrderListFilters(normalized)) {
		clearOrderListFilters(storageKey, targetStorage);
		return null;
	}

	if (!targetStorage) return normalized;

	const payload: SavedOrderListFilters = {
		version: ORDER_LIST_FILTERS_STORAGE_VERSION,
		updatedAt: new Date().toISOString(),
		filters: normalized
	};

	try {
		targetStorage.setItem(storageKey, JSON.stringify(payload));
		return normalized;
	} catch {
		return null;
	}
}
