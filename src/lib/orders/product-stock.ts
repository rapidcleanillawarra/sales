export interface ProductStockInfo {
	sku: string;
	availableQty: number;
	warehouseQty: number;
	committedQty: number;
	preOrderQty: number;
	isVirtual: boolean;
}

export interface RawMaropostStockItem {
	SKU?: unknown;
	Virtual?: unknown;
	AvailableSellQuantity?: unknown;
	CommittedQuantity?: unknown;
	PreOrderQuantity?: unknown;
	WarehouseQuantity?: unknown;
}

function parseOptionalInteger(value: unknown): number | null {
	if (typeof value === 'number') {
		return Number.isFinite(value) ? Math.trunc(value) : null;
	}
	if (typeof value === 'string') {
		const trimmed = value.trim();
		if (!trimmed) return null;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
	}
	return null;
}

function parseMaropostVirtualFlag(value: unknown): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return value !== 0;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		return (
			normalized === 'true' ||
			normalized === '1' ||
			normalized === 'y' ||
			normalized === 'yes'
		);
	}
	return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sumWarehouseQuantity(raw: unknown): number {
	if (raw === null || raw === undefined) return 0;

	if (Array.isArray(raw)) {
		let total = 0;
		for (const entry of raw) {
			total += sumWarehouseQuantity(entry);
		}
		return total;
	}

	if (isRecord(raw)) {
		if ('WarehouseQuantity' in raw && raw.WarehouseQuantity !== undefined) {
			return sumWarehouseQuantity(raw.WarehouseQuantity);
		}
		const qty = parseOptionalInteger(raw.Quantity);
		return qty ?? 0;
	}

	return 0;
}

export function normalizeMaropostStockResults(
	items: readonly RawMaropostStockItem[]
): Record<string, ProductStockInfo> {
	const result: Record<string, ProductStockInfo> = {};

	for (const item of items) {
		if (!item || typeof item !== 'object') continue;
		const sku = typeof item.SKU === 'string' ? item.SKU.trim() : '';
		if (!sku) continue;

		const warehouseQty = sumWarehouseQuantity(item.WarehouseQuantity);
		const committedQty = parseOptionalInteger(item.CommittedQuantity) ?? 0;
		const preOrderQty = parseOptionalInteger(item.PreOrderQuantity) ?? 0;
		const parsedAvailable = parseOptionalInteger(item.AvailableSellQuantity);
		const availableQty =
			parsedAvailable !== null ? parsedAvailable : warehouseQty - committedQty;
		const isVirtual = parseMaropostVirtualFlag(item.Virtual);

		result[sku.toLowerCase()] = {
			sku,
			availableQty,
			warehouseQty,
			committedQty,
			preOrderQty,
			isVirtual
		};
	}

	return result;
}

export function isLineBackordered(
	orderedQty: number | string,
	stock: ProductStockInfo | null | undefined
): boolean {
	if (!stock || stock.isVirtual) return false;
	const qty =
		typeof orderedQty === 'number' ? orderedQty : Number(String(orderedQty ?? '').trim());
	if (!Number.isFinite(qty) || qty <= 0) return false;
	return qty > stock.availableQty;
}

export function formatProductStockTooltip(stock: ProductStockInfo): string {
	if (stock.isVirtual) {
		return 'Virtual product (not stock-controlled)';
	}

	return `Available: ${stock.availableQty} | On hand: ${stock.warehouseQty} | Committed: ${stock.committedQty}${
		stock.preOrderQty > 0 ? ` | Pre-order: ${stock.preOrderQty}` : ''
	}`;
}
