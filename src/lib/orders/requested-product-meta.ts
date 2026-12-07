export interface SupplierOption {
	supplier_id: string;
	supplier_name: string;
}

export interface RawMaropostSupplierLike {
	ID?: unknown;
	SupplierID?: unknown;
	SupplierCompany?: unknown;
}

export interface RequestedLineProductMeta {
	brand: string;
	supplier_id: string;
	supplier_name: string;
	updatedAt: string;
}

export const REQUESTED_PRODUCT_META_STORAGE_PREFIX =
	'sales-admin:order-review-product-meta:order';
export const REQUESTED_PRODUCT_META_STORAGE_VERSION = 1;

export interface RequestedProductMetaStore {
	version: typeof REQUESTED_PRODUCT_META_STORAGE_VERSION;
	byLineId: Record<string, RequestedLineProductMeta>;
	byClientKey: Record<string, RequestedLineProductMeta>;
	bySku: Record<string, RequestedLineProductMeta>;
}

export interface SearchableDropdownOption {
	value: string;
	label: string;
	sublabel?: string;
}

/**
 * Placeholder brand options for requested ("Will be requested") products during
 * superadmin Under Review. Populate this list once official brands are provided.
 */
export const REQUESTED_PRODUCT_BRAND_OPTIONS: readonly string[] = [];

function extractNonEmptyId(value: unknown): string {
	if (value === undefined || value === null) return '';
	if (typeof value === 'string') return value.trim();
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	return '';
}

export function normalizeMaropostSuppliers(
	records: readonly RawMaropostSupplierLike[]
): SupplierOption[] {
	const deduped = new Map<string, SupplierOption>();

	for (const record of records) {
		if (!record || typeof record !== 'object') continue;

		const rawSupplierId = extractNonEmptyId(record.SupplierID);
		const rawId = extractNonEmptyId(record.ID);
		const supplier_id = rawSupplierId || rawId;

		const rawCompany =
			typeof record.SupplierCompany === 'string' ? record.SupplierCompany.trim() : '';
		const supplier_name = rawCompany || supplier_id;

		if (!supplier_id && !supplier_name) {
			continue;
		}

		const effectiveId = supplier_id || supplier_name;
		const dedupeKey = effectiveId.toLowerCase();
		const existing = deduped.get(dedupeKey);

		if (!existing) {
			deduped.set(dedupeKey, {
				supplier_id: effectiveId,
				supplier_name
			});
		} else if (
			rawCompany &&
			existing.supplier_name.toLowerCase() === existing.supplier_id.toLowerCase()
		) {
			deduped.set(dedupeKey, {
				supplier_id: existing.supplier_id,
				supplier_name: rawCompany
			});
		}
	}

	return [...deduped.values()].sort((a, b) => {
		const nameCmp = a.supplier_name.localeCompare(b.supplier_name, undefined, {
			sensitivity: 'base'
		});
		if (nameCmp !== 0) return nameCmp;
		return a.supplier_id.localeCompare(b.supplier_id, undefined, { sensitivity: 'base' });
	});
}

export function filterAndRankDropdownOptions(
	options: readonly SearchableDropdownOption[],
	rawQuery: string,
	maxResults = 100
): {
	items: SearchableDropdownOption[];
	totalMatches: number;
	truncated: boolean;
} {
	const safeMax = Math.max(1, maxResults);
	const query = rawQuery.trim().toLowerCase();

	if (!query) {
		return {
			items: options.slice(0, safeMax),
			totalMatches: options.length,
			truncated: options.length > safeMax
		};
	}

	const ranked: Array<{ option: SearchableDropdownOption; rank: number }> = [];

	for (const option of options) {
		const labelLower = option.label.toLowerCase();
		const sublabelLower = (option.sublabel ?? '').toLowerCase();

		let rank = -1;
		if (labelLower === query || (sublabelLower && sublabelLower === query)) {
			rank = 0;
		} else if (labelLower.startsWith(query)) {
			rank = 1;
		} else if (sublabelLower && sublabelLower.startsWith(query)) {
			rank = 2;
		} else if (labelLower.includes(query)) {
			rank = 3;
		} else if (sublabelLower && sublabelLower.includes(query)) {
			rank = 4;
		}

		if (rank !== -1) {
			ranked.push({ option, rank });
		}
	}

	ranked.sort((a, b) => {
		if (a.rank !== b.rank) return a.rank - b.rank;
		return a.option.label.localeCompare(b.option.label, undefined, { sensitivity: 'base' });
	});

	return {
		items: ranked.slice(0, safeMax).map((entry) => entry.option),
		totalMatches: ranked.length,
		truncated: ranked.length > safeMax
	};
}

export function buildRequestedProductMetaStorageKey(orderId: number): string {
	return `${REQUESTED_PRODUCT_META_STORAGE_PREFIX}:${orderId}`;
}

export function createEmptyRequestedProductMetaStore(): RequestedProductMetaStore {
	return {
		version: REQUESTED_PRODUCT_META_STORAGE_VERSION,
		byLineId: {},
		byClientKey: {},
		bySku: {}
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeMetaEntry(raw: unknown): RequestedLineProductMeta | null {
	if (!isRecord(raw)) return null;

	const brand = typeof raw.brand === 'string' ? raw.brand.trim() : '';
	const supplier_id = typeof raw.supplier_id === 'string' ? raw.supplier_id.trim() : '';
	const supplier_name = typeof raw.supplier_name === 'string' ? raw.supplier_name.trim() : '';

	if (!brand && !supplier_id && !supplier_name) {
		return null;
	}

	const updatedAt =
		typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
			? raw.updatedAt
			: new Date().toISOString();

	return {
		brand,
		supplier_id,
		supplier_name: supplier_name || supplier_id,
		updatedAt
	};
}

function sanitizeMetaRecordMap(raw: unknown): Record<string, RequestedLineProductMeta> {
	if (!isRecord(raw)) return {};
	const result: Record<string, RequestedLineProductMeta> = {};
	for (const [key, value] of Object.entries(raw)) {
		const trimmedKey = key.trim();
		if (!trimmedKey) continue;
		const sanitized = sanitizeMetaEntry(value);
		if (sanitized) {
			result[trimmedKey] = sanitized;
		}
	}
	return result;
}

function isStoreEmpty(store: RequestedProductMetaStore): boolean {
	return (
		Object.keys(store.byLineId).length === 0 &&
		Object.keys(store.byClientKey).length === 0 &&
		Object.keys(store.bySku).length === 0
	);
}

export function loadRequestedProductMetaMap(orderId: number): RequestedProductMetaStore {
	if (typeof window === 'undefined' || !Number.isInteger(orderId) || orderId <= 0) {
		return createEmptyRequestedProductMetaStore();
	}

	const key = buildRequestedProductMetaStorageKey(orderId);
	let rawText: string | null = null;
	try {
		rawText = window.localStorage.getItem(key);
	} catch {
		return createEmptyRequestedProductMetaStore();
	}

	if (!rawText) {
		return createEmptyRequestedProductMetaStore();
	}

	try {
		const parsed: unknown = JSON.parse(rawText);
		if (!isRecord(parsed) || parsed.version !== REQUESTED_PRODUCT_META_STORAGE_VERSION) {
			return createEmptyRequestedProductMetaStore();
		}

		return {
			version: REQUESTED_PRODUCT_META_STORAGE_VERSION,
			byLineId: sanitizeMetaRecordMap(parsed.byLineId),
			byClientKey: sanitizeMetaRecordMap(parsed.byClientKey),
			bySku: sanitizeMetaRecordMap(parsed.bySku)
		};
	} catch {
		return createEmptyRequestedProductMetaStore();
	}
}

export function saveRequestedProductMetaMap(
	orderId: number,
	store: RequestedProductMetaStore
): void {
	if (typeof window === 'undefined' || !Number.isInteger(orderId) || orderId <= 0) {
		return;
	}

	const key = buildRequestedProductMetaStorageKey(orderId);
	try {
		if (isStoreEmpty(store)) {
			window.localStorage.removeItem(key);
			return;
		}
		window.localStorage.setItem(key, JSON.stringify(store));
	} catch {
		// Ignore storage quota or private-mode errors
	}
}

export interface RequestedLineIdentity {
	id: number | null;
	clientKey: string;
	sku: string;
}

export function resolveRequestedLineMeta(
	store: RequestedProductMetaStore,
	line: RequestedLineIdentity
): RequestedLineProductMeta | null {
	if (line.id !== null) {
		const byId = store.byLineId[String(line.id)];
		if (byId) return byId;
	}

	const trimmedKey = line.clientKey.trim();
	if (trimmedKey) {
		const byKey = store.byClientKey[trimmedKey];
		if (byKey) return byKey;
	}

	const normalizedSku = line.sku.trim().toLowerCase();
	if (normalizedSku) {
		const bySku = store.bySku[normalizedSku];
		if (bySku) return bySku;
	}

	return null;
}

export function upsertRequestedLineMeta(
	store: RequestedProductMetaStore,
	line: RequestedLineIdentity,
	patch: Partial<Pick<RequestedLineProductMeta, 'brand' | 'supplier_id' | 'supplier_name'>>
): RequestedProductMetaStore {
	const existing = resolveRequestedLineMeta(store, line);
	const brand = (patch.brand !== undefined ? patch.brand : existing?.brand ?? '').trim();
	const supplier_id = (
		patch.supplier_id !== undefined ? patch.supplier_id : existing?.supplier_id ?? ''
	).trim();
	const supplier_name = (
		patch.supplier_name !== undefined ? patch.supplier_name : existing?.supplier_name ?? ''
	).trim();

	if (!brand && !supplier_id && !supplier_name) {
		return removeRequestedLineMeta(store, line);
	}

	const nextEntry: RequestedLineProductMeta = {
		brand,
		supplier_id,
		supplier_name: supplier_name || supplier_id,
		updatedAt: new Date().toISOString()
	};

	const nextByLineId = { ...store.byLineId };
	const nextByClientKey = { ...store.byClientKey };
	const nextBySku = { ...store.bySku };

	if (line.id !== null) {
		nextByLineId[String(line.id)] = nextEntry;
	}
	const trimmedKey = line.clientKey.trim();
	if (trimmedKey) {
		nextByClientKey[trimmedKey] = nextEntry;
	}
	const normalizedSku = line.sku.trim().toLowerCase();
	if (normalizedSku) {
		nextBySku[normalizedSku] = nextEntry;
	}

	return {
		version: REQUESTED_PRODUCT_META_STORAGE_VERSION,
		byLineId: nextByLineId,
		byClientKey: nextByClientKey,
		bySku: nextBySku
	};
}

export function removeRequestedLineMeta(
	store: RequestedProductMetaStore,
	line: RequestedLineIdentity
): RequestedProductMetaStore {
	const nextByLineId = { ...store.byLineId };
	const nextByClientKey = { ...store.byClientKey };
	const nextBySku = { ...store.bySku };

	if (line.id !== null) {
		delete nextByLineId[String(line.id)];
	}
	const trimmedKey = line.clientKey.trim();
	if (trimmedKey) {
		delete nextByClientKey[trimmedKey];
	}
	const normalizedSku = line.sku.trim().toLowerCase();
	if (normalizedSku) {
		delete nextBySku[normalizedSku];
	}

	return {
		version: REQUESTED_PRODUCT_META_STORAGE_VERSION,
		byLineId: nextByLineId,
		byClientKey: nextByClientKey,
		bySku: nextBySku
	};
}

export interface RawMaropostContentLike {
	ContentID?: unknown;
	ContentName?: unknown;
}

export function normalizeMaropostBrands(records: readonly RawMaropostContentLike[]): string[] {
	const deduped = new Map<string, string>();

	for (const record of records) {
		if (!record || typeof record !== 'object') continue;
		const rawName = typeof record.ContentName === 'string' ? record.ContentName.trim() : '';
		if (!rawName) continue;

		const key = rawName.toLowerCase();
		if (!deduped.has(key)) {
			deduped.set(key, rawName);
		}
	}

	return [...deduped.values()].sort((a, b) =>
		a.localeCompare(b, undefined, { sensitivity: 'base' })
	);
}

export function extractMaropostCustomerGroupIds(
	items: readonly { PriceGroups?: unknown }[]
): string[] {
	const seen = new Set<string>();
	const groupIds: string[] = [];

	const addGroupId = (rawId: unknown) => {
		const id = extractNonEmptyId(rawId);
		if (!id || seen.has(id)) return;
		seen.add(id);
		groupIds.push(id);
	};

	const toList = <T>(val: T | T[] | undefined | null): T[] => {
		if (!val) return [];
		return Array.isArray(val) ? val : [val];
	};

	for (const item of items) {
		if (!item || typeof item !== 'object') continue;
		for (const pgContainer of toList(
			item.PriceGroups as
				| { PriceGroup?: unknown }
				| Array<{ PriceGroup?: unknown }>
				| undefined
		)) {
			if (!pgContainer || typeof pgContainer !== 'object') continue;
			for (const entry of toList(
				pgContainer.PriceGroup as
					| { GroupID?: unknown }
					| Array<{ GroupID?: unknown }>
					| undefined
			)) {
				if (entry && typeof entry === 'object') {
					addGroupId(entry.GroupID);
				}
			}
		}
	}

	return groupIds;
}

export interface CreateMaropostProductFields {
	sku: string;
	name: string;
	brand: string;
	supplier_id: string;
	buy_price: number;
	unit_price: number;
	tax_free: boolean;
	image_url?: string | null;
}

function roundDecimal(value: number, decimals: number): number {
	if (!Number.isFinite(value)) return 0;
	const factor = 10 ** decimals;
	const sign = value < 0 ? -1 : 1;
	return (sign * Math.round((Math.abs(value) + Number.EPSILON) * factor)) / factor;
}

function isPositiveFiniteNumber(value: string | number | null | undefined): boolean {
	if (typeof value === 'number') {
		return Number.isFinite(value) && value > 0;
	}
	if (typeof value === 'string') {
		const trimmed = value.trim();
		if (!trimmed) return false;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) && parsed > 0;
	}
	return false;
}

export function getMissingMaropostProductFields(input: {
	sku: string;
	name: string;
	buy_price: string | number;
	unit_price: string | number;
	brand: string;
	supplier_id: string;
}): string[] {
	const missing: string[] = [];
	if (!input.sku.trim()) missing.push('SKU');
	if (!input.name.trim()) missing.push('Product Name');
	if (!isPositiveFiniteNumber(input.unit_price)) missing.push('List Price');
	if (!isPositiveFiniteNumber(input.buy_price)) missing.push('Buy Price');
	if (!input.brand.trim()) missing.push('Brand');
	if (!input.supplier_id.trim()) missing.push('Supplier');
	return missing;
}

export function normalizeMaropostHttpImageUrl(rawUrl: string | null | undefined): string | null {
	if (typeof rawUrl !== 'string') return null;
	const trimmed = rawUrl.trim();
	if (!trimmed || trimmed.length > 500 || !/^https?:\/\//i.test(trimmed)) {
		return null;
	}
	return trimmed;
}

export function buildMaropostAddItemPayload(
	input: CreateMaropostProductFields,
	customerGroupIds: readonly string[]
) {
	const listPrice = roundDecimal(input.unit_price, 2);
	const buyPrice = roundDecimal(input.buy_price, 4);
	const rrp = roundDecimal(input.tax_free ? listPrice : listPrice * 1.1, 2);
	const markupMultiplier = buyPrice > 0 ? roundDecimal(listPrice / buyPrice, 4) : 1;
	const groupIds = customerGroupIds.length > 0 ? customerGroupIds : ['1', '2'];
	const priceGroups = groupIds.map((groupId) => ({
		Group: groupId,
		Price: listPrice
	}));
	const imageUrl = normalizeMaropostHttpImageUrl(input.image_url);

	return {
		SKU: input.sku.trim(),
		Model: input.name.trim(),
		Brand: input.brand.trim(),
		PrimarySupplier: input.supplier_id.trim(),
		DefaultPurchasePrice: buyPrice,
		RRP: rrp,
		Misc02: markupMultiplier,
		Misc09: markupMultiplier,
		Active: true,
		Approved: false,
		PriceGroups: {
			PriceGroup: priceGroups
		},
		TaxInclusive: false,
		TaxFreeItem: Boolean(input.tax_free),
		SortOrder1: 99999,
		SortOrder2: 99999,
		...(imageUrl
			? {
					Images: {
						Image: [{ Name: 'Main', URL: imageUrl }]
					}
				}
			: {})
	};
}

export function buildMaropostCreatedProductLogRecord(params: {
	orderId: number | null;
	orderLineId: number | null;
	productId: number | null;
	inventoryId: string | null;
	supplierName: string;
	createdBy: string | null;
	payload: ReturnType<typeof buildMaropostAddItemPayload>;
	response: Record<string, unknown>;
	imageUrl: string | null;
}) {
	const listPrice = params.payload.PriceGroups.PriceGroup[0]?.Price ?? 0;

	return {
		order_id: params.orderId,
		order_line_id: params.orderLineId,
		product_id: params.productId,
		maropost_inventory_id: params.inventoryId,
		sku: params.payload.SKU,
		model: params.payload.Model,
		brand: params.payload.Brand,
		supplier_id: params.payload.PrimarySupplier,
		supplier_name: params.supplierName.trim() || params.payload.PrimarySupplier,
		buy_price: params.payload.DefaultPurchasePrice,
		list_price: listPrice,
		rrp: params.payload.RRP,
		markup_multiplier: params.payload.Misc09,
		tax_free: params.payload.TaxFreeItem,
		approved: params.payload.Approved,
		image_url: params.imageUrl,
		maropost_payload: params.payload,
		maropost_response: params.response,
		created_by: params.createdBy
	};
}

export interface MaropostSkuConflict {
	sku: string;
	model: string;
	inventoryId: string | null;
	isActive: boolean;
}

export interface RawMaropostSkuCheckItem {
	SKU?: unknown;
	Model?: unknown;
	Name?: unknown;
	InventoryID?: unknown;
	IsActive?: unknown;
}

function parseMaropostIsActive(value: unknown): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return value !== 0;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		if (
			normalized === 'false' ||
			normalized === '0' ||
			normalized === 'n' ||
			normalized === 'no'
		) {
			return false;
		}
		if (
			normalized === 'true' ||
			normalized === '1' ||
			normalized === 'y' ||
			normalized === 'yes'
		) {
			return true;
		}
	}
	return true;
}

export function normalizeMaropostSkuCheckResults(
	items: readonly RawMaropostSkuCheckItem[]
): Record<string, MaropostSkuConflict> {
	const result: Record<string, MaropostSkuConflict> = {};

	for (const item of items) {
		if (!item || typeof item !== 'object') continue;
		const sku = typeof item.SKU === 'string' ? item.SKU.trim() : '';
		if (!sku) continue;

		const key = sku.toLowerCase();
		const model =
			typeof item.Model === 'string' && item.Model.trim()
				? item.Model.trim()
				: typeof item.Name === 'string'
					? item.Name.trim()
					: '';
		const inventoryId = extractNonEmptyId(item.InventoryID) || null;
		const isActive = parseMaropostIsActive(item.IsActive);

		result[key] = {
			sku,
			model,
			inventoryId,
			isActive
		};
	}

	return result;
}

export function formatMaropostSkuConflictMessage(conflict: MaropostSkuConflict): string {
	if (conflict.model) {
		return conflict.isActive
			? `SKU "${conflict.sku}" already exists in Maropost (${conflict.model}).`
			: `SKU "${conflict.sku}" already exists in Maropost (${conflict.model} — Inactive).`;
	}

	return conflict.isActive
		? `SKU "${conflict.sku}" already exists in Maropost.`
		: `SKU "${conflict.sku}" already exists in Maropost (Inactive).`;
}
