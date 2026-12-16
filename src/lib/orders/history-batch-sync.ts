export const ORDER_HISTORY_SYNC_PAGE_SIZE = 100;

export const ORDER_HISTORY_SYNC_STATUSES = ['Dispatched'] as const;

export const MAROPOST_ORDER_HISTORY_OUTPUT_SELECTOR = [
	'OrderID',
	'Username',
	'Email',
	'OrderStatus',
	'DatePlaced',
	'GrandTotal',
	'OrderLine',
	'OrderLine.SKU',
	'OrderLine.ProductName',
	'OrderLine.Quantity',
	'OrderLine.UnitPrice'
] as const;

export type OrderHistorySyncStatus = 'running' | 'completed' | 'cancelled' | 'failed';
export type OrderHistorySyncLogLevel = 'info' | 'warning' | 'error';
export type OrderHistoryDatePreset = '30d' | '90d' | '12m' | 'last_year';

export interface MaropostOrderHistoryLineLike {
	SKU?: string;
	ProductName?: string;
	Quantity?: string | number;
	UnitPrice?: string | number;
}

export interface MaropostOrderHistoryRecordLike {
	OrderID?: string | number;
	Username?: string;
	Email?: string;
	OrderStatus?: string;
	DatePlaced?: string;
	GrandTotal?: string | number;
	OrderLine?: MaropostOrderHistoryLineLike | MaropostOrderHistoryLineLike[];
}

export interface MappedMaropostOrderHistoryLine {
	sku: string;
	product_name: string;
	qty: number;
	unit_price: number;
	line_total: number;
}

export interface MappedMaropostOrderHistoryPayload {
	maropost_order_id: string;
	customer_username: string;
	customer_email: string | null;
	order_status: string;
	date_placed: string;
	grand_total: number;
	lines: MappedMaropostOrderHistoryLine[];
}

export interface OrderHistoryBatchSkipEntry {
	maropostOrderId: string | null;
	customerUsername: string | null;
	reason: string;
}

export interface OrderHistoryBatchFailEntry {
	maropostOrderId: string | null;
	customerUsername: string | null;
	reason: string;
}

export interface OrderHistorySyncLogInsertItem {
	level: OrderHistorySyncLogLevel;
	page: number | null;
	maropost_order_id: string | null;
	customer_username: string | null;
	message: string;
}

export type MapMaropostOrderHistoryResult =
	| { ok: true; data: MappedMaropostOrderHistoryPayload }
	| { ok: false; skip: OrderHistoryBatchSkipEntry };

const DATE_INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAROPOST_DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;
const MAX_RANGE_DAYS = 366 * 5;

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

function roundTo2(value: number): number {
	return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundTo3(value: number): number {
	return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

function roundTo4(value: number): number {
	return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

function toArray<T>(value: T | T[] | undefined): T[] {
	if (!value) return [];
	return Array.isArray(value) ? value : [value];
}

export function formatDateInputUtc(date: Date): string {
	return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function formatMaropostUtcDateTime(isoOrDate: string | Date): string {
	const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
	if (Number.isNaN(date.getTime())) {
		throw new Error('Invalid date provided for Maropost UTC formatting.');
	}
	return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`;
}

export function getDefaultOrderHistoryDateRange(now = new Date()): {
	fromDate: string;
	toDate: string;
} {
	return buildOrderHistoryDatePreset('12m', now);
}

export function buildOrderHistoryDatePreset(
	preset: OrderHistoryDatePreset,
	now = new Date()
): { fromDate: string; toDate: string } {
	const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

	if (preset === '30d') {
		const from = new Date(todayUtc);
		from.setUTCDate(from.getUTCDate() - 30);
		return { fromDate: formatDateInputUtc(from), toDate: formatDateInputUtc(todayUtc) };
	}

	if (preset === '90d') {
		const from = new Date(todayUtc);
		from.setUTCDate(from.getUTCDate() - 90);
		return { fromDate: formatDateInputUtc(from), toDate: formatDateInputUtc(todayUtc) };
	}

	if (preset === 'last_year') {
		const lastYear = todayUtc.getUTCFullYear() - 1;
		return {
			fromDate: `${lastYear}-01-01`,
			toDate: `${lastYear}-12-31`
		};
	}

	// Default rolling 12 months
	const from = new Date(todayUtc);
	from.setUTCFullYear(from.getUTCFullYear() - 1);
	return { fromDate: formatDateInputUtc(from), toDate: formatDateInputUtc(todayUtc) };
}

function parseStrictUtcDate(raw: string): Date | null {
	const trimmed = raw.trim();
	const match = DATE_INPUT_PATTERN.exec(trimmed);
	if (!match) return null;

	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const parsed = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));

	if (
		Number.isNaN(parsed.getTime()) ||
		parsed.getUTCFullYear() !== year ||
		parsed.getUTCMonth() !== month - 1 ||
		parsed.getUTCDate() !== day
	) {
		return null;
	}
	return parsed;
}

export function validateAndNormalizeOrderHistoryDateRange(
	fromDate: string,
	toDate: string
):
	| {
			ok: true;
			fromDate: string;
			toDate: string;
			fromIso: string;
			toIso: string;
			maropostFrom: string;
			maropostTo: string;
	  }
	| { ok: false; error: string } {
	const start = parseStrictUtcDate(fromDate);
	if (!start) {
		return { ok: false, error: 'From Date must be a valid YYYY-MM-DD date.' };
	}

	const end = parseStrictUtcDate(toDate);
	if (!end) {
		return { ok: false, error: 'To Date must be a valid YYYY-MM-DD date.' };
	}

	if (start.getTime() > end.getTime()) {
		return { ok: false, error: 'From Date cannot be later than To Date.' };
	}

	const spanDays = Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
	if (spanDays > MAX_RANGE_DAYS) {
		return { ok: false, error: 'Date range cannot exceed 5 years per sync run.' };
	}

	const endOfDay = new Date(
		Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate(), 23, 59, 59, 999)
	);

	return {
		ok: true,
		fromDate: formatDateInputUtc(start),
		toDate: formatDateInputUtc(end),
		fromIso: start.toISOString(),
		toIso: endOfDay.toISOString(),
		maropostFrom: formatMaropostUtcDateTime(start),
		maropostTo: formatMaropostUtcDateTime(endOfDay)
	};
}

export function parseMaropostDateTimeUtc(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const trimmed = raw.trim();
	if (!trimmed || trimmed.startsWith('0000-00-00')) {
		return null;
	}

	const dateOnly = DATE_INPUT_PATTERN.exec(trimmed);
	if (dateOnly) {
		const d = parseStrictUtcDate(trimmed);
		return d ? d.toISOString() : null;
	}

	const mpDateTime = MAROPOST_DATETIME_PATTERN.exec(trimmed);
	if (mpDateTime) {
		const year = Number(mpDateTime[1]);
		const month = Number(mpDateTime[2]);
		const day = Number(mpDateTime[3]);
		const hour = Number(mpDateTime[4]);
		const minute = Number(mpDateTime[5]);
		const second = Number(mpDateTime[6]);
		const parsed = new Date(Date.UTC(year, month - 1, day, hour, minute, second, 0));
		if (
			Number.isNaN(parsed.getTime()) ||
			parsed.getUTCFullYear() !== year ||
			parsed.getUTCMonth() !== month - 1 ||
			parsed.getUTCDate() !== day ||
			parsed.getUTCHours() !== hour ||
			parsed.getUTCMinutes() !== minute ||
			parsed.getUTCSeconds() !== second
		) {
			return null;
		}
		return parsed.toISOString();
	}

	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) {
		return null;
	}
	return parsed.toISOString();
}

function parseNonNegativeNumber(raw: unknown): number {
	const num = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
	if (!Number.isFinite(num) || num < 0) return 0;
	return num;
}

export function mapMaropostOrderHistoryRecord(
	record: MaropostOrderHistoryRecordLike
): MapMaropostOrderHistoryResult {
	const orderId =
		record.OrderID !== undefined && record.OrderID !== null ? String(record.OrderID).trim() : '';
	const username = typeof record.Username === 'string' ? record.Username.trim() : '';
	const customerUsername = username || null;

	if (!orderId) {
		return {
			ok: false,
			skip: {
				maropostOrderId: null,
				customerUsername,
				reason: 'Maropost returned an order without an OrderID.'
			}
		};
	}

	const datePlaced = parseMaropostDateTimeUtc(record.DatePlaced);
	if (!datePlaced) {
		return {
			ok: false,
			skip: {
				maropostOrderId: orderId,
				customerUsername,
				reason: 'Skipped order: missing or invalid DatePlaced.'
			}
		};
	}

	const email =
		typeof record.Email === 'string' && record.Email.trim().length > 0
			? record.Email.trim().slice(0, 250)
			: null;
	const orderStatus =
		typeof record.OrderStatus === 'string' && record.OrderStatus.trim().length > 0
			? record.OrderStatus.trim()
			: 'Dispatched';
	const grandTotal = roundTo2(parseNonNegativeNumber(record.GrandTotal));

	const rawLines = toArray(record.OrderLine);
	const lines: MappedMaropostOrderHistoryLine[] = [];

	for (const line of rawLines) {
		const sku = typeof line.SKU === 'string' ? line.SKU.trim().slice(0, 100) : '';
		if (!sku) continue;

		const qty = roundTo3(parseNonNegativeNumber(line.Quantity));
		if (qty <= 0) continue;

		const unitPrice = roundTo4(parseNonNegativeNumber(line.UnitPrice));
		const productName =
			typeof line.ProductName === 'string' ? line.ProductName.trim().slice(0, 250) : '';

		lines.push({
			sku,
			product_name: productName,
			qty,
			unit_price: unitPrice,
			line_total: roundTo2(qty * unitPrice)
		});
	}

	if (lines.length === 0) {
		return {
			ok: false,
			skip: {
				maropostOrderId: orderId,
				customerUsername,
				reason: 'Skipped order: no valid line items with a SKU and positive quantity.'
			}
		};
	}

	return {
		ok: true,
		data: {
			maropost_order_id: orderId,
			customer_username: username,
			customer_email: email,
			order_status: orderStatus,
			date_placed: datePlaced,
			grand_total: grandTotal,
			lines
		}
	};
}

export function prepareMaropostOrderHistoryBatch(records: MaropostOrderHistoryRecordLike[]): {
	validRecords: MappedMaropostOrderHistoryPayload[];
	skipped: OrderHistoryBatchSkipEntry[];
} {
	const validRecords: MappedMaropostOrderHistoryPayload[] = [];
	const skipped: OrderHistoryBatchSkipEntry[] = [];
	const seenOrderIds = new Set<string>();

	for (const record of records) {
		const mapped = mapMaropostOrderHistoryRecord(record);
		if (!mapped.ok) {
			skipped.push(mapped.skip);
			continue;
		}

		const orderKey = mapped.data.maropost_order_id.toLowerCase();
		if (seenOrderIds.has(orderKey)) {
			skipped.push({
				maropostOrderId: mapped.data.maropost_order_id,
				customerUsername: mapped.data.customer_username || null,
				reason: 'Duplicate OrderID in the same Maropost batch.'
			});
			continue;
		}

		seenOrderIds.add(orderKey);
		validRecords.push(mapped.data);
	}

	return { validRecords, skipped };
}

export function buildOrderHistoryPageLogEntries(params: {
	page: number;
	fetchedCount: number;
	importedCount: number;
	updatedCount: number;
	linesUpserted: number;
	skipped: OrderHistoryBatchSkipEntry[];
	failed: OrderHistoryBatchFailEntry[];
}): OrderHistorySyncLogInsertItem[] {
	const { page, fetchedCount, importedCount, updatedCount, linesUpserted, skipped, failed } =
		params;

	const entries: OrderHistorySyncLogInsertItem[] = [
		{
			level: 'info',
			page,
			maropost_order_id: null,
			customer_username: null,
			message: `Batch ${page + 1}: fetched ${fetchedCount} — ${importedCount} imported, ${updatedCount} updated, ${linesUpserted} line(s) saved, ${skipped.length} skipped, ${failed.length} failed.`
		}
	];

	for (const entry of skipped) {
		entries.push({
			level: 'warning',
			page,
			maropost_order_id: entry.maropostOrderId,
			customer_username: entry.customerUsername,
			message: entry.reason
		});
	}

	for (const entry of failed) {
		entries.push({
			level: 'error',
			page,
			maropost_order_id: entry.maropostOrderId,
			customer_username: entry.customerUsername,
			message: entry.reason
		});
	}

	return entries;
}
