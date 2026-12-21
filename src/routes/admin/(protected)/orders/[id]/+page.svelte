<script lang="ts">
	import { enhance } from '$app/forms';
	import { afterNavigate, invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { isSuperAdmin } from '#lib/auth/rbac.ts';
	import OrderForm from '#lib/components/orders/OrderForm.svelte';
	import OrderHistoryDrawer from '#lib/components/orders/OrderHistoryDrawer.svelte';
	import SendQuoteDrawer from '#lib/components/orders/SendQuoteDrawer.svelte';
	import { notifications } from '#lib/notifications.svelte.ts';
	import { canSendQuoteToCustomer } from '#lib/orders/customer-quote-email.ts';
	import {
		formatCurrency,
		getOrderDisplayNumber,
		isOrderLockedForRole,
		type OrderFormValues
	} from '#lib/orders/constants.ts';
	import { buildOrderDraftStorageKey, clearOrderDraft } from '#lib/orders/draft-storage.ts';
	import { clearLocalLineImagesForScope } from '#lib/orders/local-image-storage.ts';
	import {
		canConvertMaropostQuoteToNewOrder,
		recomputeMaropostSplitPreview,
		type MaropostOrderSplitPreview
	} from '#lib/orders/maropost-order.ts';
	import {
		ORDER_HISTORY_CATEGORIES,
		type OrderHistoryFilter
	} from '#lib/orders/order-history.ts';
	import { formatSydneyDateTime } from '#lib/orders/quote-approval.ts';
	import {
		LOCAL_OVERRIDE_STATUS_OPTIONS,
		canCancelOrder,
		canCreateOrderInMaropostAction,
		canMarkQuoteApproved,
		canOverrideOrderStatus,
		canReopenCancelledOrder,
		canStartReview,
		canSubmitForReview,
		getOrderStatusBadgeClass,
		isOrderLocallyCancelled,
		isOrderReadOnlyForUser
	} from '#lib/orders/status-flow.ts';
	import type {
		OrderFooterPrimaryAction,
		OrderFooterSecondaryAction
	} from '#lib/orders/footer-actions.ts';
	import type { OrderPdfDataResponse } from '#lib/orders/order-pdf.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let deleteModalOpen = $state(false);
	let deleting = $state(false);
	let reviewModalOpen = $state(false);
	let reviewModalDismissedForOrderId = $state<number | null>(null);
	let startingReview = $state(false);
	let emailSyncNonce = $state(0);
	let historyDrawerOpen = $state(false);
	let historyDrawerInitialFilter = $state<OrderHistoryFilter>('all');
	let historyDrawerFilterNonce = $state(0);
	let historyEntryCount = $state<number | null>(null);
	let sendQuoteDrawerOpen = $state(false);
	let sendQuoteSending = $state(false);
	let convertQuoteToNewModalOpen = $state(false);
	let convertingQuoteToNew = $state(false);
	let convertQuoteToNewError = $state<string | null>(null);
	let refreshingFromMaropost = $state(false);
	let exportingPdf = $state(false);
	let formDirty = $state(false);
	let liveUnresolvedRequestedCount = $state(0);

	let submitForReviewModalOpen = $state(false);
	let submittingForReview = $state(false);
	let submitForReviewError = $state<string | null>(null);

	let markApprovedModalOpen = $state(false);
	let markingApproved = $state(false);
	let markApprovedError = $state<string | null>(null);
	let markApprovedPoNumber = $state('');
	let markApprovedNote = $state('');

	let cancelOrderModalOpen = $state(false);
	let cancellingOrder = $state(false);
	let cancelOrderError = $state<string | null>(null);
	let cancelOrderReason = $state('');

	let reopenOrderModalOpen = $state(false);
	let reopeningOrder = $state(false);
	let reopenOrderError = $state<string | null>(null);

	let overrideStatusModalOpen = $state(false);
	let overridingStatus = $state(false);
	let overrideStatusError = $state<string | null>(null);
	let overrideTargetStatus = $state('');
	let overrideReason = $state('');

	let maropostModalOpen = $state(false);
	let maropostPreviewLoading = $state(false);
	let maropostPreviewError = $state<string | null>(null);
	let maropostPreview = $state<MaropostOrderSplitPreview | null>(null);
	let modalIgnoreBackorderIds = $state<number[]>([]);
	let holdWholeOrderAsBackorder = $state(false);
	let maropostSubmitting = $state(false);
	let maropostActionResult = $state<{
		action: 'created' | 'split_and_created' | 'held_backorder';
		maropostOrderId: string | null;
		childBackorder: { id: number; orderNumber: string } | null;
		warnings: string[];
	} | null>(null);

	const canManageShipping = $derived(isSuperAdmin(data.role));
	const isSuperadminUser = $derived(isSuperAdmin(data.role));
	const isReadOnlyForSales = $derived(isOrderLockedForRole(data.status, data.role));
	const isMaropostSourceOfTruth = $derived(data.maropostPullSync.isSourceOfTruth);
	const isLocallyCancelled = $derived(
		isOrderLocallyCancelled({
			status: data.status,
			maropostOrderId: data.maropostOrderId
		})
	);
	const isOrderReadOnly = $derived(
		isOrderReadOnlyForUser({
			status: data.status,
			role: data.role,
			maropostOrderId: data.maropostOrderId
		})
	);
	const showRawMaropostStatusBadge = $derived(
		Boolean(
			data.maropostPullSync.rawMaropostStatus &&
				data.maropostPullSync.rawMaropostStatus.trim().toLowerCase() !==
					data.status.trim().toLowerCase()
		)
	);
	const hasUnresolvedRequestedSkus = $derived(
		data.unresolvedRequestedSkus.length > 0 || liveUnresolvedRequestedCount > 0
	);
	const showStartReviewAction = $derived(
		canStartReview({ status: data.status, role: data.role })
	);
	const canSendQuote = $derived(!isOrderReadOnly && canSendQuoteToCustomer(data.status));
	const showMarkQuoteApprovedAction = $derived(
		canMarkQuoteApproved({
			status: data.status,
			role: data.role,
			maropostOrderId: data.maropostOrderId
		})
	);
	const showSubmitForReviewAction = $derived(
		canSubmitForReview({
			status: data.status,
			role: data.role,
			maropostOrderId: data.maropostOrderId
		})
	);
	const showHeaderCancelOrderAction = $derived(
		!(isSuperadminUser && data.status === 'Under Review') &&
			canCancelOrder({
				status: data.status,
				role: data.role,
				maropostOrderId: data.maropostOrderId
			})
	);
	const showReopenOrderAction = $derived(
		canReopenCancelledOrder({
			status: data.status,
			maropostOrderId: data.maropostOrderId
		})
	);
	const canOverrideStatusAction = $derived(
		canOverrideOrderStatus({
			status: data.status,
			role: data.role,
			maropostOrderId: data.maropostOrderId
		})
	);
	const availableOverrideStatuses = $derived(
		LOCAL_OVERRIDE_STATUS_OPTIONS.filter((option) => option !== data.status)
	);
	const canConvertQuoteToNew = $derived(
		!isOrderReadOnly &&
			canConvertMaropostQuoteToNewOrder({
				status: data.status,
				maropostOrderId: data.maropostOrderId
			})
	);
	const canCreateMaropostOrder = $derived(
		canCreateOrderInMaropostAction({
			status: data.status,
			role: data.role,
			maropostOrderId: data.maropostOrderId
		})
	);

	const unresolvedSkuTooltip =
		'Resolve all "Will be requested" products first (submit for review and save changes)';

	const footerPrimaryAction = $derived.by<OrderFooterPrimaryAction | null>(() => {
		if (isMaropostSourceOfTruth) {
			return {
				label: 'Refresh from Maropost',
				loadingLabel: 'Refreshing...',
				icon: 'refresh',
				loading: refreshingFromMaropost,
				tone: 'slate',
				onClick: () => void handleRefreshFromMaropost()
			};
		}

		if (showReopenOrderAction) {
			return {
				label: 'Reopen for Review',
				icon: 'reopen',
				tone: 'amber',
				onClick: () => {
					reopenOrderError = null;
					reopenOrderModalOpen = true;
				}
			};
		}

		if (isOrderReadOnly) {
			return null;
		}

		if (showStartReviewAction) {
			return {
				label: 'Start Review',
				icon: 'review',
				tone: 'sky',
				onClick: () => (reviewModalOpen = true)
			};
		}

		if (data.status === 'Quote Ready' || data.status === 'Quote Adjustment') {
			return {
				label: 'Send Quote to Customer',
				icon: 'send',
				tone: 'indigo',
				disabled: hasUnresolvedRequestedSkus,
				title: hasUnresolvedRequestedSkus ? unresolvedSkuTooltip : 'Send quote to customer',
				onClick: () => (sendQuoteDrawerOpen = true)
			};
		}

		if (data.status === 'Quote Sent') {
			return {
				label: 'Mark Quote Approved',
				icon: 'check',
				tone: 'emerald',
				disabled: hasUnresolvedRequestedSkus,
				title: hasUnresolvedRequestedSkus
					? unresolvedSkuTooltip
					: 'Mark quote as approved offline',
				onClick: openMarkApprovedModal
			};
		}

		if (data.status === 'Quote') {
			if (canConvertQuoteToNew) {
				return {
					label: 'Change to New Order',
					icon: 'check',
					tone: 'green',
					onClick: () => {
						convertQuoteToNewError = null;
						convertQuoteToNewModalOpen = true;
					}
				};
			}
			if (canSendQuote) {
				return {
					label: 'Send Quote to Customer',
					icon: 'send',
					tone: 'indigo',
					disabled: hasUnresolvedRequestedSkus,
					title: hasUnresolvedRequestedSkus ? unresolvedSkuTooltip : 'Send quote to customer',
					onClick: () => (sendQuoteDrawerOpen = true)
				};
			}
		}

		if (canCreateMaropostOrder) {
			return {
				label: 'Create Order in Maropost',
				icon: 'create',
				tone: 'green',
				onClick: () => void openMaropostModal()
			};
		}

		return null;
	});

	const footerSecondaryActions = $derived.by<OrderFooterSecondaryAction[]>(() => {
		if (isMaropostSourceOfTruth) {
			return [];
		}

		if (showReopenOrderAction) {
			return canOverrideStatusAction
				? [
						{
							id: 'override-status',
							label: 'Override Status',
							tone: 'warning',
							onClick: openOverrideStatusModal
						}
					]
				: [];
		}

		if (isOrderReadOnly) {
			return [];
		}

		const items: OrderFooterSecondaryAction[] = [];

		if (data.status === 'Quote Sent' && canSendQuote) {
			items.push({
				id: 'resend-quote',
				label: 'Resend Quote to Customer',
				disabled: hasUnresolvedRequestedSkus,
				title: hasUnresolvedRequestedSkus ? unresolvedSkuTooltip : 'Resend quote email to customer',
				onClick: () => (sendQuoteDrawerOpen = true)
			});
		} else if (data.status === 'Quote' && canConvertQuoteToNew && canSendQuote) {
			items.push({
				id: 'send-quote',
				label: 'Send Quote to Customer',
				disabled: hasUnresolvedRequestedSkus,
				title: hasUnresolvedRequestedSkus ? unresolvedSkuTooltip : 'Send quote to customer',
				onClick: () => (sendQuoteDrawerOpen = true)
			});
		}

		if (
			showMarkQuoteApprovedAction &&
			data.status !== 'Quote Sent'
		) {
			items.push({
				id: 'mark-quote-approved',
				label: 'Mark Quote Approved',
				disabled: hasUnresolvedRequestedSkus,
				title: hasUnresolvedRequestedSkus
					? unresolvedSkuTooltip
					: 'Mark quote as approved offline',
				onClick: openMarkApprovedModal
			});
		}

		if (showSubmitForReviewAction) {
			items.push({
				id: 'submit-for-review',
				label: 'Submit for Review',
				onClick: () => {
					submitForReviewError = null;
					submitForReviewModalOpen = true;
				}
			});
		}

		if (showHeaderCancelOrderAction) {
			items.push({
				id: 'cancel-order',
				label: 'Cancel Order',
				tone: 'danger',
				onClick: () => {
					cancelOrderError = null;
					cancelOrderReason = '';
					cancelOrderModalOpen = true;
				}
			});
		}

		const utilityItems: OrderFooterSecondaryAction[] = [];
		if (canOverrideStatusAction) {
			utilityItems.push({
				id: 'override-status',
				label: 'Override Status',
				tone: 'warning',
				dividerBefore: true,
				onClick: openOverrideStatusModal
			});
		}
		if (!isOrderReadOnly) {
			utilityItems.push({
				id: 'delete-order',
				label: `Delete ${data.orderType}`,
				tone: 'danger',
				dividerBefore: utilityItems.length === 0,
				onClick: () => (deleteModalOpen = true)
			});
		}

		return [...items, ...utilityItems];
	});
	const hasRelatedOrders = $derived(
		Boolean(data.parentOrder) || data.childBackorders.length > 0
	);
	const displayOrderNumber = $derived(
		getOrderDisplayNumber({
			orderNumber: data.orderNumber,
			maropostOrderId: data.maropostOrderId
		})
	);
	const showLocalOrderRef = $derived(
		Boolean(
			data.maropostOrderId &&
				data.maropostOrderId.trim().toLowerCase() !== data.orderNumber.trim().toLowerCase()
		)
	);
	const effectiveMaropostPreview = $derived(
		maropostPreview
			? recomputeMaropostSplitPreview(maropostPreview, modalIgnoreBackorderIds)
			: null
	);
	const shortageAllocations = $derived(
		effectiveMaropostPreview
			? effectiveMaropostPreview.allocations.filter((alloc) => alloc.stockShortageDetected)
			: []
	);

	function toggleModalBackorder(lineId: number, treatAsBackorder: boolean) {
		if (treatAsBackorder) {
			modalIgnoreBackorderIds = modalIgnoreBackorderIds.filter((id) => id !== lineId);
		} else if (!modalIgnoreBackorderIds.includes(lineId)) {
			modalIgnoreBackorderIds = [...modalIgnoreBackorderIds, lineId];
		}
	}

	async function openMaropostModal() {
		maropostModalOpen = true;
		maropostPreviewLoading = true;
		maropostPreviewError = null;
		maropostPreview = null;
		modalIgnoreBackorderIds = [];
		holdWholeOrderAsBackorder = false;

		try {
			const res = await fetch('/admin/orders/api/maropost-order', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'preview',
					orderId: data.orderId
				})
			});
			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				preview?: MaropostOrderSplitPreview;
				error?: string;
			};
			if (!res.ok || !payload.ok || !payload.preview) {
				maropostPreviewError = payload.error || `Unable to check stock (HTTP ${res.status}).`;
				return;
			}
			maropostPreview = payload.preview;
			modalIgnoreBackorderIds = payload.preview.allocations
				.filter((alloc) => alloc.ignoreBackorder)
				.map((alloc) => alloc.line.id);
		} catch (err) {
			maropostPreviewError =
				err instanceof Error ? err.message : 'Network error while checking Maropost stock.';
		} finally {
			maropostPreviewLoading = false;
		}
	}

	function closeMaropostModal() {
		if (maropostSubmitting) return;
		maropostModalOpen = false;
	}

	async function handleConfirmMaropostOrder() {
		if (maropostSubmitting || !effectiveMaropostPreview) return;
		maropostSubmitting = true;
		maropostPreviewError = null;

		try {
			const res = await fetch('/admin/orders/api/maropost-order', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'submit',
					orderId: data.orderId,
					holdWholeOrder:
						effectiveMaropostPreview.hasZeroInStock ||
						(effectiveMaropostPreview.mode === 'partial' && holdWholeOrderAsBackorder),
					ignoreBackorderLineIds: modalIgnoreBackorderIds
				})
			});

			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				action?: 'created' | 'split_and_created' | 'held_backorder';
				maropostOrderId?: string | null;
				childBackorder?: { id: number; orderNumber: string } | null;
				warnings?: string[];
				error?: string;
			};

			if (!res.ok || !payload.ok || !payload.action) {
				const errMsg = payload.error || `Failed to create order (HTTP ${res.status}).`;
				maropostPreviewError = errMsg;
				toast.error('Maropost order creation failed', { message: errMsg });
				return;
			}

			maropostActionResult = {
				action: payload.action,
				maropostOrderId: payload.maropostOrderId ?? null,
				childBackorder: payload.childBackorder ?? null,
				warnings: payload.warnings ?? []
			};
			maropostModalOpen = false;
			await invalidateAll();

			if (payload.action === 'held_backorder') {
				toast.info('Moved to Backorder', {
					message: `${displayOrderNumber} was held locally as Backorder (not sent to Maropost).`
				});
			} else if (payload.action === 'split_and_created') {
				toast.success('Order split & sent to Maropost', {
					message: payload.childBackorder
						? `Created Maropost order ${payload.maropostOrderId} and linked backorder ${payload.childBackorder.orderNumber}.`
						: `Created Maropost order ${payload.maropostOrderId}.`
				});
			} else {
				toast.success('Created order in Maropost', {
					message: `Maropost order ${payload.maropostOrderId} created cleanly.`
				});
			}
		} catch (err) {
			const errMsg =
				err instanceof Error ? err.message : 'Network error while creating order in Maropost.';
			maropostPreviewError = errMsg;
			toast.error('Maropost order creation failed', { message: errMsg });
		} finally {
			maropostSubmitting = false;
		}
	}

	const initialValues: OrderFormValues = $derived(
		form && 'values' in form && form.values
			? (form.values as OrderFormValues)
			: data.initialValues
	);
	const initialCustomer = $derived(data.initialCustomer);

	const fieldErrors: Record<string, string> = $derived(
		form && 'fieldErrors' in form && form.fieldErrors
			? (form.fieldErrors as Record<string, string>)
			: {}
	);

	const formError: string | null = $derived(
		form && 'error' in form && typeof form.error === 'string' ? form.error : null
	);

	const formMaropostError: string | null = $derived(
		form && 'maropostError' in form && typeof form.maropostError === 'string'
			? form.maropostError
			: null
	);
	const maropostOrderSaved = $derived(
		Boolean(form && 'maropostOrderSaved' in form && form.maropostOrderSaved)
	);

	const updateSucceeded = $derived(Boolean(form && 'success' in form && form.success));
	const hasUnsavedChanges = $derived(
		!isOrderReadOnly &&
			(formDirty || Boolean(!updateSucceeded && form && 'values' in form && form.values))
	);
	const statusAction = $derived(
		form && 'statusAction' in form && typeof form.statusAction === 'string'
			? form.statusAction
			: null
	);
	const overrideResultTargetStatus = $derived(
		form && 'overrideTargetStatus' in form && typeof form.overrideTargetStatus === 'string'
			? form.overrideTargetStatus
			: null
	);
	const reviewJustStarted = $derived(Boolean(form && 'reviewStarted' in form && form.reviewStarted));
	const quoteConvertedToNew = $derived(
		form &&
			'quoteConvertedToNew' in form &&
			form.quoteConvertedToNew &&
			typeof form.quoteConvertedToNew === 'object'
			? (form.quoteConvertedToNew as {
					maropostOrderId: string;
					alreadyNewInMaropost?: boolean;
					warnings: string[];
				})
			: null
	);
	const reviewAction = $derived(
		form && 'reviewAction' in form && typeof form.reviewAction === 'string'
			? form.reviewAction
			: null
	);
	const quoteReadyNotification = $derived(
		form &&
			'quoteReadyNotification' in form &&
			form.quoteReadyNotification &&
			typeof form.quoteReadyNotification === 'object'
			? (form.quoteReadyNotification as {
					attempted?: boolean;
					sent?: boolean;
					recipientEmail?: string | null;
					warning?: string | null;
				})
			: null
	);
	const forReviewNotification = $derived(
		form &&
			'forReviewNotification' in form &&
			form.forReviewNotification &&
			typeof form.forReviewNotification === 'object'
			? (form.forReviewNotification as {
					attempted?: boolean;
					sent?: boolean;
					recipients?: string[];
					warning?: string | null;
				})
			: null
	);
	const formMaropostResult = $derived(
		form &&
			'maropostResult' in form &&
			form.maropostResult &&
			typeof form.maropostResult === 'object'
			? (form.maropostResult as {
					action:
						| 'created'
						| 'split_and_created'
						| 'held_backorder'
						| 'updated_in_place'
						| 'replaced_quote'
						| 'replaced_and_split'
						| 'cancelled_to_backorder';
					maropostOrderId: string | null;
					previousMaropostOrderId?: string | null;
					childBackorder: { id: number; orderNumber: string } | null;
					warnings: string[];
				})
			: null
	);
	const displayedMaropostError = $derived(
		formMaropostError ??
			(!updateSucceeded &&
			!maropostActionResult &&
			!quoteConvertedToNew &&
			!(isMaropostSourceOfTruth && data.maropostPullSync.attempted && !data.maropostPullSync.ok)
				? data.maropostSyncError
				: null)
	);

	$effect(() => {
		if (form) {
			maropostActionResult = null;
		}
	});

	let toastedCreatedOrderId: number | null = null;

	$effect(() => {
		if (data.created) {
			const storageKey = buildOrderDraftStorageKey(data.user?.id);
			clearOrderDraft(storageKey);
			void clearLocalLineImagesForScope(storageKey);

			if (toastedCreatedOrderId !== data.orderId) {
				toastedCreatedOrderId = data.orderId;
				if (data.status === 'For Review') {
					toast.success(`${data.orderType} submitted for review`, {
						message: `${displayOrderNumber} was created and submitted for review.`
					});
				} else if (data.status === 'Quote Ready') {
					toast.success(`${data.orderType} created as Quote Ready`, {
						message: `${displayOrderNumber} was created (review skipped) and is ready to send to the customer.`
					});
				} else if (data.status === 'Quote Approved') {
					toast.success(`${data.orderType} created as Quote Approved`, {
						message: `${displayOrderNumber} was created (review & customer confirmation skipped) and is ready for Maropost.`
					});
				} else {
					toast.success(`${data.orderType} created`, {
						message: `${displayOrderNumber} was created successfully.`
					});
				}
			}
		}
	});

	$effect(() => {
		if (data.notificationsSummary) {
			notifications.hydrateSummary(data.notificationsSummary);
		}
	});

	afterNavigate(({ to }) => {
		const targetUrl = to?.url ?? page.url;
		if (targetUrl.searchParams.get('history') !== '1') return;

		const rawTab = targetUrl.searchParams.get('historyTab')?.trim() ?? '';
		const validTab: OrderHistoryFilter =
			rawTab === 'all' || (ORDER_HISTORY_CATEGORIES as readonly string[]).includes(rawTab)
				? (rawTab as OrderHistoryFilter)
				: 'all';

		historyDrawerInitialFilter = validTab;
		historyDrawerFilterNonce += 1;
		historyDrawerOpen = true;

		const cleanedUrl = new URL(targetUrl.href);
		cleanedUrl.searchParams.delete('history');
		cleanedUrl.searchParams.delete('historyTab');
		queueMicrotask(() => {
			try {
				replaceState(cleanedUrl, page.state);
			} catch {
				// Ignore if router state changed before microtask ran
			}
		});
	});

	$effect(() => {
		if (
			isSuperadminUser &&
			data.status === 'For Review' &&
			reviewModalDismissedForOrderId !== data.orderId
		) {
			reviewModalOpen = true;
		} else if (data.status !== 'For Review') {
			reviewModalOpen = false;
		}
	});

	function dismissReviewModal() {
		if (startingReview) return;
		reviewModalDismissedForOrderId = data.orderId;
		reviewModalOpen = false;
	}

	function statusBadgeClass(status: string): string {
		return getOrderStatusBadgeClass(status);
	}

	function openMarkApprovedModal() {
		markApprovedError = null;
		markApprovedPoNumber = initialValues.purchase_order_number ?? '';
		markApprovedNote = '';
		markApprovedModalOpen = true;
	}

	function openOverrideStatusModal() {
		overrideStatusError = null;
		overrideTargetStatus = availableOverrideStatuses[0] ?? '';
		overrideReason = '';
		overrideStatusModalOpen = true;
	}
	async function handleQuoteSent(result: {
		sentAt: string;
		sentTo: string;
		fromEmail: string;
		attachmentCount?: number;
		brochureCount?: number;
		warning: string | null;
	}) {
		const parts = [`From ${result.fromEmail}`];
		if (result.attachmentCount && result.attachmentCount > 0) {
			parts.push(
				`${result.attachmentCount} attachment${result.attachmentCount === 1 ? '' : 's'}`
			);
		}
		if (result.brochureCount && result.brochureCount > 0) {
			parts.push(`${result.brochureCount} brochure${result.brochureCount === 1 ? '' : 's'}`);
		}
		toast.success(`Quote sent to ${result.sentTo}`, parts.join(' · '));
		if (result.warning) {
			toast.warning('Quote tracking warning', result.warning);
		}
		await invalidateAll();
		emailSyncNonce += 1;
	}

	async function handleRefreshFromMaropost() {
		if (refreshingFromMaropost) return;
		refreshingFromMaropost = true;
		try {
			await invalidateAll();
			if (!data.maropostPullSync.ok) {
				toast.error('Maropost refresh failed', {
					message: data.maropostPullSync.error ?? 'Unable to sync from Maropost.'
				});
			} else if (data.maropostPullSync.changed) {
				toast.success('Synced updates from Maropost', {
					message:
						data.maropostPullSync.changeSummary ?? 'Order updated with latest Maropost data.'
				});
			} else {
				toast.info('Already up to date', {
					message: `No changes found in Maropost for ${displayOrderNumber}.`
				});
			}
		} catch (err) {
			toast.error('Maropost refresh failed', {
				message: err instanceof Error ? err.message : 'Unable to refresh order from Maropost.'
			});
		} finally {
			refreshingFromMaropost = false;
		}
	}

	async function handleExportPdf() {
		if (exportingPdf) return;
		if (hasUnsavedChanges) {
			toast.info('Exporting last saved order', {
				message: 'Save your changes first to include recent edits in the PDF.'
			});
		}

		exportingPdf = true;
		try {
			const res = await fetch(`/admin/orders/${data.orderId}/pdf-data`, {
				headers: { Accept: 'application/json' }
			});
			const payload = (await res.json().catch(() => ({}))) as
				| OrderPdfDataResponse
				| { ok?: false; error?: string };

			if (!res.ok || !payload.ok) {
				const errMsg =
					'error' in payload && typeof payload.error === 'string' && payload.error.trim()
						? payload.error
						: `Unable to load order PDF data (HTTP ${res.status}).`;
				toast.error('PDF export failed', { message: errMsg });
				return;
			}

			const { downloadOrderPdf } = await import('#lib/orders/order-pdf-client.ts');
			await downloadOrderPdf(payload);
		} catch (err) {
			toast.error('PDF export failed', {
				message: err instanceof Error ? err.message : 'Unable to generate PDF file.'
			});
		} finally {
			exportingPdf = false;
		}
	}
</script>

<svelte:head>
	<title>{displayOrderNumber} — Orders &amp; Quotes — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			if (sendQuoteDrawerOpen && !sendQuoteSending) {
				sendQuoteDrawerOpen = false;
			} else if (historyDrawerOpen) {
				historyDrawerOpen = false;
			} else if (overrideStatusModalOpen && !overridingStatus) {
				overrideStatusModalOpen = false;
			} else if (markApprovedModalOpen && !markingApproved) {
				markApprovedModalOpen = false;
			} else if (submitForReviewModalOpen && !submittingForReview) {
				submitForReviewModalOpen = false;
			} else if (cancelOrderModalOpen && !cancellingOrder) {
				cancelOrderModalOpen = false;
			} else if (reopenOrderModalOpen && !reopeningOrder) {
				reopenOrderModalOpen = false;
			} else if (maropostModalOpen && !maropostSubmitting) {
				closeMaropostModal();
			} else if (convertQuoteToNewModalOpen && !convertingQuoteToNew) {
				convertQuoteToNewModalOpen = false;
			} else if (reviewModalOpen && !startingReview) {
				dismissReviewModal();
			} else if (deleteModalOpen && !deleting) {
				deleteModalOpen = false;
			}
		}
	}}
/>

<div class="space-y-6">
	<div class="flex flex-wrap items-start justify-between gap-4">
		<div>
			<nav class="flex items-center gap-2 text-xs font-medium text-slate-500" aria-label="Breadcrumb">
				<a href="/admin/orders" class="hover:text-slate-900">Orders &amp; Quotes</a>
				<span aria-hidden="true">/</span>
				<span class="text-slate-900">{displayOrderNumber}</span>
			</nav>

			<div class="mt-2 flex flex-wrap items-center gap-2.5">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
					{displayOrderNumber}
				</h1>
				<span class="inline-flex items-center rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-medium text-slate-700">
					{data.orderType}
				</span>
				<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {statusBadgeClass(data.status)}">
					{data.status}
				</span>
				{#if data.maropostOrderId}
					<span class="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
						Maropost Synced
					</span>
				{/if}
				{#if showRawMaropostStatusBadge && data.maropostPullSync.rawMaropostStatus}
					<span
						title={`Live Maropost status: ${data.maropostPullSync.rawMaropostStatus}`}
						class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300/70 ring-inset"
					>
						Maropost: {data.maropostPullSync.rawMaropostStatus}
					</span>
				{/if}
				{#if showLocalOrderRef}
					<span class="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-medium text-slate-600 ring-1 ring-slate-300/60 ring-inset">
						Ref: {data.orderNumber}
					</span>
				{/if}
			</div>
			<p class="mt-1 text-sm text-slate-600">{data.displayName}</p>
		</div>

		<div class="flex shrink-0 items-center gap-2">
			<button
				type="button"
				disabled={exportingPdf}
				onclick={() => void handleExportPdf()}
				class="inline-flex min-h-9.5 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-xs transition-colors hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-emerald-800 focus:ring-2 focus:ring-emerald-600/20 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
			>
				{#if exportingPdf}
					<svg class="h-4 w-4 shrink-0 animate-spin text-emerald-700" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
					</svg>
					<span>Exporting PDF...</span>
				{:else}
					<svg class="h-4 w-4 shrink-0 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m.75 12 3 3m0 0 3-3m-3 3v-6m-1.5-9H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
						/>
					</svg>
					<span>Export PDF</span>
				{/if}
			</button>
		</div>
	</div>

	{#if maropostActionResult}
		<div
			class="rounded-lg border px-4 py-3 text-sm {maropostActionResult.action === 'held_backorder'
				? 'border-orange-200 bg-orange-50 text-orange-900'
				: 'border-emerald-200 bg-emerald-50 text-emerald-900'}"
			role="status"
		>
			{#if maropostActionResult.action === 'held_backorder'}
				Order was held locally with status <strong>Backorder</strong> and was not sent to Maropost.
			{:else if maropostActionResult.action === 'split_and_created'}
				Created order in Maropost with Order ID{' '}
				<strong class="font-mono">{maropostActionResult.maropostOrderId}</strong> (status{' '}
				<strong>New</strong>) for in-stock items.
				{#if maropostActionResult.childBackorder}
					Remaining items were placed on linked backorder{' '}
					<a
						href={`/admin/orders/${maropostActionResult.childBackorder.id}`}
						class="font-semibold underline hover:text-emerald-950"
					>
						{maropostActionResult.childBackorder.orderNumber}
					</a>.
				{/if}
			{:else}
				Created order in Maropost with Order ID{' '}
				<strong class="font-mono">{maropostActionResult.maropostOrderId}</strong> (status{' '}
				<strong>New</strong>).
			{/if}
			{#if maropostActionResult.warnings.length > 0}
				<p class="mt-1 text-xs text-amber-800">
					Warnings: {maropostActionResult.warnings.join('; ')}
				</p>
			{/if}
		</div>
	{/if}

	{#if hasRelatedOrders}
		<section class="rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-xs sm:px-5">
			<h2 class="text-xs font-semibold tracking-wide text-slate-500 uppercase">Related Orders</h2>
			<div class="mt-2.5 flex flex-wrap gap-2.5">
				{#if data.parentOrder}
					<a
						href={`/admin/orders/${data.parentOrder.id}`}
						class="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs transition-colors hover:border-slate-300 hover:bg-slate-100"
					>
						<span class="font-medium text-slate-500">Parent:</span>
						<span class="font-semibold text-slate-900">
							{getOrderDisplayNumber(data.parentOrder)}
						</span>
						<span class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset {statusBadgeClass(data.parentOrder.status)}">
							{data.parentOrder.status}
						</span>
						{#if data.parentOrder.maropostOrderId}
							<span class="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
								Maropost
							</span>
						{/if}
					</a>
				{/if}

				{#each data.childBackorders as related (related.id)}
					<a
						href={`/admin/orders/${related.id}`}
						class="inline-flex items-center gap-2 rounded-lg border border-orange-200/80 bg-orange-50/50 px-3 py-1.5 text-xs transition-colors hover:border-orange-300 hover:bg-orange-50"
					>
						<span class="font-medium text-orange-800">Backorder:</span>
						<span class="font-semibold text-slate-900">
							{getOrderDisplayNumber(related)}
						</span>
						<span class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset {statusBadgeClass(related.status)}">
							{related.status}
						</span>
						<span class="tabular-nums text-slate-600">{formatCurrency(related.grandTotal, 2)}</span>
						{#if related.maropostOrderId}
							<span class="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
								Maropost
							</span>
						{/if}
					</a>
				{/each}
			</div>
		</section>
	{/if}

	{#if isReadOnlyForSales}
		<div class="rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900" role="status">
			This order is currently <strong>Under Review</strong> by an administrator. Editing is locked for sales users.
		</div>
	{:else if isLocallyCancelled}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900" role="status">
			This order is <strong>Cancelled</strong> and is read-only. Click{' '}
			<strong>Reopen for Review</strong> in the footer below to unlock it and return it to{' '}
			<strong>For Review</strong>.
		</div>
	{/if}

	{#if !isOrderReadOnly && (canSendQuote || showMarkQuoteApprovedAction) && hasUnresolvedRequestedSkus}
		<div class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900" role="status">
			<strong>Action needed:</strong> This order has unresolved <strong>"Will be requested"</strong> line items.
			Save any product replacements or click <strong>Submit for Review</strong> so a superadmin can create them in Maropost before sending the quote or marking it Quote Approved.
		</div>
	{/if}

	{#if isMaropostSourceOfTruth}
		{#if data.maropostPullSync.attempted && !data.maropostPullSync.ok}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 shadow-xs"
				role="alert"
			>
				<div class="min-w-0 flex-1 space-y-1">
					<p class="font-semibold">
						Showing cached order data — could not refresh from Maropost
					</p>
					<p class="text-xs text-amber-900">
						{data.maropostPullSync.error || 'Unknown error while fetching order from Maropost.'}
						{#if data.maropostPullSync.syncedAt}
							{' '}Last synced: {formatSydneyDateTime(data.maropostPullSync.syncedAt)}.
						{/if}
					</p>
				</div>
				<button
					type="button"
					disabled={refreshingFromMaropost}
					onclick={() => void handleRefreshFromMaropost()}
					class="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-60"
				>
					{refreshingFromMaropost ? 'Retrying...' : 'Retry'}
				</button>
			</div>
		{:else}
			<div
				class="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-950"
				role="status"
			>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<p>
						This order is managed in <strong>Maropost</strong> and is read-only in this app.
						Updates made in Maropost are synced automatically on page load.
					</p>
					{#if data.maropostPullSync.syncedAt}
						<span class="text-xs font-medium text-emerald-800">
							Last synced: {formatSydneyDateTime(data.maropostPullSync.syncedAt)}
						</span>
					{/if}
				</div>
				{#if data.maropostPullSync.changed && data.maropostPullSync.changeSummary}
					<p class="mt-1.5 text-xs font-medium text-emerald-900">
						Updated from Maropost: {data.maropostPullSync.changeSummary}
					</p>
				{/if}
			</div>
		{/if}
	{/if}

	{#if displayedMaropostError}
		<div class="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 shadow-xs" role="alert">
			<div class="flex items-start gap-3">
				<span class="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">
					!
				</span>
				<div class="min-w-0 flex-1 space-y-1">
					<p class="font-semibold text-red-950">
						{data.maropostOrderId ? 'Maropost Quote Sync Failed' : 'Maropost Order Creation Failed'}
					</p>
					<p class="whitespace-pre-wrap break-words text-red-800">{displayedMaropostError}</p>
					<p class="text-xs text-red-700">
						{#if maropostOrderSaved}
							Your order edits were saved, and the status remains <strong>{data.status}</strong> until the Quote is created in Maropost.
						{:else}
							Resolve the issue below and submit again to create the Quote in Maropost.
						{/if}
					</p>
				</div>
			</div>
		</div>
	{/if}

	{#if reviewJustStarted}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Review started. This order is now <strong>Under Review</strong> and locked for sales users.
		</div>
	{:else if statusAction === 'mark_quote_approved'}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Quote marked as <strong>Quote Approved</strong>. You can now click{' '}
			<strong>Create Order in Maropost</strong> when ready.
		</div>
	{:else if statusAction === 'submit_for_review'}
		<div class="space-y-2">
			<div class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="status">
				Order submitted back to <strong>For Review</strong>.
				{#if forReviewNotification?.sent}
					Notification email sent to{' '}
					<strong>{forReviewNotification.recipients?.join(', ') || 'the review team'}</strong>.
				{/if}
			</div>
			{#if forReviewNotification && !forReviewNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Status updated to For Review, but the notification email could not be sent:
					{forReviewNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if statusAction === 'cancel_order'}
		<div class="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800" role="status">
			Order marked as <strong>Cancelled</strong>.
		</div>
	{:else if statusAction === 'reopen_order'}
		<div class="space-y-2">
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				Order reopened and moved to <strong>For Review</strong>.
				{#if forReviewNotification?.sent}
					Notification email sent to{' '}
					<strong>{forReviewNotification.recipients?.join(', ') || 'the review team'}</strong>.
				{/if}
			</div>
			{#if forReviewNotification && !forReviewNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Order reopened, but the For Review notification email could not be sent:
					{forReviewNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if statusAction === 'override_status'}
		<div class="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="status">
			Superadmin overrode status to <strong>{overrideResultTargetStatus ?? data.status}</strong> (logged in Order History).
		</div>
	{:else if quoteConvertedToNew}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			{#if quoteConvertedToNew.alreadyNewInMaropost}
				Maropost order <strong class="font-mono">{quoteConvertedToNew.maropostOrderId}</strong> was already{' '}
				<strong>New</strong> in Maropost. Local status updated to <strong>New</strong>.
			{:else}
				Changed Maropost order <strong class="font-mono">{quoteConvertedToNew.maropostOrderId}</strong> from{' '}
				<strong>Quote</strong> to <strong>New</strong>.
			{/if}
			{#if quoteConvertedToNew.warnings.length > 0}
				<p class="mt-1 text-xs text-amber-800">
					Maropost warnings: {quoteConvertedToNew.warnings.join('; ')}
				</p>
			{/if}
		</div>
	{:else if updateSucceeded && formMaropostResult?.action === 'cancelled_to_backorder'}
		<div class="space-y-2">
			<div class="rounded-lg border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900" role="status">
				Cancelled Maropost Quote{' '}
				<strong class="font-mono">{formMaropostResult.previousMaropostOrderId}</strong> and moved this order to{' '}
				<strong>Backorder</strong> locally (0 stock available).
				{#if quoteReadyNotification?.sent && quoteReadyNotification.recipientEmail}
					Notification email sent to <strong>{quoteReadyNotification.recipientEmail}</strong>.
				{:else if quoteReadyNotification?.sent}
					Notification email sent to the order creator.
				{/if}
				{#if formMaropostResult.warnings.length > 0}
					<p class="mt-1 text-xs text-amber-800">
						Maropost warnings: {formMaropostResult.warnings.join('; ')}
					</p>
				{/if}
			</div>
			{#if quoteReadyNotification && !quoteReadyNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Order updated, but the Quote Ready notification email could not be sent:
					{quoteReadyNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if updateSucceeded && formMaropostResult?.action === 'updated_in_place'}
		<div class="space-y-2">
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				Updated Quote <strong class="font-mono">{formMaropostResult.maropostOrderId}</strong> in Maropost.
				{#if quoteReadyNotification?.sent && quoteReadyNotification.recipientEmail}
					Notification email sent to <strong>{quoteReadyNotification.recipientEmail}</strong>.
				{:else if quoteReadyNotification?.sent}
					Notification email sent to the order creator.
				{/if}
				{#if forReviewNotification?.sent}
					Notification email sent to{' '}
					<strong>{forReviewNotification.recipients?.join(', ') || 'the review team'}</strong>.
				{/if}
				{#if formMaropostResult.warnings.length > 0}
					<p class="mt-1 text-xs text-amber-800">
						Maropost warnings: {formMaropostResult.warnings.join('; ')}
					</p>
				{/if}
			</div>
			{#if quoteReadyNotification && !quoteReadyNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Quote saved in Maropost, but the Quote Ready notification email could not be sent:
					{quoteReadyNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
			{#if forReviewNotification && !forReviewNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Order updated, but the For Review notification email could not be sent:
					{forReviewNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if updateSucceeded && (formMaropostResult?.action === 'replaced_quote' || formMaropostResult?.action === 'replaced_and_split')}
		<div class="space-y-2">
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				Updated Quote in Maropost: created new Order ID{' '}
				<strong class="font-mono">{formMaropostResult.maropostOrderId}</strong> and cancelled previous Quote{' '}
				<strong class="font-mono">{formMaropostResult.previousMaropostOrderId}</strong>.
				{#if formMaropostResult.childBackorder}
					Remaining out-of-stock items were placed on linked backorder{' '}
					<a
						href={`/admin/orders/${formMaropostResult.childBackorder.id}`}
						class="font-semibold underline hover:text-emerald-950"
					>
						{formMaropostResult.childBackorder.orderNumber}
					</a>.
				{/if}
				{#if quoteReadyNotification?.sent && quoteReadyNotification.recipientEmail}
					Notification email sent to <strong>{quoteReadyNotification.recipientEmail}</strong>.
				{:else if quoteReadyNotification?.sent}
					Notification email sent to the order creator.
				{/if}
				{#if forReviewNotification?.sent}
					Notification email sent to{' '}
					<strong>{forReviewNotification.recipients?.join(', ') || 'the review team'}</strong>.
				{/if}
				{#if formMaropostResult.warnings.length > 0}
					<p class="mt-1 text-xs text-amber-800">
						Maropost warnings: {formMaropostResult.warnings.join('; ')}
					</p>
				{/if}
			</div>
			{#if quoteReadyNotification && !quoteReadyNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Quote saved in Maropost, but the Quote Ready notification email could not be sent:
					{quoteReadyNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
			{#if forReviewNotification && !forReviewNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Order updated, but the For Review notification email could not be sent:
					{forReviewNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if updateSucceeded && formMaropostResult?.action === 'held_backorder'}
		<div class="space-y-2">
			<div class="rounded-lg border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900" role="status">
				None of the items on this order currently have available stock in Maropost, so it was moved to{' '}
				<strong>Backorder</strong> locally instead of being sent to Maropost.
				{#if quoteReadyNotification?.sent && quoteReadyNotification.recipientEmail}
					Notification email sent to <strong>{quoteReadyNotification.recipientEmail}</strong>.
				{:else if quoteReadyNotification?.sent}
					Notification email sent to the order creator.
				{/if}
			</div>
			{#if quoteReadyNotification && !quoteReadyNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Order moved to Backorder, but the notification email could not be sent:
					{quoteReadyNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if updateSucceeded && reviewAction === 'quote_ready'}
		<div class="space-y-2">
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				{#if formMaropostResult?.maropostOrderId}
					Created Quote in Maropost (Order ID:{' '}
					<strong class="font-mono">{formMaropostResult.maropostOrderId}</strong>) and set status to{' '}
					<strong>Quote</strong>.
				{:else}
					Status changed to <strong>Quote Ready</strong>.
				{/if}
				{#if formMaropostResult?.childBackorder}
					Remaining out-of-stock items were placed on linked backorder{' '}
					<a
						href={`/admin/orders/${formMaropostResult.childBackorder.id}`}
						class="font-semibold underline hover:text-emerald-950"
					>
						{formMaropostResult.childBackorder.orderNumber}
					</a>.
				{/if}
				{#if quoteReadyNotification?.sent && quoteReadyNotification.recipientEmail}
					Notification email sent to <strong>{quoteReadyNotification.recipientEmail}</strong>.
				{:else if quoteReadyNotification?.sent}
					Notification email sent to the order creator.
				{/if}
				{#if formMaropostResult && formMaropostResult.warnings.length > 0}
					<p class="mt-1 text-xs text-amber-800">
						Maropost warnings: {formMaropostResult.warnings.join('; ')}
					</p>
				{/if}
			</div>
			{#if quoteReadyNotification && !quoteReadyNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Quote saved in Maropost, but the notification email could not be sent:
					{quoteReadyNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if updateSucceeded && formMaropostResult}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Created Quote in Maropost (Order ID:{' '}
			<strong class="font-mono">{formMaropostResult.maropostOrderId}</strong>) and updated status to{' '}
			<strong>Quote</strong>.
			{#if formMaropostResult.childBackorder}
				Remaining out-of-stock items were placed on linked backorder{' '}
				<a
					href={`/admin/orders/${formMaropostResult.childBackorder.id}`}
					class="font-semibold underline hover:text-emerald-950"
				>
					{formMaropostResult.childBackorder.orderNumber}
				</a>.
			{/if}
			{#if formMaropostResult.warnings.length > 0}
				<p class="mt-1 text-xs text-amber-800">
					Maropost warnings: {formMaropostResult.warnings.join('; ')}
				</p>
			{/if}
		</div>
	{:else if updateSucceeded && reviewAction === 'save_draft'}
		<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
			Draft saved. This order remains <strong>Under Review</strong>.
		</div>
	{:else if updateSucceeded && reviewAction === 'cancel'}
		<div class="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800" role="status">
			Order marked as <strong>Cancelled</strong>.
		</div>
	{:else if updateSucceeded}
		<div class="space-y-2">
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				{data.orderType} updated successfully.
				{#if forReviewNotification?.sent}
					Notification email sent to{' '}
					<strong>{forReviewNotification.recipients?.join(', ') || 'the review team'}</strong>.
				{/if}
			</div>
			{#if forReviewNotification && !forReviewNotification.sent}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Order updated, but the For Review notification email could not be sent:
					{forReviewNotification.warning || 'Unknown email error.'}
				</div>
			{/if}
		</div>
	{:else if data.created}
		<div class="space-y-2">
			<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
				{data.status === 'For Review'
					? `${data.orderType} submitted for review.`
					: data.status === 'Quote Ready'
						? `${data.orderType} created as Quote Ready (review skipped).`
						: data.status === 'Quote Approved'
							? `${data.orderType} created as Quote Approved (review & customer confirmation skipped).`
							: `${data.orderType} created successfully.`}
				{#if data.reviewNotified}
					Notification email sent to{' '}
					<strong>{data.reviewNotifyRecipients.join(', ') || 'the review team'}</strong>.
				{/if}
			</div>
			{#if data.reviewNotifyWarning}
				<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900" role="alert">
					Order submitted for review, but the notification email could not be sent:
					{data.reviewNotifyWarning}
				</div>
			{/if}
		</div>
	{/if}

	<OrderHistoryDrawer
		orderId={data.orderId}
		orderDisplayNumber={displayOrderNumber}
		orderStatus={data.status}
		createdAt={data.createdAt}
		creatorName={data.creatorSummary?.name ?? data.creatorSummary?.email ?? null}
		maropostOrderId={data.maropostOrderId}
		maropostSyncedAt={data.maropostSyncedAt}
		maropostSyncError={data.maropostSyncError}
		initialEntries={data.orderHistory}
		orderEmails={data.orderEmails}
		initialEmailsLastSyncedAt={data.emailsLastSyncedAt}
		emailRefreshNonce={emailSyncNonce}
		currentUserEmail={data.user?.email ?? null}
		tenantDomains={data.tenantDomains}
		quoteApprovals={data.quoteApprovals}
		quoteSnapshotHashes={data.quoteSnapshotHashes}
		initialFilter={historyDrawerInitialFilter}
		initialFilterNonce={historyDrawerFilterNonce}
		bind:open={historyDrawerOpen}
		bind:entryCount={historyEntryCount}
	/>

	<OrderForm
		mode="edit"
		orderId={data.orderId}
		orderDisplayNumber={displayOrderNumber}
		isSuperadmin={isSuperadminUser}
		hasMaropostOrder={Boolean(data.maropostOrderId)}
		action="?/update"
		{initialValues}
		{initialCustomer}
		childBackorders={data.childBackorders}
		creatorSummary={data.creatorSummary}
		shippingOptions={data.shippingOptions}
		{canManageShipping}
		readOnly={isOrderReadOnly}
		{fieldErrors}
		formError={formError && formError !== displayedMaropostError ? formError : null}
		cancelHref="/admin/orders"
		historyCount={historyEntryCount ?? data.orderHistory.length + data.orderEmails.length}
		onOpenHistory={() => (historyDrawerOpen = true)}
		{footerPrimaryAction}
		{footerSecondaryActions}
		onUnresolvedRequestedCountChange={(count) => (liveUnresolvedRequestedCount = count)}
		onDirtyChange={(dirty) => (formDirty = dirty)}
	/>
</div>

<SendQuoteDrawer
	bind:open={sendQuoteDrawerOpen}
	bind:sending={sendQuoteSending}
	previewData={data.quotePreviewData}
	sendLogs={data.quoteSendLogs}
	onSent={handleQuoteSent}
/>

{#if convertQuoteToNewModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close change to new order confirmation"
			onclick={() => {
				if (!convertingQuoteToNew) convertQuoteToNewModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="convert-quote-to-new-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="convert-quote-to-new-title" class="text-lg font-semibold text-slate-900">
				Change {displayOrderNumber} to New Order?
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				This will update Maropost order{' '}
				<span class="font-mono font-semibold text-slate-900">{data.maropostOrderId}</span> from{' '}
				<span class="font-semibold text-cyan-700">{data.status}</span> to{' '}
				<span class="font-semibold text-indigo-700">New</span> in both Maropost and this app. Save
				any unsaved form edits before continuing.
			</p>

			{#if convertQuoteToNewError}
				<div class="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700" role="alert">
					{convertQuoteToNewError}
				</div>
			{/if}

			<form
				method="POST"
				action="?/convertQuoteToNew"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					convertingQuoteToNew = true;
					convertQuoteToNewError = null;
					return async ({ result, update }) => {
						convertingQuoteToNew = false;
						if (result.type === 'success') {
							convertQuoteToNewModalOpen = false;
							await update();
							const converted =
								result.data &&
								typeof result.data === 'object' &&
								'quoteConvertedToNew' in result.data &&
								result.data.quoteConvertedToNew &&
								typeof result.data.quoteConvertedToNew === 'object'
									? (result.data.quoteConvertedToNew as {
											maropostOrderId?: string;
											alreadyNewInMaropost?: boolean;
											warnings?: string[];
										})
									: null;
							const mpId = converted?.maropostOrderId ?? data.maropostOrderId ?? displayOrderNumber;
							const warnings = converted?.warnings ?? [];
							if (warnings.length > 0) {
								toast.warning('Order changed to New with warnings', {
									message: `Maropost order ${mpId} is now New. ${warnings.join('; ')}`
								});
							} else {
								toast.success('Order changed to New', {
									message: converted?.alreadyNewInMaropost
										? `Maropost order ${mpId} was already New; local status updated to New.`
										: `Maropost order ${mpId} status updated from Quote to New.`
								});
							}
							return;
						}
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to change order status to New.';
							convertQuoteToNewError = errMsg;
							toast.error('Failed to change status to New', { message: errMsg });
						} else if (result.type === 'error') {
							const errMsg = 'An unexpected error occurred while changing order status to New.';
							convertQuoteToNewError = errMsg;
							toast.error('Failed to change status to New', { message: errMsg });
						}
						await update({ reset: false });
					};
				}}
			>
				<button
					type="button"
					disabled={convertingQuoteToNew}
					onclick={() => (convertQuoteToNewModalOpen = false)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={convertingQuoteToNew}
					class="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-60"
				>
					{#if convertingQuoteToNew}
						<svg class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
							<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
							<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
						</svg>
						<span>Changing to New...</span>
					{:else}
						<span>Confirm Change to New</span>
					{/if}
				</button>
			</form>
		</div>
	</div>
{/if}

{#if reviewModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close start review confirmation"
			onclick={dismissReviewModal}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="start-review-order-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="start-review-order-title" class="text-lg font-semibold text-slate-900">
				Start Reviewing {displayOrderNumber}?
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Clicking <span class="font-semibold text-slate-900">Start Reviewing</span> will change the
				order status from <span class="font-semibold text-amber-800">For Review</span> to{' '}
				<span class="font-semibold text-sky-700">Under Review</span> and lock editing for all
				sales users while you review it.
			</p>

			<form
				method="POST"
				action="?/startReview"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					startingReview = true;
					return async ({ result, update }) => {
						startingReview = false;
						if (result.type === 'success') {
							reviewModalOpen = false;
							await update();
							toast.success('Review started', {
								message: `${displayOrderNumber} is now Under Review.`
							});
							return;
						}
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to start reviewing this order.';
							toast.error('Unable to start review', { message: errMsg });
						} else if (result.type === 'error') {
							toast.error('Unable to start review', {
								message: 'An unexpected error occurred while starting review.'
							});
						}
						await update();
					};
				}}
			>
				<button
					type="button"
					disabled={startingReview}
					onclick={dismissReviewModal}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Not Now
				</button>
				<button
					type="submit"
					disabled={startingReview}
					class="min-h-10 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
				>
					{startingReview ? 'Starting Review...' : 'Start Reviewing'}
				</button>
			</form>
		</div>
	</div>
{/if}

{#if deleteModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close delete confirmation"
			onclick={() => {
				if (!deleting) deleteModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="edit-delete-order-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="edit-delete-order-title" class="text-lg font-semibold text-slate-900">
				Delete {data.orderType}
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Are you sure you want to delete{' '}
				<span class="font-semibold text-slate-900">{displayOrderNumber}</span>?
				This will permanently remove the order and all associated line items.
			</p>

			<form
				method="POST"
				action="?/delete"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					deleting = true;
					return async ({ result, update }) => {
						deleting = false;
						deleteModalOpen = false;
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to delete this order.';
							toast.error('Unable to delete order', { message: errMsg });
						} else if (result.type === 'error') {
							toast.error('Unable to delete order', {
								message: 'An unexpected error occurred while deleting the order.'
							});
						}
						await update();
					};
				}}
			>
				<button
					type="button"
					disabled={deleting}
					onclick={() => (deleteModalOpen = false)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={deleting}
					class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
				>
					{deleting ? 'Deleting...' : `Delete ${data.orderType}`}
				</button>
			</form>
		</div>
	</div>
{/if}

{#if maropostModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close Create Order in Maropost modal"
			onclick={closeMaropostModal}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="maropost-order-modal-title"
			class="relative z-10 max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<div class="flex items-start justify-between gap-3">
				<div>
					<h2 id="maropost-order-modal-title" class="text-lg font-semibold text-slate-900">
						Create Order in Maropost — {displayOrderNumber}
					</h2>
					<p class="mt-0.5 text-xs text-slate-500">
						Checks live Maropost stock so only in-stock quantities are pushed to Maropost, while backordered quantities stay tracked locally.
					</p>
				</div>
				<button
					type="button"
					disabled={maropostSubmitting}
					onclick={closeMaropostModal}
					aria-label="Close"
					class="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
				>
					&times;
				</button>
			</div>

			{#if maropostPreviewLoading}
				<div class="flex items-center justify-center gap-2.5 py-10 text-sm text-slate-600">
					<svg class="h-5 w-5 animate-spin text-green-700" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
					</svg>
					<span>Checking live Maropost stock...</span>
				</div>
			{:else if maropostPreviewError && !effectiveMaropostPreview}
				<div class="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
					{maropostPreviewError}
				</div>
				<div class="mt-5 flex justify-end gap-2">
					<button
						type="button"
						onclick={closeMaropostModal}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
					>
						Close
					</button>
					<button
						type="button"
						onclick={() => void openMaropostModal()}
						class="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
					>
						Retry Stock Check
					</button>
				</div>
			{:else if effectiveMaropostPreview}
				<div class="mt-4 space-y-4">
					{#if maropostPreviewError}
						<div class="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700" role="alert">
							{maropostPreviewError}
						</div>
					{/if}

					{#if !effectiveMaropostPreview.billingEmail && !effectiveMaropostPreview.hasZeroInStock}
						<div class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
							A billing email address is required on the order before creating it in Maropost.
						</div>
					{/if}

					{#if shortageAllocations.length > 0}
						<div class="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
							<p class="text-xs font-semibold text-amber-950">
								Maropost Stock Shortages Detected
							</p>
							<p class="mt-0.5 text-[11px] text-amber-800">
								Tick <strong>Backorder</strong> to split out-of-stock qty locally, or untick if Maropost stock is inaccurate and stock is actually available.
							</p>
							<div class="mt-2.5 space-y-1.5">
								{#each shortageAllocations as alloc (alloc.line.id)}
									{@const checked = !modalIgnoreBackorderIds.includes(alloc.line.id)}
									<label class="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-amber-200/80 bg-white px-3 py-2 text-xs select-none hover:bg-amber-50/40">
										<div class="min-w-0">
											<span class="font-mono font-semibold text-slate-900">{alloc.line.sku}</span>
											<span class="mx-1.5 text-slate-300">|</span>
											<span class="text-slate-600">
												Ordered {alloc.orderedQty}, Maropost Avail {alloc.availableQty ?? 0}
											</span>
										</div>
										<span class="inline-flex shrink-0 items-center gap-1.5 font-semibold {checked ? 'text-amber-800' : 'text-slate-500'}">
											<input
												type="checkbox"
												{checked}
												onchange={(e) =>
													toggleModalBackorder(alloc.line.id, e.currentTarget.checked)}
												class="h-4 w-4 rounded border-amber-400 accent-amber-600"
											/>
											<span>Backorder</span>
										</span>
									</label>
								{/each}
							</div>
						</div>
					{/if}

					{#if effectiveMaropostPreview.hasZeroInStock}
						<div class="rounded-lg border border-orange-200 bg-orange-50 p-3.5 text-sm text-orange-900">
							None of the items on this order currently have available stock in Maropost. Moving it to{' '}
							<strong>Backorder</strong> will hold it locally until stock arrives.
						</div>
					{:else if effectiveMaropostPreview.mode === 'partial' && !holdWholeOrderAsBackorder}
						<div class="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
							Partial stock detected: in-stock items ({effectiveMaropostPreview.totalFulfillQty} units) will be
							sent to Maropost with shipping, and out-of-stock items ({effectiveMaropostPreview.totalBackorderQty}{' '}
							units) will move to a linked local <strong>Backorder</strong> ($0.00 shipping).
						</div>
					{/if}

					{#if !effectiveMaropostPreview.hasZeroInStock && !holdWholeOrderAsBackorder}
						<div class="overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/30">
							<div class="flex items-center justify-between border-b border-emerald-200 bg-emerald-50/80 px-4 py-2">
								<span class="text-xs font-semibold text-emerald-900">
									Sending to Maropost Now ({effectiveMaropostPreview.totalFulfillQty} units)
								</span>
								<span class="text-xs font-semibold tabular-nums text-emerald-900">
									Total: {formatCurrency(effectiveMaropostPreview.fulfillGrandTotal, 2)} (incl. {formatCurrency(effectiveMaropostPreview.fulfillShippingCost, 2)} shipping)
								</span>
							</div>
							<table class="min-w-full divide-y divide-emerald-100 text-left text-xs">
								<thead class="bg-white/60 text-[11px] font-semibold text-slate-500">
									<tr>
										<th class="px-3 py-2">SKU / Product</th>
										<th class="px-3 py-2 text-right">Avail</th>
										<th class="px-3 py-2 text-right">Send Qty</th>
										<th class="px-3 py-2 text-right">Line Total</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-emerald-100 bg-white">
									{#each effectiveMaropostPreview.allocations.filter((a) => a.fulfillLine !== null) as alloc (alloc.line.id)}
										<tr>
											<td class="px-3 py-2">
												<div class="font-mono font-semibold text-slate-900">{alloc.line.sku}</div>
												<div class="text-slate-600">{alloc.line.name}</div>
											</td>
											<td class="px-3 py-2 text-right tabular-nums text-slate-500">
												{alloc.isVirtual ? 'Virtual' : alloc.availableQty ?? 0}
											</td>
											<td class="px-3 py-2 text-right font-semibold tabular-nums text-emerald-800">
												{alloc.fulfillQty}
											</td>
											<td class="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
												{formatCurrency(alloc.fulfillLine?.line_total ?? 0, 2)}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}

					{#if effectiveMaropostPreview.totalBackorderQty > 0 || holdWholeOrderAsBackorder}
						<div class="overflow-hidden rounded-xl border border-orange-200 bg-orange-50/30">
							<div class="flex items-center justify-between border-b border-orange-200 bg-orange-50/90 px-4 py-2">
								<span class="text-xs font-semibold text-orange-900">
									Holding Locally as Backorder ({holdWholeOrderAsBackorder
										? effectiveMaropostPreview.totalOrderedQty
										: effectiveMaropostPreview.totalBackorderQty} units)
								</span>
								<span class="text-xs font-medium text-orange-800">
									Shipping: $0.00
								</span>
							</div>
							<table class="min-w-full divide-y divide-orange-100 text-left text-xs">
								<thead class="bg-white/60 text-[11px] font-semibold text-slate-500">
									<tr>
										<th class="px-3 py-2">SKU / Product</th>
										<th class="px-3 py-2 text-right">Avail</th>
										<th class="px-3 py-2 text-right">Backorder Qty</th>
										<th class="px-3 py-2 text-right">Line Total</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-orange-100 bg-white">
									{#each effectiveMaropostPreview.allocations.filter((a) => holdWholeOrderAsBackorder || a.backorderLine !== null) as alloc (alloc.line.id)}
										<tr>
											<td class="px-3 py-2">
												<div class="font-mono font-semibold text-slate-900">{alloc.line.sku}</div>
												<div class="text-slate-600">{alloc.line.name}</div>
											</td>
											<td class="px-3 py-2 text-right tabular-nums text-slate-500">
												{alloc.isVirtual ? 'Virtual' : alloc.availableQty ?? 0}
											</td>
											<td class="px-3 py-2 text-right font-semibold tabular-nums text-orange-800">
												{holdWholeOrderAsBackorder ? alloc.orderedQty : alloc.backorderQty}
											</td>
											<td class="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
												{formatCurrency(
													holdWholeOrderAsBackorder
														? alloc.line.line_total
														: alloc.backorderLine?.line_total ?? 0,
													2
												)}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}

					{#if effectiveMaropostPreview.mode === 'partial'}
						<label class="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-700 select-none hover:bg-slate-100">
							<input
								type="checkbox"
								bind:checked={holdWholeOrderAsBackorder}
								class="h-4 w-4 rounded border-slate-300 text-orange-600 accent-orange-600"
							/>
							<span>Hold entire order as Backorder instead (wait until all items are in stock)</span>
						</label>
					{/if}
				</div>

				<div class="mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-4">
					<button
						type="button"
						disabled={maropostSubmitting}
						onclick={closeMaropostModal}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
					>
						Cancel
					</button>
					<button
						type="button"
						disabled={maropostSubmitting ||
							(!effectiveMaropostPreview.hasZeroInStock &&
								!holdWholeOrderAsBackorder &&
								!effectiveMaropostPreview.billingEmail)}
						onclick={() => void handleConfirmMaropostOrder()}
						class="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60 {effectiveMaropostPreview.hasZeroInStock ||
						holdWholeOrderAsBackorder
							? 'bg-orange-600 hover:bg-orange-700'
							: 'bg-green-700 hover:bg-green-800'}"
					>
						{#if maropostSubmitting}
							<svg class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
								<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
								<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
							</svg>
							<span>Processing...</span>
						{:else if effectiveMaropostPreview.hasZeroInStock || holdWholeOrderAsBackorder}
							<span>Move Order to Backorder</span>
						{:else if effectiveMaropostPreview.mode === 'partial'}
							<span>Split &amp; Create Order in Maropost</span>
						{:else}
							<span>Create Order in Maropost</span>
						{/if}
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

{#if markApprovedModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close mark quote approved modal"
			onclick={() => {
				if (!markingApproved) markApprovedModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="mark-approved-order-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="mark-approved-order-title" class="text-lg font-semibold text-slate-900">
				Mark {displayOrderNumber} as Quote Approved?
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Use this when the customer has approved the quote offline (e.g. by phone or email reply).
				Any open customer approval links will be superseded. Save any unsaved form edits first.
			</p>

			{#if markApprovedError}
				<div class="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700" role="alert">
					{markApprovedError}
				</div>
			{/if}

			<form
				method="POST"
				action="?/markQuoteApproved"
				class="mt-4 space-y-3"
				use:enhance={() => {
					markingApproved = true;
					markApprovedError = null;
					return async ({ result, update }) => {
						markingApproved = false;
						if (result.type === 'success') {
							markApprovedModalOpen = false;
							await update();
							toast.success('Quote marked as Quote Approved', {
								message: `${displayOrderNumber} is ready to create in Maropost.`
							});
							return;
						}
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to mark quote as approved.';
							markApprovedError = errMsg;
							toast.error('Unable to mark Quote Approved', { message: errMsg });
						} else if (result.type === 'error') {
							const errMsg = 'An unexpected error occurred while marking the quote approved.';
							markApprovedError = errMsg;
							toast.error('Unable to mark Quote Approved', { message: errMsg });
						}
						await update({ reset: false });
					};
				}}
			>
				<div>
					<label for="mark-approved-po" class="block text-xs font-medium text-slate-700">
						Purchase Order # <span class="font-normal text-slate-400">(optional)</span>
					</label>
					<input
						id="mark-approved-po"
						name="purchase_order_number"
						type="text"
						maxlength="100"
						bind:value={markApprovedPoNumber}
						placeholder="e.g. PO-12345"
						class="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/15 focus:outline-none"
					/>
				</div>

				<div>
					<label for="mark-approved-note" class="block text-xs font-medium text-slate-700">
						Approval Note <span class="font-normal text-slate-400">(optional)</span>
					</label>
					<textarea
						id="mark-approved-note"
						name="approval_note"
						rows="3"
						maxlength="1000"
						bind:value={markApprovedNote}
						placeholder="e.g. Confirmed via phone call with customer"
						class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/15 focus:outline-none"
					></textarea>
				</div>

				<div class="flex items-center justify-end gap-2 pt-2">
					<button
						type="button"
						disabled={markingApproved}
						onclick={() => (markApprovedModalOpen = false)}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={markingApproved}
						class="min-h-10 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
					>
						{markingApproved ? 'Saving...' : 'Confirm Quote Approved'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

{#if submitForReviewModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close submit for review confirmation"
			onclick={() => {
				if (!submittingForReview) submitForReviewModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="submit-for-review-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="submit-for-review-title" class="text-lg font-semibold text-slate-900">
				Submit {displayOrderNumber} for Review?
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				This will change the status from <span class="font-semibold text-slate-900">{data.status}</span> to{' '}
				<span class="font-semibold text-amber-800">For Review</span>, notify the review team by email, and
				supersede any open customer quote links. Save any unsaved form edits first.
			</p>

			{#if submitForReviewError}
				<div class="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700" role="alert">
					{submitForReviewError}
				</div>
			{/if}

			<form
				method="POST"
				action="?/submitForReview"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					submittingForReview = true;
					submitForReviewError = null;
					return async ({ result, update }) => {
						submittingForReview = false;
						if (result.type === 'success') {
							submitForReviewModalOpen = false;
							await update();
							toast.success('Submitted for review', {
								message: `${displayOrderNumber} is now For Review.`
							});
							return;
						}
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to submit order for review.';
							submitForReviewError = errMsg;
							toast.error('Unable to submit for review', { message: errMsg });
						} else if (result.type === 'error') {
							const errMsg = 'An unexpected error occurred while submitting for review.';
							submitForReviewError = errMsg;
							toast.error('Unable to submit for review', { message: errMsg });
						}
						await update({ reset: false });
					};
				}}
			>
				<button
					type="button"
					disabled={submittingForReview}
					onclick={() => (submitForReviewModalOpen = false)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={submittingForReview}
					class="min-h-10 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
				>
					{submittingForReview ? 'Submitting...' : 'Confirm Submit for Review'}
				</button>
			</form>
		</div>
	</div>
{/if}

{#if cancelOrderModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close cancel order modal"
			onclick={() => {
				if (!cancellingOrder) cancelOrderModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="cancel-order-modal-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="cancel-order-modal-title" class="text-lg font-semibold text-slate-900">
				Cancel {displayOrderNumber}?
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				This will set the status from <span class="font-semibold text-slate-900">{data.status}</span> to{' '}
				<span class="font-semibold text-red-700">Cancelled</span>, lock editing, and revoke any open quote links.
				You can reopen it later if needed.
			</p>

			{#if cancelOrderError}
				<div class="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700" role="alert">
					{cancelOrderError}
				</div>
			{/if}

			<form
				method="POST"
				action="?/cancelOrder"
				class="mt-4 space-y-3"
				use:enhance={() => {
					cancellingOrder = true;
					cancelOrderError = null;
					return async ({ result, update }) => {
						cancellingOrder = false;
						if (result.type === 'success') {
							cancelOrderModalOpen = false;
							await update();
							toast.success('Order cancelled', {
								message: `${displayOrderNumber} is now Cancelled.`
							});
							return;
						}
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to cancel order.';
							cancelOrderError = errMsg;
							toast.error('Unable to cancel order', { message: errMsg });
						} else if (result.type === 'error') {
							const errMsg = 'An unexpected error occurred while cancelling the order.';
							cancelOrderError = errMsg;
							toast.error('Unable to cancel order', { message: errMsg });
						}
						await update({ reset: false });
					};
				}}
			>
				<div>
					<label for="cancel-order-reason" class="block text-xs font-medium text-slate-700">
						Cancellation Reason <span class="font-normal text-slate-400">(optional)</span>
					</label>
					<textarea
						id="cancel-order-reason"
						name="cancellation_reason"
						rows="3"
						maxlength="1000"
						bind:value={cancelOrderReason}
						placeholder="e.g. Customer no longer requires items"
						class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
					></textarea>
				</div>

				<div class="flex items-center justify-end gap-2 pt-2">
					<button
						type="button"
						disabled={cancellingOrder}
						onclick={() => (cancelOrderModalOpen = false)}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
					>
						Keep Order
					</button>
					<button
						type="submit"
						disabled={cancellingOrder}
						class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
					>
						{cancellingOrder ? 'Cancelling...' : 'Confirm Cancel Order'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

{#if reopenOrderModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close reopen order confirmation"
			onclick={() => {
				if (!reopeningOrder) reopenOrderModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="reopen-order-modal-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="reopen-order-modal-title" class="text-lg font-semibold text-slate-900">
				Reopen {displayOrderNumber} for Review?
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				This will unlock the order, move its status from{' '}
				<span class="font-semibold text-red-700">Cancelled</span> to{' '}
				<span class="font-semibold text-amber-800">For Review</span>, and notify the review team.
			</p>

			{#if reopenOrderError}
				<div class="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700" role="alert">
					{reopenOrderError}
				</div>
			{/if}

			<form
				method="POST"
				action="?/reopenOrder"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					reopeningOrder = true;
					reopenOrderError = null;
					return async ({ result, update }) => {
						reopeningOrder = false;
						if (result.type === 'success') {
							reopenOrderModalOpen = false;
							await update();
							toast.success('Order reopened', {
								message: `${displayOrderNumber} is now For Review.`
							});
							return;
						}
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to reopen order.';
							reopenOrderError = errMsg;
							toast.error('Unable to reopen order', { message: errMsg });
						} else if (result.type === 'error') {
							const errMsg = 'An unexpected error occurred while reopening the order.';
							reopenOrderError = errMsg;
							toast.error('Unable to reopen order', { message: errMsg });
						}
						await update({ reset: false });
					};
				}}
			>
				<button
					type="button"
					disabled={reopeningOrder}
					onclick={() => (reopenOrderModalOpen = false)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={reopeningOrder}
					class="min-h-10 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
				>
					{reopeningOrder ? 'Reopening...' : 'Confirm Reopen'}
				</button>
			</form>
		</div>
	</div>
{/if}

{#if overrideStatusModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close superadmin status override modal"
			onclick={() => {
				if (!overridingStatus) overrideStatusModalOpen = false;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="override-status-modal-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="override-status-modal-title" class="text-lg font-semibold text-slate-900">
				Superadmin Status Override
			</h2>
			<div class="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
				Manual overrides bypass normal workflow checks (current status: <strong>{data.status}</strong>).
				Only local workflow statuses are allowed; Maropost fulfillment statuses cannot be set manually.
				This action and your reason are recorded in Order History.
			</div>

			{#if overrideStatusError}
				<div class="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700" role="alert">
					{overrideStatusError}
				</div>
			{/if}

			<form
				method="POST"
				action="?/overrideStatus"
				class="mt-4 space-y-3"
				use:enhance={() => {
					overridingStatus = true;
					overrideStatusError = null;
					return async ({ result, update }) => {
						overridingStatus = false;
						if (result.type === 'success') {
							overrideStatusModalOpen = false;
							await update();
							toast.success('Status overridden', {
								message: `${displayOrderNumber} status updated to ${overrideTargetStatus || data.status}.`
							});
							return;
						}
						if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Unable to override status.';
							overrideStatusError = errMsg;
							toast.error('Status override failed', { message: errMsg });
						} else if (result.type === 'error') {
							const errMsg = 'An unexpected error occurred while overriding status.';
							overrideStatusError = errMsg;
							toast.error('Status override failed', { message: errMsg });
						}
						await update({ reset: false });
					};
				}}
			>
				<div>
					<label for="override-target-status" class="block text-xs font-medium text-slate-700">
						Target Local Status
					</label>
					<select
						id="override-target-status"
						name="target_status"
						required
						bind:value={overrideTargetStatus}
						class="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-amber-700 focus:ring-2 focus:ring-amber-600/15 focus:outline-none"
					>
						{#each availableOverrideStatuses as statusOption (statusOption)}
							<option value={statusOption}>{statusOption}</option>
						{/each}
					</select>
				</div>

				<div>
					<label for="override-reason" class="block text-xs font-medium text-slate-700">
						Reason for Override <span class="text-red-600">*</span>
					</label>
					<textarea
						id="override-reason"
						name="reason"
						rows="3"
						required
						minlength="3"
						maxlength="1000"
						bind:value={overrideReason}
						placeholder="Explain why this status override is needed (min 3 characters)..."
						class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-amber-700 focus:ring-2 focus:ring-amber-600/15 focus:outline-none"
					></textarea>
				</div>

				<div class="flex items-center justify-end gap-2 pt-2">
					<button
						type="button"
						disabled={overridingStatus}
						onclick={() => (overrideStatusModalOpen = false)}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={overridingStatus || !overrideTargetStatus || overrideReason.trim().length < 3}
						class="min-h-10 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
					>
						{overridingStatus ? 'Applying Override...' : 'Apply Status Override'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
