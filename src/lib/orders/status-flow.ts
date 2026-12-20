import { isSuperAdmin, type AppRole } from '#lib/auth/rbac.ts';
import { isOrderLockedForRole, type OrderStatus } from './constants.ts';
import { isOrderMaropostSourceOfTruth } from './maropost-order.ts';

/**
 * Local workflow statuses selectable in the gated Superadmin Status Override modal.
 * Excludes Maropost-managed fulfillment statuses (`New`, `Pending`, `Pick`, `Pack`,
 * `Dispatched`, `Completed`) and the legacy `Quote` status.
 */
export const LOCAL_OVERRIDE_STATUS_OPTIONS = [
	'For Review',
	'Under Review',
	'Quote Ready',
	'Quote Sent',
	'Quote Adjustment',
	'Quote Approved',
	'Backorder',
	'Cancelled'
] as const satisfies readonly OrderStatus[];

export type LocalOverrideOrderStatus = (typeof LOCAL_OVERRIDE_STATUS_OPTIONS)[number];

const SUBMIT_FOR_REVIEW_ALLOWED_STATUSES = new Set<string>([
	'Quote Ready',
	'Quote',
	'Quote Sent',
	'Quote Adjustment',
	'Quote Approved',
	'Backorder'
]);

const MARK_QUOTE_APPROVED_ALLOWED_STATUSES = new Set<string>([
	'Quote Ready',
	'Quote Sent',
	'Quote Adjustment'
]);

function hasMaropostOrderId(maropostOrderId: string | null | undefined): boolean {
	return typeof maropostOrderId === 'string' && maropostOrderId.trim().length > 0;
}

export function isOrderLocallyCancelled(params: {
	status: string;
	maropostOrderId?: string | null;
}): boolean {
	return (
		params.status.trim() === 'Cancelled' &&
		!isOrderMaropostSourceOfTruth({
			status: params.status,
			maropostOrderId: params.maropostOrderId
		})
	);
}

export function isOrderReadOnlyForUser(params: {
	status: string;
	role: AppRole | null | undefined;
	maropostOrderId?: string | null;
}): boolean {
	return (
		isOrderLockedForRole(params.status, params.role) ||
		isOrderMaropostSourceOfTruth({
			status: params.status,
			maropostOrderId: params.maropostOrderId
		}) ||
		params.status.trim() === 'Cancelled'
	);
}

export function canStartReview(params: {
	status: string;
	role: AppRole | null | undefined;
}): boolean {
	return params.status.trim() === 'For Review' && isSuperAdmin(params.role);
}

export function canSubmitForReview(params: {
	status: string;
	role: AppRole | null | undefined;
	maropostOrderId?: string | null;
}): boolean {
	if (isOrderReadOnlyForUser(params)) return false;
	return SUBMIT_FOR_REVIEW_ALLOWED_STATUSES.has(params.status.trim());
}

export function canMarkQuoteApproved(params: {
	status: string;
	role: AppRole | null | undefined;
	maropostOrderId?: string | null;
}): boolean {
	if (isOrderReadOnlyForUser(params)) return false;
	const status = params.status.trim();
	if (MARK_QUOTE_APPROVED_ALLOWED_STATUSES.has(status)) return true;
	return status === 'Quote' && !hasMaropostOrderId(params.maropostOrderId);
}

export function canCancelOrder(params: {
	status: string;
	role: AppRole | null | undefined;
	maropostOrderId?: string | null;
}): boolean {
	if (isOrderReadOnlyForUser(params)) return false;
	return params.status.trim() !== 'Cancelled';
}

export function canReopenCancelledOrder(params: {
	status: string;
	maropostOrderId?: string | null;
}): boolean {
	return isOrderLocallyCancelled(params);
}

export function canCreateOrderInMaropostAction(params: {
	status: string;
	role: AppRole | null | undefined;
	maropostOrderId?: string | null;
}): boolean {
	if (isOrderReadOnlyForUser(params)) return false;
	if (hasMaropostOrderId(params.maropostOrderId)) return false;
	const status = params.status.trim();
	return status === 'Quote Approved' || status === 'Backorder';
}

export function canOverrideOrderStatus(params: {
	status: string;
	role: AppRole | null | undefined;
	maropostOrderId?: string | null;
}): boolean {
	return (
		isSuperAdmin(params.role) &&
		!isOrderMaropostSourceOfTruth({
			status: params.status,
			maropostOrderId: params.maropostOrderId
		})
	);
}

export interface NewOrderSkipOptions {
	skipReview: boolean;
	skipCustomerConfirmation: boolean;
}

export interface NewOrderSubmissionResolution {
	status: 'For Review' | 'Quote Ready' | 'Quote Approved';
	skipReview: boolean;
	skipCustomerConfirmation: boolean;
	shouldNotifyForReview: boolean;
	requiresResolvedRequestedLines: boolean;
}

export function resolveNewOrderSubmission(
	options: Partial<NewOrderSkipOptions>
): NewOrderSubmissionResolution {
	const skipCustomerConfirmation = Boolean(options.skipCustomerConfirmation);
	const skipReview = Boolean(options.skipReview) || skipCustomerConfirmation;

	if (skipCustomerConfirmation) {
		return {
			status: 'Quote Approved',
			skipReview: true,
			skipCustomerConfirmation: true,
			shouldNotifyForReview: false,
			requiresResolvedRequestedLines: true
		};
	}

	if (skipReview) {
		return {
			status: 'Quote Ready',
			skipReview: true,
			skipCustomerConfirmation: false,
			shouldNotifyForReview: false,
			requiresResolvedRequestedLines: true
		};
	}

	return {
		status: 'For Review',
		skipReview: false,
		skipCustomerConfirmation: false,
		shouldNotifyForReview: true,
		requiresResolvedRequestedLines: false
	};
}

export function isValidOverrideTargetStatus(
	currentStatus: string,
	targetStatus: string
): targetStatus is LocalOverrideOrderStatus {
	const cleanedTarget = targetStatus.trim();
	if (cleanedTarget === currentStatus.trim()) return false;
	return (LOCAL_OVERRIDE_STATUS_OPTIONS as readonly string[]).includes(cleanedTarget);
}

export function getOrderStatusBadgeClass(status: string): string {
	switch (status.trim()) {
		case 'Completed':
		case 'Dispatched':
			return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
		case 'Quote Approved':
			return 'bg-emerald-50 text-emerald-800 ring-emerald-600/25';
		case 'Cancelled':
			return 'bg-red-50 text-red-700 ring-red-600/20';
		case 'Under Review':
			return 'bg-sky-50 text-sky-700 ring-sky-600/20';
		case 'Quote Ready':
			return 'bg-teal-50 text-teal-700 ring-teal-600/20';
		case 'Quote':
			return 'bg-cyan-50 text-cyan-700 ring-cyan-600/20';
		case 'Quote Sent':
			return 'bg-violet-50 text-violet-700 ring-violet-600/20';
		case 'Quote Adjustment':
			return 'bg-rose-50 text-rose-700 ring-rose-600/20';
		case 'Backorder':
			return 'bg-orange-50 text-orange-700 ring-orange-600/20';
		case 'For Review':
		case 'Pending':
			return 'bg-amber-50 text-amber-800 ring-amber-600/20';
		case 'New':
		case 'Pick':
		case 'Pack':
			return 'bg-indigo-50 text-indigo-700 ring-indigo-600/20';
		default:
			return 'bg-slate-100 text-slate-700 ring-slate-500/20';
	}
}
