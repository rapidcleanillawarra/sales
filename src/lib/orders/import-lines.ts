import {
	ORDER_FIELD_LIMITS,
	createEmptyOrderLine,
	type OrderLineDiscountType,
	type OrderLineDraft,
	type ProductSearchOption
} from './constants.ts';

export interface ParsedImportRow {
	sku: string;
	name: string;
	qty: number;
	bko: number;
	buyPrice: number | null;
	unitPrice: number;
	discountType: OrderLineDiscountType;
	discountPercent: number;
	discountAmount: number;
	taxFree: boolean;
	note: string;
	hasExplicitName: boolean;
	hasExplicitBuyPrice: boolean;
	hasExplicitPrice: boolean;
	hasExplicitTaxFree: boolean;
}

export interface ImportHydrationResult {
	lines: OrderLineDraft[];
	matchedCount: number;
	unmatchedSkus: string[];
}

type ImportColumnKey =
	| 'sku'
	| 'name'
	| 'qty'
	| 'bko'
	| 'buy_price'
	| 'price'
	| 'discount'
	| 'discount_amount'
	| 'note'
	| 'tax_free';

const HEADER_ALIAS_MAP: Record<string, ImportColumnKey> = {
	sku: 'sku',
	item: 'sku',
	'item code': 'sku',
	code: 'sku',
	'product code': 'sku',
	part: 'sku',
	'part number': 'sku',
	name: 'name',
	model: 'name',
	product: 'name',
	'product name': 'name',
	description: 'name',
	title: 'name',
	qty: 'qty',
	quantity: 'qty',
	bko: 'bko',
	backorder: 'bko',
	'back order': 'bko',
	price: 'price',
	'unit price': 'price',
	'list price': 'price',
	rate: 'price',
	buy: 'buy_price',
	'buy price': 'buy_price',
	buy_price: 'buy_price',
	cost: 'buy_price',
	'cost price': 'buy_price',
	'purchase price': 'buy_price',
	disc: 'discount',
	'disc%': 'discount',
	'disc$': 'discount_amount',
	discount: 'discount',
	'discount%': 'discount',
	'discount$': 'discount_amount',
	'discount percent': 'discount',
	'discount amount': 'discount_amount',
	note: 'note',
	notes: 'note',
	size: 'note',
	'line note': 'note',
	'tax free': 'tax_free',
	tf: 'tax_free',
	tax_free: 'tax_free',
	taxfree: 'tax_free'
};

export function parseCsvRow(row: string, delimiter: string): string[] {
	const cells: string[] = [];
	let current = '';
	let inQuotes = false;

	for (let i = 0; i < row.length; i++) {
		const char = row[i];
		if (char === '"') {
			if (inQuotes && row[i + 1] === '"') {
				current += '"';
				i++;
			} else {
				inQuotes = !inQuotes;
			}
		} else if (char === delimiter && !inQuotes) {
			cells.push(current.trim());
			current = '';
		} else {
			current += char;
		}
	}
	cells.push(current.trim());
	return cells;
}

export function parseNumericCell(raw: string): number | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const cleaned = trimmed
		.replace(/^(?:AUD|USD|NZD)\s*/i, '')
		.replace(/[$%,\s]/g, '');
	if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
	const parsed = Number(cleaned);
	return Number.isFinite(parsed) ? parsed : null;
}

function parseBooleanCell(raw: string): boolean | null {
	const normalized = raw.trim().toLowerCase();
	if (!normalized) return null;
	if (['true', '1', 'yes', 'y', 'tf'].includes(normalized)) return true;
	if (['false', '0', 'no', 'n'].includes(normalized)) return false;
	return null;
}

function parseDiscountCell(
	raw: string,
	forcedType?: OrderLineDiscountType
): {
	discountType: OrderLineDiscountType;
	discountPercent: number;
	discountAmount: number;
} {
	const trimmed = raw.trim();
	const parsed = parseNumericCell(trimmed);
	const isExplicitCurrency = /^(?:AUD|USD|NZD|\$)/i.test(trimmed) && !trimmed.endsWith('%');
	const discountType: OrderLineDiscountType =
		forcedType ?? (isExplicitCurrency ? 'amount' : 'percent');

	if (discountType === 'amount') {
		return {
			discountType: 'amount',
			discountPercent: 0,
			discountAmount: parsed !== null && parsed >= 0 ? parsed : 0
		};
	}

	return {
		discountType: 'percent',
		discountPercent: parsed !== null && parsed >= 0 && parsed <= 100 ? parsed : 0,
		discountAmount: 0
	};
}

function detectDelimiter(rawRows: string[]): string {
	for (const row of rawRows) {
		if (row.includes('\t')) return '\t';
		if (row.includes(',')) return ',';
		if (row.includes(';')) return ';';
	}
	return ',';
}

function normalizeHeaderName(cell: string): string {
	return cell.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
}

function detectHeaderMapping(cells: string[]): Map<ImportColumnKey, number> | null {
	const mapping = new Map<ImportColumnKey, number>();

	for (let i = 0; i < cells.length; i++) {
		const normalized = normalizeHeaderName(cells[i]);
		const key = HEADER_ALIAS_MAP[normalized] ?? HEADER_ALIAS_MAP[cells[i].trim().toLowerCase()];
		if (key && !mapping.has(key)) {
			mapping.set(key, i);
		}
	}

	if (mapping.has('sku') || (mapping.size >= 2 && mapping.has('name'))) {
		return mapping;
	}

	return null;
}

function buildRowFromHeader(
	cols: string[],
	headerMap: Map<ImportColumnKey, number>
): ParsedImportRow | null {
	const get = (key: ImportColumnKey): string => {
		const idx = headerMap.get(key);
		return idx !== undefined ? (cols[idx] ?? '').trim() : '';
	};

	const sku = get('sku').slice(0, ORDER_FIELD_LIMITS.sku);
	const name = get('name').slice(0, ORDER_FIELD_LIMITS.line_name);
	if (!sku && !name) return null;

	const qtyParsed = parseNumericCell(get('qty'));
	const bkoParsed = parseNumericCell(get('bko'));
	const buyPriceRaw = get('buy_price');
	const buyPriceParsed = parseNumericCell(buyPriceRaw);
	const priceRaw = get('price');
	const priceParsed = parseNumericCell(priceRaw);
	const discAmountRaw = get('discount_amount');
	const disc = discAmountRaw
		? parseDiscountCell(discAmountRaw, 'amount')
		: parseDiscountCell(get('discount'));
	const taxFreeParsed = parseBooleanCell(get('tax_free'));
	const note = get('note').slice(0, ORDER_FIELD_LIMITS.line_note);

	return {
		sku,
		name,
		qty: qtyParsed !== null && qtyParsed >= 0 ? Math.floor(qtyParsed) : 1,
		bko: bkoParsed !== null && bkoParsed >= 0 ? Math.floor(bkoParsed) : 0,
		buyPrice: buyPriceParsed !== null && buyPriceParsed >= 0 ? buyPriceParsed : null,
		unitPrice: priceParsed !== null && priceParsed >= 0 ? priceParsed : 0,
		discountType: disc.discountType,
		discountPercent: disc.discountPercent,
		discountAmount: disc.discountAmount,
		taxFree: taxFreeParsed ?? false,
		note,
		hasExplicitName: name.length > 0,
		hasExplicitBuyPrice: buyPriceRaw.length > 0 && buyPriceParsed !== null && buyPriceParsed >= 0,
		hasExplicitPrice: priceRaw.length > 0 && priceParsed !== null && priceParsed >= 0,
		hasExplicitTaxFree: taxFreeParsed !== null
	};
}

function buildRowWithoutHeader(cols: string[]): ParsedImportRow | null {
	const col0 = (cols[0] ?? '').trim();
	const col1 = (cols[1] ?? '').trim();
	if (!col0 && !col1) return null;

	if (cols.length === 1) {
		return {
			sku: col0.slice(0, ORDER_FIELD_LIMITS.sku),
			name: '',
			qty: 1,
			bko: 0,
			buyPrice: null,
			unitPrice: 0,
			discountType: 'percent',
			discountPercent: 0,
			discountAmount: 0,
			taxFree: false,
			note: '',
			hasExplicitName: false,
			hasExplicitBuyPrice: false,
			hasExplicitPrice: false,
			hasExplicitTaxFree: false
		};
	}

	const col1Num = parseNumericCell(col1);
	const isSkuQtyFirst = col1Num !== null && col1Num >= 0;

	if (cols.length === 2) {
		if (isSkuQtyFirst) {
			return {
				sku: col0.slice(0, ORDER_FIELD_LIMITS.sku),
				name: '',
				qty: Math.floor(col1Num),
				bko: 0,
				buyPrice: null,
				unitPrice: 0,
				discountType: 'percent',
				discountPercent: 0,
				discountAmount: 0,
				taxFree: false,
				note: '',
				hasExplicitName: false,
				hasExplicitBuyPrice: false,
				hasExplicitPrice: false,
				hasExplicitTaxFree: false
			};
		}

		const name = col1.slice(0, ORDER_FIELD_LIMITS.line_name);
		return {
			sku: col0.slice(0, ORDER_FIELD_LIMITS.sku),
			name,
			qty: 1,
			bko: 0,
			buyPrice: null,
			unitPrice: 0,
			discountType: 'percent',
			discountPercent: 0,
			discountAmount: 0,
			taxFree: false,
			note: '',
			hasExplicitName: name.length > 0,
			hasExplicitBuyPrice: false,
			hasExplicitPrice: false,
			hasExplicitTaxFree: false
		};
	}

	if (isSkuQtyFirst) {
		const priceRaw = (cols[2] ?? '').trim();
		const priceParsed = parseNumericCell(priceRaw);
		const disc = parseDiscountCell(cols[3] ?? '');
		const note = (cols[4] ?? '').trim().slice(0, ORDER_FIELD_LIMITS.line_note);

		return {
			sku: col0.slice(0, ORDER_FIELD_LIMITS.sku),
			name: '',
			qty: Math.floor(col1Num),
			bko: 0,
			buyPrice: null,
			unitPrice: priceParsed !== null && priceParsed >= 0 ? priceParsed : 0,
			discountType: disc.discountType,
			discountPercent: disc.discountPercent,
			discountAmount: disc.discountAmount,
			taxFree: false,
			note,
			hasExplicitName: false,
			hasExplicitBuyPrice: false,
			hasExplicitPrice: priceRaw.length > 0 && priceParsed !== null && priceParsed >= 0,
			hasExplicitTaxFree: false
		};
	}

	const name = col1.slice(0, ORDER_FIELD_LIMITS.line_name);
	const qtyParsed = parseNumericCell(cols[2] ?? '');
	const priceRaw = (cols[3] ?? '').trim();
	const priceParsed = parseNumericCell(priceRaw);
	const disc = parseDiscountCell(cols[4] ?? '');
	const note = (cols[5] ?? '').trim().slice(0, ORDER_FIELD_LIMITS.line_note);

	return {
		sku: col0.slice(0, ORDER_FIELD_LIMITS.sku),
		name,
		qty: qtyParsed !== null && qtyParsed >= 0 ? Math.floor(qtyParsed) : 1,
		bko: 0,
		buyPrice: null,
		unitPrice: priceParsed !== null && priceParsed >= 0 ? priceParsed : 0,
		discountType: disc.discountType,
		discountPercent: disc.discountPercent,
		discountAmount: disc.discountAmount,
		taxFree: false,
		note,
		hasExplicitName: name.length > 0,
		hasExplicitBuyPrice: false,
		hasExplicitPrice: priceRaw.length > 0 && priceParsed !== null && priceParsed >= 0,
		hasExplicitTaxFree: false
	};
}

export function parseImportLinesText(rawText: string): ParsedImportRow[] {
	const cleaned = rawText.replace(/^\uFEFF/, '');
	const rawRows = cleaned
		.split(/\r?\n/)
		.map((r) => r.trim())
		.filter(Boolean);

	if (rawRows.length === 0) return [];

	const delimiter = detectDelimiter(rawRows);
	const firstCols = parseCsvRow(rawRows[0], delimiter);
	const headerMap = detectHeaderMapping(firstCols);
	const startIdx = headerMap ? 1 : 0;

	const parsed: ParsedImportRow[] = [];
	for (let i = startIdx; i < rawRows.length; i++) {
		const cols = parseCsvRow(rawRows[i], delimiter);
		const row = headerMap ? buildRowFromHeader(cols, headerMap) : buildRowWithoutHeader(cols);
		if (row) {
			parsed.push(row);
		}
	}

	return parsed;
}

export function hydrateImportedLines(
	rows: ParsedImportRow[],
	catalogProducts: ProductSearchOption[]
): ImportHydrationResult {
	const catalogBySku = new Map<string, ProductSearchOption>();
	for (const product of catalogProducts) {
		catalogBySku.set(product.sku.trim().toLowerCase(), product);
	}

	const lines: OrderLineDraft[] = [];
	const unmatchedSeen = new Set<string>();
	const unmatchedSkus: string[] = [];
	let matchedCount = 0;

	for (const row of rows) {
		const product = row.sku ? catalogBySku.get(row.sku.toLowerCase()) : undefined;

		if (product) {
			matchedCount += 1;
		} else if (row.sku) {
			const lower = row.sku.toLowerCase();
			if (!unmatchedSeen.has(lower)) {
				unmatchedSeen.add(lower);
				unmatchedSkus.push(row.sku);
			}
		}

		const line = createEmptyOrderLine();
		line.sku = (product ? product.sku : row.sku).slice(0, ORDER_FIELD_LIMITS.sku);
		line.name = (
			row.hasExplicitName ? row.name : (product?.model || product?.sku || row.sku)
		).slice(0, ORDER_FIELD_LIMITS.line_name);
		line.qty = String(row.qty);
		line.bko = row.bko > 0 ? String(row.bko) : '';
		line.buy_price = product
			? Number(product.default_purchase_price ?? 0).toFixed(2)
			: row.hasExplicitBuyPrice && row.buyPrice !== null
				? row.buyPrice.toFixed(2)
				: '';
		line.unit_price = row.hasExplicitPrice
			? row.unitPrice.toFixed(2)
			: product
				? Number(product.default_price ?? 0).toFixed(2)
				: '';
		line.discount_type = row.discountType;
		line.discount_percent =
			row.discountType === 'percent' ? row.discountPercent.toFixed(2) : '0.00';
		line.discount_amount =
			row.discountType === 'amount' ? row.discountAmount.toFixed(2) : '0.00';
		line.tax_free = row.hasExplicitTaxFree ? row.taxFree : Boolean(product?.tax_free);
		line.image_url = product?.image_url ?? null;
		line.line_note = row.note;
		line.from_catalog = Boolean(product);

		lines.push(line);
	}

	return {
		lines,
		matchedCount,
		unmatchedSkus
	};
}
