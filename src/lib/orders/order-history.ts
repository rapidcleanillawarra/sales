import { roundTo } from './calculations.ts';
import { formatCurrency } from './constants.ts';
import {
	resolveOutlookWebLink,
	splitQuotedEmailBody,
	type OrderEmailMessage,
	type OrderEmailParticipant
} from './order-emails.ts';
import { formatSydneyDateTime, type OrderQuoteApprovalSummary } from './quote-approval.ts';

export const ORDER_HISTORY_CATEGORIES = [
	'status',
	'email',
	'quote',
	'maropost',
	'edit',
	'note'
] as const;

export const ORDER_HISTORY_EVENT_TYPES = [
	'order_created',
	'backorder_created',
	'status_changed',
	'review_started',
	'review_approved',
	'review_cancelled',
	'order_updated',
	'review_draft_saved',
	'email_for_review_sent',
	'email_for_review_failed',
	'email_quote_ready_sent',
	'email_quote_ready_failed',
	'email_quote_response_sent',
	'email_quote_response_failed',
	'quote_sent',
	'quote_send_failed',
	'quote_approved',
	'quote_adjustment_requested',
	'quote_cancellation_requested',
	'maropost_order_created',
	'maropost_order_split',
	'maropost_held_backorder',
	'maropost_quote_updated',
	'maropost_quote_replaced',
	'maropost_cancelled_to_backorder',
	'maropost_sync_failed',
	'maropost_product_created',
	'note_added',
	'email_conversation'
] as const;

export type OrderHistoryCategory = (typeof ORDER_HISTORY_CATEGORIES)[number];
export type OrderHistoryEventType = (typeof ORDER_HISTORY_EVENT_TYPES)[number];
export type OrderHistorySeverity = 'info' | 'success' | 'warning' | 'error';
export type OrderHistoryActorType = 'user' | 'customer' | 'system';
export type OrderHistoryFilter = 'all' | OrderHistoryCategory;

export const ORDER_HISTORY_CATEGORY_LABELS: Record<OrderHistoryFilter, string> = {
	all: 'All',
	status: 'Status & Review',
	email: 'Emails',
	quote: 'Quotes',
	maropost: 'Maropost',
	edit: 'Edits',
	note: 'Notes'
};

export interface OrderFieldChange {
	field: string;
	label: string;
	before: string;
	after: string;
}

export interface OrderLineChange {
	action: 'added' | 'removed' | 'updated';
	sku: string;
	name: string;
	changes: string[];
}

export interface OrderHistoryMetadata {
	orderNumber?: string;
	orderType?: string;
	status?: string;
	previousStatus?: string;
	nextStatus?: string;
	skippedReview?: boolean;
	skippedCustomerConfirmation?: boolean;
	viaAgentApi?: boolean;
	lineCount?: number;
	grandTotal?: number;
	parentOrderId?: number | null;
	parentOrderNumber?: string | null;
	childBackorder?: { id: number; orderNumber: string } | null;
	quoteLogId?: number | null;
	approvalId?: number | null;
	fromEmail?: string | null;
	toRecipients?: string[];
	ccRecipients?: string[];
	recipients?: string[];
	recipientEmail?: string | null;
	subject?: string | null;
	includedBackorders?: boolean;
	expiresAt?: string | null;
	responseAction?: string | null;
	purchaseOrderNumber?: string | null;
	note?: string | null;
	maropostOrderId?: string | null;
	previousMaropostOrderId?: string | null;
	maropostInventoryId?: string | null;
	sku?: string;
	model?: string;
	brand?: string;
	supplierName?: string | null;
	warnings?: string[];
	warning?: string | null;
	error?: string | null;
	fieldChanges?: OrderFieldChange[];
	lineChanges?: OrderLineChange[];
	totalBefore?: number | null;
	totalAfter?: number | null;
	emailMessageId?: number;
	emailDirection?: 'inbound' | 'outbound';
	emailBodyText?: string | null;
	hasAttachments?: boolean;
	attachments?: Array<{ name: string; contentType: string; size: number }>;
	brochureLinks?: Array<{ id: number; title: string; fileName: string; fileSize: number }>;
	sourceMailbox?: string | null;
	outlookWebLink?: string | null;
	backfilled?: boolean;
	override?: boolean;
	reason?: string | null;
	manualApproval?: boolean;
	reopened?: boolean;
	[key: string]: unknown;
}

export interface OrderHistoryEntry {
	id: number;
	orderId: number;
	eventType: OrderHistoryEventType;
	category: OrderHistoryCategory;
	severity: OrderHistorySeverity;
	title: string;
	description: string | null;
	actorType: OrderHistoryActorType;
	actorUserId: string | null;
	actorName: string | null;
	actorEmail: string | null;
	actorRole: string | null;
	metadata: OrderHistoryMetadata;
	occurredAt: string;
	createdAt: string;
}

export interface OrderSnapshotLine {
	id: number | null;
	sku: string;
	name: string;
	status: string;
	qty: number;
	unit_price: number;
	buy_price: number;
	discount_type: string;
	discount_percent: number;
	discount_amount: number;
	coupon_discount: number;
	tax_free: boolean;
	line_note: string | null;
	ignore_backorder: boolean;
}

export interface OrderEditSnapshot {
	order_type: string;
	sales_channel: string;
	doc_template: string;
	purchase_order_number: string | null;
	date_required: string | null;
	tax_reference: string | null;
	billing_first_name: string | null;
	billing_last_name: string | null;
	billing_company: string | null;
	billing_email: string | null;
	billing_phone: string | null;
	billing_street_address: string | null;
	billing_street_address_2: string | null;
	billing_suburb_city: string | null;
	billing_state: string | null;
	billing_postal_code: string | null;
	billing_country: string | null;
	shipping_first_name: string | null;
	shipping_last_name: string | null;
	shipping_company: string | null;
	shipping_phone: string | null;
	shipping_street_address: string | null;
	shipping_street_address_2: string | null;
	shipping_suburb_city: string | null;
	shipping_state: string | null;
	shipping_postal_code: string | null;
	shipping_country: string | null;
	customer_instructions: string | null;
	internal_notes: string | null;
	shipping_option: string;
	shipping_cost: number;
	tax_inclusive: boolean;
	tax_rate: number;
	surcharge_percent: number;
	grand_total: number;
	lines: OrderSnapshotLine[];
}

export interface OrderEditDiffResult {
	hasChanges: boolean;
	summary: string;
	fieldChanges: OrderFieldChange[];
	lineChanges: OrderLineChange[];
	totalBefore: number;
	totalAfter: number;
}

export type OrderMilestoneKey =
	| 'created'
	| 'reviewed'
	| 'quote_sent'
	| 'customer_response'
	| 'maropost';

export type OrderMilestoneState = 'completed' | 'active' | 'warning' | 'error' | 'pending';

export interface OrderMilestoneItem {
	key: OrderMilestoneKey;
	label: string;
	state: OrderMilestoneState;
	statusText: string;
	timestamp: string | null;
	actorText: string | null;
	detail: string | null;
}

function cleanText(value: string | null | undefined): string {
	return (value ?? '').trim();
}

function displayText(value: string | null | undefined): string {
	const cleaned = cleanText(value);
	return cleaned || '—';
}

function formatPersonName(first: string | null | undefined, last: string | null | undefined): string {
	return [cleanText(first), cleanText(last)].filter(Boolean).join(' ');
}

function formatAddressBlock(parts: {
	street1: string | null | undefined;
	street2: string | null | undefined;
	suburb: string | null | undefined;
	state: string | null | undefined;
	postalCode: string | null | undefined;
	country: string | null | undefined;
}): string {
	const locality = [cleanText(parts.suburb), cleanText(parts.state), cleanText(parts.postalCode)]
		.filter(Boolean)
		.join(' ');
	const lines = [
		cleanText(parts.street1),
		cleanText(parts.street2),
		locality,
		cleanText(parts.country)
	].filter(Boolean);
	return lines.join(', ');
}

function truncateChangeValue(value: string, maxLen = 140): string {
	const cleaned = value.trim();
	if (!cleaned) return '—';
	if (cleaned.length <= maxLen) return cleaned;
	return `${cleaned.slice(0, maxLen - 1)}…`;
}

function pushScalarChange(
	changes: OrderFieldChange[],
	field: string,
	label: string,
	beforeRaw: string,
	afterRaw: string
) {
	if (beforeRaw === afterRaw) return;
	changes.push({
		field,
		label,
		before: truncateChangeValue(beforeRaw),
		after: truncateChangeValue(afterRaw)
	});
}

function describeLineLabel(line: Pick<OrderSnapshotLine, 'sku' | 'name'>): string {
	const sku = cleanText(line.sku);
	const name = cleanText(line.name);
	if (sku && name) return `${sku} (${name})`;
	return sku || name || 'Line item';
}

function formatDiscountLabel(line: OrderSnapshotLine): string {
	const type = line.discount_type === 'amount' ? 'amount' : 'percent';
	if (type === 'amount') {
		return `${formatCurrency(roundTo(line.discount_amount, 2), 2)} off`;
	}
	return `${roundTo(line.discount_percent, 2).toFixed(2)}%`;
}

function diffSingleLine(before: OrderSnapshotLine, after: OrderSnapshotLine): string[] {
	const diffs: string[] = [];
	if (cleanText(before.sku) !== cleanText(after.sku)) {
		diffs.push(`SKU: ${displayText(before.sku)} → ${displayText(after.sku)}`);
	}
	if (cleanText(before.name) !== cleanText(after.name)) {
		diffs.push(`Name: ${truncateChangeValue(before.name, 60)} → ${truncateChangeValue(after.name, 60)}`);
	}
	if (roundTo(before.qty, 4) !== roundTo(after.qty, 4)) {
		diffs.push(`Qty: ${before.qty} → ${after.qty}`);
	}
	if (roundTo(before.unit_price, 2) !== roundTo(after.unit_price, 2)) {
		diffs.push(
			`Unit Price: ${formatCurrency(before.unit_price, 2)} → ${formatCurrency(after.unit_price, 2)}`
		);
	}
	if (roundTo(before.buy_price, 2) !== roundTo(after.buy_price, 2)) {
		diffs.push(
			`Buy Price: ${formatCurrency(before.buy_price, 2)} → ${formatCurrency(after.buy_price, 2)}`
		);
	}
	const beforeDiscount = formatDiscountLabel(before);
	const afterDiscount = formatDiscountLabel(after);
	if (beforeDiscount !== afterDiscount) {
		diffs.push(`Discount: ${beforeDiscount} → ${afterDiscount}`);
	}
	if (roundTo(before.coupon_discount, 2) !== roundTo(after.coupon_discount, 2)) {
		diffs.push(
			`Coupon: ${formatCurrency(before.coupon_discount, 2)} → ${formatCurrency(after.coupon_discount, 2)}`
		);
	}
	if (Boolean(before.tax_free) !== Boolean(after.tax_free)) {
		diffs.push(`Tax Free: ${before.tax_free ? 'Yes' : 'No'} → ${after.tax_free ? 'Yes' : 'No'}`);
	}
	if (Boolean(before.ignore_backorder) !== Boolean(after.ignore_backorder)) {
		diffs.push(
			`Ignore Backorder: ${before.ignore_backorder ? 'Yes' : 'No'} → ${after.ignore_backorder ? 'Yes' : 'No'}`
		);
	}
	if (cleanText(before.status) !== cleanText(after.status)) {
		diffs.push(`Line Status: ${displayText(before.status)} → ${displayText(after.status)}`);
	}
	if (cleanText(before.line_note) !== cleanText(after.line_note)) {
		diffs.push(
			`Note: ${truncateChangeValue(before.line_note ?? '', 60)} → ${truncateChangeValue(after.line_note ?? '', 60)}`
		);
	}
	return diffs;
}

/**
 * Computes a structured diff between pre-save and post-save order snapshots.
 * Returns `hasChanges: false` when no meaningful fields or line items changed.
 */
export function computeOrderEditDiff(
	before: OrderEditSnapshot,
	after: OrderEditSnapshot
): OrderEditDiffResult {
	const fieldChanges: OrderFieldChange[] = [];

	pushScalarChange(
		fieldChanges,
		'order_type',
		'Order Type',
		cleanText(before.order_type),
		cleanText(after.order_type)
	);
	pushScalarChange(
		fieldChanges,
		'sales_channel',
		'Sales Channel',
		cleanText(before.sales_channel),
		cleanText(after.sales_channel)
	);
	pushScalarChange(
		fieldChanges,
		'doc_template',
		'Document Template',
		cleanText(before.doc_template),
		cleanText(after.doc_template)
	);
	pushScalarChange(
		fieldChanges,
		'purchase_order_number',
		'PO #',
		cleanText(before.purchase_order_number),
		cleanText(after.purchase_order_number)
	);
	pushScalarChange(
		fieldChanges,
		'date_required',
		'Date Required',
		cleanText(before.date_required),
		cleanText(after.date_required)
	);
	pushScalarChange(
		fieldChanges,
		'tax_reference',
		'Tax Reference',
		cleanText(before.tax_reference),
		cleanText(after.tax_reference)
	);

	pushScalarChange(
		fieldChanges,
		'billing_company',
		'Billing Company',
		cleanText(before.billing_company),
		cleanText(after.billing_company)
	);
	pushScalarChange(
		fieldChanges,
		'billing_name',
		'Billing Contact',
		formatPersonName(before.billing_first_name, before.billing_last_name),
		formatPersonName(after.billing_first_name, after.billing_last_name)
	);
	pushScalarChange(
		fieldChanges,
		'billing_email',
		'Billing Email',
		cleanText(before.billing_email),
		cleanText(after.billing_email)
	);
	pushScalarChange(
		fieldChanges,
		'billing_phone',
		'Billing Phone',
		cleanText(before.billing_phone),
		cleanText(after.billing_phone)
	);
	pushScalarChange(
		fieldChanges,
		'billing_address',
		'Billing Address',
		formatAddressBlock({
			street1: before.billing_street_address,
			street2: before.billing_street_address_2,
			suburb: before.billing_suburb_city,
			state: before.billing_state,
			postalCode: before.billing_postal_code,
			country: before.billing_country
		}),
		formatAddressBlock({
			street1: after.billing_street_address,
			street2: after.billing_street_address_2,
			suburb: after.billing_suburb_city,
			state: after.billing_state,
			postalCode: after.billing_postal_code,
			country: after.billing_country
		})
	);

	pushScalarChange(
		fieldChanges,
		'shipping_company',
		'Shipping Company',
		cleanText(before.shipping_company),
		cleanText(after.shipping_company)
	);
	pushScalarChange(
		fieldChanges,
		'shipping_name',
		'Shipping Contact',
		formatPersonName(before.shipping_first_name, before.shipping_last_name),
		formatPersonName(after.shipping_first_name, after.shipping_last_name)
	);
	pushScalarChange(
		fieldChanges,
		'shipping_phone',
		'Shipping Phone',
		cleanText(before.shipping_phone),
		cleanText(after.shipping_phone)
	);
	pushScalarChange(
		fieldChanges,
		'shipping_address',
		'Shipping Address',
		formatAddressBlock({
			street1: before.shipping_street_address,
			street2: before.shipping_street_address_2,
			suburb: before.shipping_suburb_city,
			state: before.shipping_state,
			postalCode: before.shipping_postal_code,
			country: before.shipping_country
		}),
		formatAddressBlock({
			street1: after.shipping_street_address,
			street2: after.shipping_street_address_2,
			suburb: after.shipping_suburb_city,
			state: after.shipping_state,
			postalCode: after.shipping_postal_code,
			country: after.shipping_country
		})
	);

	pushScalarChange(
		fieldChanges,
		'customer_instructions',
		'Customer Instructions',
		cleanText(before.customer_instructions),
		cleanText(after.customer_instructions)
	);
	pushScalarChange(
		fieldChanges,
		'internal_notes',
		'Internal Notes',
		cleanText(before.internal_notes),
		cleanText(after.internal_notes)
	);

	pushScalarChange(
		fieldChanges,
		'shipping_option',
		'Shipping Option',
		cleanText(before.shipping_option),
		cleanText(after.shipping_option)
	);

	const beforeShippingCost = roundTo(before.shipping_cost, 2);
	const afterShippingCost = roundTo(after.shipping_cost, 2);
	if (beforeShippingCost !== afterShippingCost) {
		fieldChanges.push({
			field: 'shipping_cost',
			label: 'Shipping Cost',
			before: formatCurrency(beforeShippingCost, 2),
			after: formatCurrency(afterShippingCost, 2)
		});
	}

	if (Boolean(before.tax_inclusive) !== Boolean(after.tax_inclusive)) {
		fieldChanges.push({
			field: 'tax_inclusive',
			label: 'Tax Mode',
			before: before.tax_inclusive ? 'Tax Inclusive' : 'Tax Exclusive',
			after: after.tax_inclusive ? 'Tax Inclusive' : 'Tax Exclusive'
		});
	}

	const beforeTaxRate = roundTo(before.tax_rate, 3);
	const afterTaxRate = roundTo(after.tax_rate, 3);
	if (beforeTaxRate !== afterTaxRate) {
		fieldChanges.push({
			field: 'tax_rate',
			label: 'Tax Rate',
			before: `${beforeTaxRate}%`,
			after: `${afterTaxRate}%`
		});
	}

	const beforeSurcharge = roundTo(before.surcharge_percent, 2);
	const afterSurcharge = roundTo(after.surcharge_percent, 2);
	if (beforeSurcharge !== afterSurcharge) {
		fieldChanges.push({
			field: 'surcharge_percent',
			label: 'Surcharge',
			before: `${beforeSurcharge.toFixed(2)}%`,
			after: `${afterSurcharge.toFixed(2)}%`
		});
	}

	const lineChanges: OrderLineChange[] = [];
	const beforeById = new Map<number, OrderSnapshotLine>();
	const unmatchedBefore: OrderSnapshotLine[] = [];
	for (const line of before.lines) {
		if (line.id !== null) {
			beforeById.set(line.id, line);
		} else {
			unmatchedBefore.push(line);
		}
	}

	const matchedBeforeIds = new Set<number>();
	const unmatchedAfter: OrderSnapshotLine[] = [];

	for (const afterLine of after.lines) {
		if (afterLine.id !== null && beforeById.has(afterLine.id)) {
			matchedBeforeIds.add(afterLine.id);
			const beforeLine = beforeById.get(afterLine.id)!;
			const diffs = diffSingleLine(beforeLine, afterLine);
			if (diffs.length > 0) {
				lineChanges.push({
					action: 'updated',
					sku: cleanText(afterLine.sku),
					name: cleanText(afterLine.name),
					changes: diffs
				});
			}
		} else {
			unmatchedAfter.push(afterLine);
		}
	}

	for (const beforeLine of before.lines) {
		if (beforeLine.id !== null && !matchedBeforeIds.has(beforeLine.id)) {
			lineChanges.push({
				action: 'removed',
				sku: cleanText(beforeLine.sku),
				name: cleanText(beforeLine.name),
				changes: [
					`${describeLineLabel(beforeLine)} · Qty ${beforeLine.qty} @ ${formatCurrency(beforeLine.unit_price, 2)}`
				]
			});
		}
	}

	for (const beforeLine of unmatchedBefore) {
		lineChanges.push({
			action: 'removed',
			sku: cleanText(beforeLine.sku),
			name: cleanText(beforeLine.name),
			changes: [
				`${describeLineLabel(beforeLine)} · Qty ${beforeLine.qty} @ ${formatCurrency(beforeLine.unit_price, 2)}`
			]
		});
	}

	for (const afterLine of unmatchedAfter) {
		lineChanges.push({
			action: 'added',
			sku: cleanText(afterLine.sku),
			name: cleanText(afterLine.name),
			changes: [
				`${describeLineLabel(afterLine)} · Qty ${afterLine.qty} @ ${formatCurrency(afterLine.unit_price, 2)}`
			]
		});
	}

	const totalBefore = roundTo(before.grand_total, 2);
	const totalAfter = roundTo(after.grand_total, 2);
	const totalChanged = totalBefore !== totalAfter;
	const hasChanges = fieldChanges.length > 0 || lineChanges.length > 0;

	if (!hasChanges) {
		return {
			hasChanges: false,
			summary: '',
			fieldChanges: [],
			lineChanges: [],
			totalBefore,
			totalAfter
		};
	}

	const summaryParts: string[] = [];
	const addedCount = lineChanges.filter((l) => l.action === 'added').length;
	const removedCount = lineChanges.filter((l) => l.action === 'removed').length;
	const updatedCount = lineChanges.filter((l) => l.action === 'updated').length;

	if (addedCount > 0) summaryParts.push(`Added ${addedCount} item${addedCount === 1 ? '' : 's'}`);
	if (removedCount > 0) {
		summaryParts.push(`Removed ${removedCount} item${removedCount === 1 ? '' : 's'}`);
	}
	if (updatedCount > 0) {
		summaryParts.push(`Updated ${updatedCount} item${updatedCount === 1 ? '' : 's'}`);
	}

	if (fieldChanges.length > 0) {
		const fieldPreview = fieldChanges.slice(0, 3).map((change) => change.label);
		if (fieldChanges.length > 3) {
			fieldPreview.push(`+${fieldChanges.length - 3} more`);
		}
		summaryParts.push(fieldPreview.join(', '));
	}

	let summary = summaryParts.join(' · ');
	if (totalChanged) {
		summary += ` · Total ${formatCurrency(totalBefore, 2)} → ${formatCurrency(totalAfter, 2)}`;
	}

	return {
		hasChanges: true,
		summary,
		fieldChanges,
		lineChanges,
		totalBefore,
		totalAfter
	};
}

function findLatestByEventTypes(
	entries: readonly OrderHistoryEntry[],
	eventTypes: readonly OrderHistoryEventType[]
): OrderHistoryEntry | null {
	const typeSet = new Set<OrderHistoryEventType>(eventTypes);
	let latest: OrderHistoryEntry | null = null;
	let latestMs = -Infinity;
	for (const entry of entries) {
		if (!typeSet.has(entry.eventType)) continue;
		const ts = Date.parse(entry.occurredAt);
		const score = Number.isFinite(ts) ? ts : 0;
		if (!latest || score > latestMs || (score === latestMs && entry.id > latest.id)) {
			latest = entry;
			latestMs = score;
		}
	}
	return latest;
}

function findEarliestByEventTypes(
	entries: readonly OrderHistoryEntry[],
	eventTypes: readonly OrderHistoryEventType[]
): OrderHistoryEntry | null {
	const typeSet = new Set<OrderHistoryEventType>(eventTypes);
	let earliest: OrderHistoryEntry | null = null;
	let earliestMs = Infinity;
	for (const entry of entries) {
		if (!typeSet.has(entry.eventType)) continue;
		const ts = Date.parse(entry.occurredAt);
		const score = Number.isFinite(ts) ? ts : 0;
		if (!earliest || score < earliestMs || (score === earliestMs && entry.id < earliest.id)) {
			earliest = entry;
			earliestMs = score;
		}
	}
	return earliest;
}

function formatActorLabel(entry: Pick<OrderHistoryEntry, 'actorName' | 'actorEmail'>): string | null {
	const name = cleanText(entry.actorName);
	if (name) return name;
	const email = cleanText(entry.actorEmail);
	return email || null;
}

/**
 * Derives the 5-step milestone summary strip from order state, history logs, and quote approvals.
 */
export function deriveOrderMilestones(params: {
	status: string;
	createdAt: string;
	creatorName?: string | null;
	maropostOrderId?: string | null;
	maropostSyncedAt?: string | null;
	maropostSyncError?: string | null;
	history: readonly OrderHistoryEntry[];
	quoteApprovals?: readonly OrderQuoteApprovalSummary[];
}): OrderMilestoneItem[] {
	const {
		status,
		createdAt,
		creatorName,
		maropostOrderId,
		maropostSyncedAt,
		maropostSyncError,
		history,
		quoteApprovals = []
	} = params;

	// 1. Created
	const createdEntry = findEarliestByEventTypes(history, ['order_created', 'backorder_created']);
	const createdMilestone: OrderMilestoneItem = {
		key: 'created',
		label: createdEntry?.eventType === 'backorder_created' ? 'Backorder' : 'Created',
		state: 'completed',
		statusText: createdEntry?.eventType === 'backorder_created' ? 'Split' : 'Created',
		timestamp: createdEntry?.occurredAt ?? createdAt,
		actorText: createdEntry ? formatActorLabel(createdEntry) : cleanText(creatorName) || null,
		detail: null
	};

	// 2. Superadmin Review
	const approvedEntry = findLatestByEventTypes(history, ['review_approved']);
	const startedReviewEntry = findLatestByEventTypes(history, ['review_started']);
	const cancelledReviewEntry = findLatestByEventTypes(history, ['review_cancelled']);
	let reviewedMilestone: OrderMilestoneItem;

	if (approvedEntry) {
		reviewedMilestone = {
			key: 'reviewed',
			label: 'Review',
			state: 'completed',
			statusText: 'Approved',
			timestamp: approvedEntry.occurredAt,
			actorText: formatActorLabel(approvedEntry),
			detail: approvedEntry.metadata.nextStatus ? `→ ${approvedEntry.metadata.nextStatus}` : null
		};
	} else if (status === 'Under Review') {
		reviewedMilestone = {
			key: 'reviewed',
			label: 'Review',
			state: 'active',
			statusText: 'Under Review',
			timestamp: startedReviewEntry?.occurredAt ?? null,
			actorText: startedReviewEntry ? formatActorLabel(startedReviewEntry) : null,
			detail: 'Locked for sales'
		};
	} else if (cancelledReviewEntry && status === 'Cancelled') {
		reviewedMilestone = {
			key: 'reviewed',
			label: 'Review',
			state: 'error',
			statusText: 'Cancelled',
			timestamp: cancelledReviewEntry.occurredAt,
			actorText: formatActorLabel(cancelledReviewEntry),
			detail: null
		};
	} else if (status === 'For Review') {
		reviewedMilestone = {
			key: 'reviewed',
			label: 'Review',
			state: 'pending',
			statusText: 'For Review',
			timestamp: null,
			actorText: null,
			detail: 'Awaiting superadmin'
		};
	} else if (createdEntry?.metadata.skippedReview === true) {
		reviewedMilestone = {
			key: 'reviewed',
			label: 'Review',
			state: 'completed',
			statusText: 'Skipped',
			timestamp: createdEntry.occurredAt,
			actorText: formatActorLabel(createdEntry),
			detail: 'Skipped on creation'
		};
	} else {
		reviewedMilestone = {
			key: 'reviewed',
			label: 'Review',
			state: 'completed',
			statusText: 'Completed',
			timestamp: startedReviewEntry?.occurredAt ?? null,
			actorText: startedReviewEntry ? formatActorLabel(startedReviewEntry) : null,
			detail: null
		};
	}

	// 3. Quote Sent
	const quoteSentCount = history.filter((entry) => entry.eventType === 'quote_sent').length;
	const latestQuoteSent = findLatestByEventTypes(history, ['quote_sent']);
	const quoteMilestone: OrderMilestoneItem =
		quoteSentCount > 0 && latestQuoteSent
			? {
					key: 'quote_sent',
					label: 'Quote Sent',
					state: 'completed',
					statusText: quoteSentCount > 1 ? `Sent (${quoteSentCount}×)` : 'Sent',
					timestamp: latestQuoteSent.occurredAt,
					actorText: formatActorLabel(latestQuoteSent),
					detail: latestQuoteSent.metadata.toRecipients?.[0] ?? null
				}
			: createdEntry?.metadata.skippedCustomerConfirmation === true
				? {
						key: 'quote_sent',
						label: 'Quote Sent',
						state: 'completed',
						statusText: 'Skipped',
						timestamp: createdEntry.occurredAt,
						actorText: formatActorLabel(createdEntry),
						detail: 'Confirmation skipped'
					}
				: {
						key: 'quote_sent',
						label: 'Quote Sent',
						state: 'pending',
						statusText: 'Not sent',
						timestamp: null,
						actorText: null,
						detail: null
					};

	// 4. Customer Response
	const respondedApprovals = quoteApprovals
		.filter((entry) => Boolean(entry.responseAction || entry.approvedAt))
		.sort((a, b) => {
			const tsA = Date.parse(a.respondedAt ?? a.approvedAt ?? a.createdAt) || 0;
			const tsB = Date.parse(b.respondedAt ?? b.approvedAt ?? b.createdAt) || 0;
			return tsB - tsA;
		});
	const latestApproval = respondedApprovals[0] ?? null;
	const latestCustomerEntry = findLatestByEventTypes(history, [
		'quote_approved',
		'quote_adjustment_requested',
		'quote_cancellation_requested'
	]);

	let customerMilestone: OrderMilestoneItem;
	const latestApprovalTs = latestApproval
		? Date.parse(latestApproval.respondedAt ?? latestApproval.approvedAt ?? latestApproval.createdAt) || 0
		: -1;
	const latestCustomerEntryTs = latestCustomerEntry
		? Date.parse(latestCustomerEntry.occurredAt) || 0
		: -1;
	const useCustomerEntryFirst =
		Boolean(latestCustomerEntry) &&
		(!latestApproval ||
			latestCustomerEntry?.metadata.manualApproval === true ||
			latestCustomerEntryTs > latestApprovalTs);

	if (useCustomerEntryFirst && latestCustomerEntry) {
		const isApprove = latestCustomerEntry.eventType === 'quote_approved';
		const isAdjust = latestCustomerEntry.eventType === 'quote_adjustment_requested';
		customerMilestone = {
			key: 'customer_response',
			label: latestCustomerEntry.metadata.manualApproval ? 'Quote Approval' : 'Customer',
			state: isApprove ? 'completed' : isAdjust ? 'warning' : 'error',
			statusText: isApprove ? 'Quote Approved' : isAdjust ? 'Adjust Req.' : 'Cancelled',
			timestamp: latestCustomerEntry.occurredAt,
			actorText: formatActorLabel(latestCustomerEntry),
			detail: latestCustomerEntry.metadata.purchaseOrderNumber
				? `PO: ${latestCustomerEntry.metadata.purchaseOrderNumber}`
				: latestCustomerEntry.metadata.manualApproval
					? 'Marked manually'
					: null
		};
	} else if (latestApproval) {
		const action =
			latestApproval.responseAction ?? (latestApproval.approvedAt ? 'approve' : null);
		const ts = latestApproval.respondedAt ?? latestApproval.approvedAt ?? latestApproval.createdAt;
		const responder =
			cleanText(latestApproval.respondedByName) ||
			cleanText(latestApproval.approvedByName) ||
			'Customer';
		if (action === 'approve') {
			customerMilestone = {
				key: 'customer_response',
				label: 'Customer',
				state: 'completed',
				statusText: 'Quote Approved',
				timestamp: ts,
				actorText: responder,
				detail: latestApproval.approvedPoNumber ? `PO: ${latestApproval.approvedPoNumber}` : null
			};
		} else if (action === 'adjust') {
			customerMilestone = {
				key: 'customer_response',
				label: 'Customer',
				state: 'warning',
				statusText: 'Adjust Req.',
				timestamp: ts,
				actorText: responder,
				detail: null
			};
		} else {
			customerMilestone = {
				key: 'customer_response',
				label: 'Customer',
				state: 'error',
				statusText: 'Cancelled',
				timestamp: ts,
				actorText: responder,
				detail: null
			};
		}
	} else if (status === 'Quote Approved') {
		customerMilestone =
			createdEntry?.metadata.skippedCustomerConfirmation === true
				? {
						key: 'customer_response',
						label: 'Quote Approval',
						state: 'completed',
						statusText: 'Skipped',
						timestamp: createdEntry.occurredAt,
						actorText: formatActorLabel(createdEntry),
						detail: 'Skipped on creation'
					}
				: {
						key: 'customer_response',
						label: 'Quote Approval',
						state: 'completed',
						statusText: 'Quote Approved',
						timestamp: null,
						actorText: null,
						detail: null
					};
	} else {
		customerMilestone = {
			key: 'customer_response',
			label: 'Customer',
			state: 'pending',
			statusText: quoteSentCount > 0 ? 'Awaiting' : '—',
			timestamp: null,
			actorText: null,
			detail: null
		};
	}

	// 5. Maropost
	const latestMaropostSuccess = findLatestByEventTypes(history, [
		'maropost_order_created',
		'maropost_order_split',
		'maropost_quote_updated',
		'maropost_quote_replaced'
	]);
	const latestMaropostError = findLatestByEventTypes(history, ['maropost_sync_failed']);
	const cleanMaropostId = cleanText(maropostOrderId);

	let maropostMilestone: OrderMilestoneItem;
	if (cleanMaropostId) {
		maropostMilestone = {
			key: 'maropost',
			label: 'Maropost',
			state: 'completed',
			statusText: cleanMaropostId,
			timestamp: maropostSyncedAt ?? latestMaropostSuccess?.occurredAt ?? null,
			actorText: latestMaropostSuccess ? formatActorLabel(latestMaropostSuccess) : null,
			detail: 'Synced'
		};
	} else if (status === 'Backorder') {
		const heldEntry = findLatestByEventTypes(history, [
			'maropost_held_backorder',
			'maropost_cancelled_to_backorder',
			'backorder_created'
		]);
		maropostMilestone = {
			key: 'maropost',
			label: 'Maropost',
			state: 'warning',
			statusText: 'Backorder',
			timestamp: heldEntry?.occurredAt ?? null,
			actorText: heldEntry ? formatActorLabel(heldEntry) : null,
			detail: 'Held locally'
		};
	} else if (cleanText(maropostSyncError)) {
		maropostMilestone = {
			key: 'maropost',
			label: 'Maropost',
			state: 'error',
			statusText: 'Sync Error',
			timestamp: latestMaropostError?.occurredAt ?? null,
			actorText: latestMaropostError ? formatActorLabel(latestMaropostError) : null,
			detail: null
		};
	} else {
		maropostMilestone = {
			key: 'maropost',
			label: 'Maropost',
			state: 'pending',
			statusText: 'Not synced',
			timestamp: null,
			actorText: null,
			detail: null
		};
	}

	return [
		createdMilestone,
		reviewedMilestone,
		quoteMilestone,
		customerMilestone,
		maropostMilestone
	];
}

export function filterOrderHistoryEntries(
	entries: readonly OrderHistoryEntry[],
	filter: OrderHistoryFilter
): OrderHistoryEntry[] {
	if (filter === 'all') return [...entries];
	return entries.filter((entry) => entry.category === filter);
}

export function countOrderHistoryByCategory(
	entries: readonly OrderHistoryEntry[]
): Record<OrderHistoryFilter, number> {
	const counts: Record<OrderHistoryFilter, number> = {
		all: entries.length,
		status: 0,
		email: 0,
		quote: 0,
		maropost: 0,
		edit: 0,
		note: 0
	};
	for (const entry of entries) {
		counts[entry.category] += 1;
	}
	return counts;
}

export function formatHistorySydneyDateTime(iso: string | null | undefined): string {
	return formatSydneyDateTime(iso);
}

export function formatRelativeHistoryTime(
	iso: string | null | undefined,
	nowMs: number = Date.now()
): string {
	if (!iso?.trim()) return '';
	const parsed = Date.parse(iso);
	if (!Number.isFinite(parsed)) return '';
	const diffSec = Math.floor((nowMs - parsed) / 1000);
	if (diffSec < 0) return 'just now';
	if (diffSec < 60) return 'just now';
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m ago`;
	const diffHours = Math.floor(diffMin / 60);
	if (diffHours < 24) return `${diffHours}h ago`;
	const diffDays = Math.floor(diffHours / 24);
	if (diffDays < 30) return `${diffDays}d ago`;
	const diffMonths = Math.floor(diffDays / 30);
	if (diffMonths < 12) return `${diffMonths}mo ago`;
	const diffYears = Math.floor(diffDays / 365);
	return `${diffYears}y ago`;
}

function extractDomain(email: string): string {
	const trimmed = email.trim().toLowerCase();
	const atIdx = trimmed.lastIndexOf('@');
	if (atIdx === -1) return '';
	return trimmed.slice(atIdx + 1);
}

function isOutboundEmailMessage(
	message: OrderEmailMessage,
	tenantDomains?: readonly string[]
): boolean {
	const fromEmail = (message.fromEmail ?? '').trim().toLowerCase();
	if (!fromEmail) return false;
	const fromDomain = extractDomain(fromEmail);

	if (fromDomain && tenantDomains && tenantDomains.length > 0) {
		for (const domain of tenantDomains) {
			if (domain.trim().toLowerCase() === fromDomain) {
				return true;
			}
		}
	}

	const sourceMailbox = (message.sourceMailbox ?? '').trim().toLowerCase();
	if (!sourceMailbox) return false;
	if (fromEmail === sourceMailbox) return true;
	const sourceDomain = extractDomain(sourceMailbox);
	return Boolean(fromDomain && sourceDomain && fromDomain === sourceDomain);
}

function formatEmailParticipants(participants: readonly OrderEmailParticipant[]): string[] {
	return participants
		.map((p) => (p.name?.trim() ? `${p.name.trim()} <${p.address.trim()}>` : p.address.trim()))
		.filter(Boolean);
}

/**
 * Converts a synced Outlook/Exchange `OrderEmailMessage` into a synthetic timeline entry.
 * Uses negative IDs (`-message.id`) so they never collide with `order_history_logs.id`.
 */
export function convertOrderEmailToHistoryEntry(
	message: OrderEmailMessage,
	currentUserEmail?: string | null,
	tenantDomains?: readonly string[]
): OrderHistoryEntry {
	const outbound = isOutboundEmailMessage(message, tenantDomains);
	const direction: 'inbound' | 'outbound' = outbound ? 'outbound' : 'inbound';
	const prefix = outbound ? 'Email sent' : 'Email received';
	const cleanSubject = (message.subject ?? '').trim();
	const fullTitle = cleanSubject ? `${prefix}: ${cleanSubject}` : prefix;
	const title = fullTitle.length <= 200 ? fullTitle : `${fullTitle.slice(0, 199)}…`;

	const rawBody = (message.bodyText || message.bodyPreview || '').trim();
	const split = splitQuotedEmailBody(rawBody);
	const primaryBody = (split.latestText || message.bodyPreview || '').trim();
	const collapsedSnippet = primaryBody.replace(/\s+/g, ' ').trim();
	const description = collapsedSnippet
		? collapsedSnippet.length <= 240
			? collapsedSnippet
			: `${collapsedSnippet.slice(0, 239)}…`
		: null;
	const emailBodyText = primaryBody
		? primaryBody.length <= 4000
			? primaryBody
			: `${primaryBody.slice(0, 3999)}…`
		: null;

	const outlookResolved = resolveOutlookWebLink(message, currentUserEmail);

	return {
		id: -Math.abs(message.id),
		orderId: message.orderId,
		eventType: 'email_conversation',
		category: 'email',
		severity: 'info',
		title,
		description,
		actorType: outbound ? 'user' : 'customer',
		actorUserId: null,
		actorName: message.fromName?.trim() || null,
		actorEmail: message.fromEmail?.trim() || null,
		actorRole: outbound ? null : 'customer',
		metadata: {
			emailMessageId: message.id,
			emailDirection: direction,
			fromEmail: message.fromEmail?.trim() || null,
			toRecipients: formatEmailParticipants(message.toRecipients),
			ccRecipients: formatEmailParticipants(message.ccRecipients),
			subject: cleanSubject || null,
			emailBodyText,
			hasAttachments: Boolean(message.hasAttachments),
			sourceMailbox: message.sourceMailbox?.trim() || null,
			outlookWebLink: outlookResolved?.url ?? null
		},
		occurredAt: message.sentAt,
		createdAt: message.syncedAt || message.sentAt
	};
}

/**
 * Merges persisted `order_history_logs` entries with synced `order_emails`, sorted newest-first.
 */
export function mergeOrderHistoryWithEmails(
	entries: readonly OrderHistoryEntry[],
	emails: readonly OrderEmailMessage[],
	currentUserEmail?: string | null,
	tenantDomains?: readonly string[]
): OrderHistoryEntry[] {
	if (emails.length === 0) return [...entries];
	const emailEntries = emails.map((msg) =>
		convertOrderEmailToHistoryEntry(msg, currentUserEmail, tenantDomains)
	);
	return [...entries, ...emailEntries].sort((a, b) => {
		const tsA = Date.parse(a.occurredAt);
		const tsB = Date.parse(b.occurredAt);
		const safeA = Number.isFinite(tsA) ? tsA : 0;
		const safeB = Number.isFinite(tsB) ? tsB : 0;
		if (safeB !== safeA) return safeB - safeA;
		return b.id - a.id;
	});
}
