import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	DEFAULT_ORDER_LIST_FILTERS,
	DEFAULT_ORDER_LIST_PAGE_SIZE,
	ORDER_LIST_FILTERS_STORAGE_PREFIX,
	ORDER_LIST_FILTERS_STORAGE_VERSION,
	buildOrderListFiltersStorageKey,
	buildOrderListHref,
	buildPaginationItems,
	clearOrderListFilters,
	hasActiveOrderListFilters,
	hasExplicitOrderListFilterParams,
	loadOrderListFilters,
	normalizeOrderCreatorFilter,
	normalizeOrderListFilters,
	normalizeOrderListPageSize,
	normalizeOrderShowCancelledFilter,
	normalizeOrderUnreadFilter,
	saveOrderListFilters
} from '../src/lib/orders/list-filters-storage.ts';

function createMemoryStorage(): Storage {
	const store = new Map<string, string>();
	return {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key: string) {
			return store.get(key) ?? null;
		},
		key(index: number) {
			return Array.from(store.keys())[index] ?? null;
		},
		removeItem(key: string) {
			store.delete(key);
		},
		setItem(key: string, value: string) {
			store.set(key, String(value));
		}
	};
}

const SALES_USER_ID = '11111111-2222-4333-8444-555555555555';
const OTHER_USER_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

describe('order list filter helpers & localStorage persistence', () => {
	it('scopes storage keys by trimmed userId and falls back to base prefix', () => {
		assert.equal(
			buildOrderListFiltersStorageKey(SALES_USER_ID),
			`${ORDER_LIST_FILTERS_STORAGE_PREFIX}:${SALES_USER_ID}`
		);
		assert.equal(
			buildOrderListFiltersStorageKey(`  ${SALES_USER_ID}  `),
			`${ORDER_LIST_FILTERS_STORAGE_PREFIX}:${SALES_USER_ID}`
		);
		assert.equal(buildOrderListFiltersStorageKey(''), ORDER_LIST_FILTERS_STORAGE_PREFIX);
		assert.equal(buildOrderListFiltersStorageKey(null), ORDER_LIST_FILTERS_STORAGE_PREFIX);
		assert.equal(buildOrderListFiltersStorageKey(undefined), ORDER_LIST_FILTERS_STORAGE_PREFIX);
	});

	it('normalizes creator filter to all unless given a valid UUID', () => {
		assert.equal(normalizeOrderCreatorFilter(undefined), 'all');
		assert.equal(normalizeOrderCreatorFilter(null), 'all');
		assert.equal(normalizeOrderCreatorFilter(''), 'all');
		assert.equal(normalizeOrderCreatorFilter('all'), 'all');
		assert.equal(normalizeOrderCreatorFilter('not-a-uuid'), 'all');
		assert.equal(normalizeOrderCreatorFilter(` ${SALES_USER_ID} `), SALES_USER_ID);
	});

	it('normalizes filters, validates statuses, and applies optional shipping/creator whitelists', () => {
		assert.deepEqual(normalizeOrderListFilters(undefined), DEFAULT_ORDER_LIST_FILTERS);

		const normalized = normalizeOrderListFilters(
			{
				q: '  SO-100  ',
				status: 'For Review',
				shipping: 'North',
				creator: SALES_USER_ID
			},
			{
				validShippingOptions: ['North', 'South'],
				validCreatorIds: [SALES_USER_ID]
			}
		);
		assert.deepEqual(normalized, {
			q: 'SO-100',
			status: 'For Review',
			shipping: 'North',
			creator: SALES_USER_ID,
			showCancelled: false,
			unread: false
		});

		const invalidDropped = normalizeOrderListFilters(
			{
				q: 'test',
				status: 'NonExistentStatus',
				shipping: 'RemovedShipping',
				creator: OTHER_USER_ID
			},
			{
				validShippingOptions: ['North'],
				validCreatorIds: [SALES_USER_ID]
			}
		);
		assert.deepEqual(invalidDropped, {
			q: 'test',
			status: '',
			shipping: '',
			creator: 'all',
			showCancelled: false,
			unread: false
		});

		assert.equal(normalizeOrderShowCancelledFilter(undefined), false);
		assert.equal(normalizeOrderShowCancelledFilter('0'), false);
		assert.equal(normalizeOrderShowCancelledFilter('1'), true);
		assert.equal(normalizeOrderShowCancelledFilter('true'), true);
		assert.equal(normalizeOrderShowCancelledFilter(true), true);
		assert.equal(normalizeOrderListFilters({ showCancelled: true }).showCancelled, true);

		assert.equal(normalizeOrderUnreadFilter(undefined), false);
		assert.equal(normalizeOrderUnreadFilter('0'), false);
		assert.equal(normalizeOrderUnreadFilter('1'), true);
		assert.equal(normalizeOrderUnreadFilter('true'), true);
		assert.equal(normalizeOrderUnreadFilter(true), true);
		assert.equal(normalizeOrderListFilters({ unread: true }).unread, true);

		for (const validStatus of ['Quote Sent', 'Quote Adjustment'] as const) {
			assert.equal(normalizeOrderListFilters({ status: validStatus }).status, validStatus);
		}
	});

	it('detects active filters and explicit query params (ignoring deleted=1)', () => {
		assert.equal(hasActiveOrderListFilters(DEFAULT_ORDER_LIST_FILTERS), false);
		assert.equal(
			hasActiveOrderListFilters({ ...DEFAULT_ORDER_LIST_FILTERS, creator: SALES_USER_ID }),
			true
		);
		assert.equal(
			hasActiveOrderListFilters({ ...DEFAULT_ORDER_LIST_FILTERS, status: 'Quote' }),
			true
		);
		assert.equal(
			hasActiveOrderListFilters({ ...DEFAULT_ORDER_LIST_FILTERS, shipping: 'North' }),
			true
		);
		assert.equal(
			hasActiveOrderListFilters({ ...DEFAULT_ORDER_LIST_FILTERS, q: 'acme' }),
			true
		);
		assert.equal(
			hasActiveOrderListFilters({ ...DEFAULT_ORDER_LIST_FILTERS, showCancelled: true }),
			true
		);
		assert.equal(
			hasActiveOrderListFilters({ ...DEFAULT_ORDER_LIST_FILTERS, unread: true }),
			true
		);

		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('')), false);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('deleted=1')), false);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('q=abc')), true);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('status=Quote')), true);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('shipping=North')), true);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('creator=all')), true);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('showCancelled=1')), true);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('unread=1')), true);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('page=2')), true);
		assert.equal(hasExplicitOrderListFilterParams(new URLSearchParams('pageSize=50')), true);
	});

	it('builds canonical order list hrefs omitting defaults and preserving page/deleted', () => {
		assert.equal(buildOrderListHref(DEFAULT_ORDER_LIST_FILTERS), '/admin/orders');
		assert.equal(
			buildOrderListHref(DEFAULT_ORDER_LIST_FILTERS, { page: 1 }),
			'/admin/orders'
		);
		assert.equal(
			buildOrderListHref(
				{
					q: 'ACME',
					status: 'Quote Ready',
					shipping: 'North',
					creator: SALES_USER_ID
				},
				{ page: 3, deleted: true }
			),
			`/admin/orders?q=ACME&status=Quote+Ready&shipping=North&creator=${SALES_USER_ID}&page=3&deleted=1`
		);
		assert.equal(
			buildOrderListHref({ creator: SALES_USER_ID }, { deleted: true }),
			`/admin/orders?creator=${SALES_USER_ID}&deleted=1`
		);
		assert.equal(
			buildOrderListHref(DEFAULT_ORDER_LIST_FILTERS, {
				page: 2,
				pageSize: DEFAULT_ORDER_LIST_PAGE_SIZE
			}),
			'/admin/orders?page=2'
		);
		assert.equal(
			buildOrderListHref(DEFAULT_ORDER_LIST_FILTERS, { page: 2, pageSize: 50 }),
			'/admin/orders?page=2&pageSize=50'
		);
		assert.equal(
			buildOrderListHref(DEFAULT_ORDER_LIST_FILTERS, { page: 1, pageSize: 10 }),
			'/admin/orders?pageSize=10'
		);
		assert.equal(
			buildOrderListHref({ showCancelled: true }),
			'/admin/orders?showCancelled=1'
		);
		assert.equal(
			buildOrderListHref({ showCancelled: true, creator: SALES_USER_ID }, { page: 2 }),
			`/admin/orders?creator=${SALES_USER_ID}&showCancelled=1&page=2`
		);
		assert.equal(
			buildOrderListHref({ unread: true }),
			'/admin/orders?unread=1'
		);
	});

	it('normalizes page sizes to allowed options and builds compact pagination items', () => {
		assert.equal(normalizeOrderListPageSize(undefined), DEFAULT_ORDER_LIST_PAGE_SIZE);
		assert.equal(normalizeOrderListPageSize(''), DEFAULT_ORDER_LIST_PAGE_SIZE);
		assert.equal(normalizeOrderListPageSize('999'), DEFAULT_ORDER_LIST_PAGE_SIZE);
		assert.equal(normalizeOrderListPageSize(10), 10);
		assert.equal(normalizeOrderListPageSize('25'), 25);
		assert.equal(normalizeOrderListPageSize('50'), 50);
		assert.equal(normalizeOrderListPageSize(100), 100);

		assert.deepEqual(buildPaginationItems(1, 1), [1]);
		assert.deepEqual(buildPaginationItems(2, 5), [1, 2, 3, 4, 5]);
		assert.deepEqual(buildPaginationItems(4, 7), [1, 2, 3, 4, 5, 6, 7]);
		assert.deepEqual(buildPaginationItems(1, 12), [1, 2, 3, 4, 5, 'ellipsis', 12]);
		assert.deepEqual(buildPaginationItems(4, 12), [1, 2, 3, 4, 5, 'ellipsis', 12]);
		assert.deepEqual(buildPaginationItems(6, 12), [1, 'ellipsis', 5, 6, 7, 'ellipsis', 12]);
		assert.deepEqual(buildPaginationItems(9, 12), [1, 'ellipsis', 8, 9, 10, 11, 12]);
		assert.deepEqual(buildPaginationItems(12, 12), [1, 'ellipsis', 8, 9, 10, 11, 12]);
	});

	it('saves, loads, and clears filter preferences in storage', () => {
		const storage = createMemoryStorage();
		const key = buildOrderListFiltersStorageKey(SALES_USER_ID);

		const saved = saveOrderListFilters(
			key,
			{
				q: '  rapid  ',
				status: 'For Review',
				shipping: 'North',
				creator: SALES_USER_ID
			},
			storage
		);
		assert.deepEqual(saved, {
			q: 'rapid',
			status: 'For Review',
			shipping: 'North',
			creator: SALES_USER_ID,
			showCancelled: false,
			unread: false
		});

		const loaded = loadOrderListFilters(key, {
			storage,
			validShippingOptions: ['North', 'South'],
			validCreatorIds: [SALES_USER_ID]
		});
		assert.deepEqual(loaded, saved);

		// Saving showCancelled persists and loads back cleanly
		const savedShowCancelled = saveOrderListFilters(key, { showCancelled: true }, storage);
		assert.deepEqual(savedShowCancelled, {
			...DEFAULT_ORDER_LIST_FILTERS,
			showCancelled: true
		});
		assert.deepEqual(loadOrderListFilters(key, { storage }), savedShowCancelled);

		// Saving default/empty filters clears storage and returns null
		const clearedBySave = saveOrderListFilters(key, DEFAULT_ORDER_LIST_FILTERS, storage);
		assert.equal(clearedBySave, null);
		assert.equal(storage.getItem(key), null);
		assert.equal(loadOrderListFilters(key, { storage }), null);

		// Save again then clear explicitly
		saveOrderListFilters(key, { creator: SALES_USER_ID }, storage);
		assert.notEqual(storage.getItem(key), null);
		clearOrderListFilters(key, storage);
		assert.equal(storage.getItem(key), null);
	});

	it('clears corrupt or version-mismatched entries and drops stale option values on load', () => {
		const storage = createMemoryStorage();
		const key = buildOrderListFiltersStorageKey(SALES_USER_ID);

		storage.setItem(key, '{not-valid-json');
		assert.equal(loadOrderListFilters(key, { storage }), null);
		assert.equal(storage.getItem(key), null);

		storage.setItem(
			key,
			JSON.stringify({
				version: ORDER_LIST_FILTERS_STORAGE_VERSION + 1,
				updatedAt: new Date().toISOString(),
				filters: { creator: SALES_USER_ID }
			})
		);
		assert.equal(loadOrderListFilters(key, { storage }), null);
		assert.equal(storage.getItem(key), null);

		// Stale shipping option dropped while valid status/creator preserved
		saveOrderListFilters(
			key,
			{
				status: 'Quote',
				shipping: 'Legacy Option',
				creator: SALES_USER_ID
			},
			storage
		);
		const partiallyValid = loadOrderListFilters(key, {
			storage,
			validShippingOptions: ['North'],
			validCreatorIds: [SALES_USER_ID]
		});
		assert.deepEqual(partiallyValid, {
			q: '',
			status: 'Quote',
			shipping: '',
			creator: SALES_USER_ID,
			showCancelled: false,
			unread: false
		});
	});
});
