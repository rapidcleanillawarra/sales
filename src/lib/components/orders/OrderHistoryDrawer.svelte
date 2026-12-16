<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import { formatCurrency } from '#lib/orders/constants.ts';
	import { splitQuotedEmailBody, type OrderEmailMessage } from '#lib/orders/order-emails.ts';
	import { formatAttachmentFileSize } from '#lib/orders/quote-attachments.ts';
	import {
		ORDER_HISTORY_CATEGORY_LABELS,
		countOrderHistoryByCategory,
		deriveOrderMilestones,
		filterOrderHistoryEntries,
		formatHistorySydneyDateTime,
		formatRelativeHistoryTime,
		mergeOrderHistoryWithEmails,
		type OrderHistoryCategory,
		type OrderHistoryEntry,
		type OrderHistoryFilter,
		type OrderMilestoneState
	} from '#lib/orders/order-history.ts';
	import {
		evaluateQuoteApprovalState,
		type OrderQuoteApprovalSummary
	} from '#lib/orders/quote-approval.ts';
	import { toast } from '#lib/toast.svelte.ts';

	interface Props {
		orderId: number;
		orderDisplayNumber: string;
		orderStatus: string;
		createdAt: string;
		creatorName?: string | null;
		maropostOrderId?: string | null;
		maropostSyncedAt?: string | null;
		maropostSyncError?: string | null;
		initialEntries: OrderHistoryEntry[];
		orderEmails?: OrderEmailMessage[];
		initialEmailsLastSyncedAt?: string | null;
		emailRefreshNonce?: number;
		currentUserEmail?: string | null;
		tenantDomains?: string[];
		quoteApprovals: OrderQuoteApprovalSummary[];
		quoteSnapshotHashes: {
			withoutBackorders: string;
			withBackorders: string;
		};
		initialFilter?: OrderHistoryFilter;
		initialFilterNonce?: number;
		open?: boolean;
		entryCount?: number | null;
	}

	let {
		orderId,
		orderDisplayNumber,
		orderStatus,
		createdAt,
		creatorName = null,
		maropostOrderId = null,
		maropostSyncedAt = null,
		maropostSyncError = null,
		initialEntries,
		orderEmails = [],
		initialEmailsLastSyncedAt = null,
		emailRefreshNonce = 0,
		currentUserEmail = null,
		tenantDomains = [],
		quoteApprovals,
		quoteSnapshotHashes,
		initialFilter = 'all',
		initialFilterNonce = 0,
		open = $bindable(false),
		entryCount = $bindable<number | null>(null)
	}: Props = $props();

	let entries = $state<OrderHistoryEntry[]>([]);
	let localEmails = $state<OrderEmailMessage[]>([]);
	let emailsLastSyncedAt = $state<string | null>(null);
	let emailSyncing = $state(false);
	let emailSyncError = $state<string | null>(null);
	let emailSyncWarnings = $state<string[]>([]);
	let activeFilter = $state<OrderHistoryFilter>('all');
	let expandedEntryIds = $state<number[]>([]);
	let expandedQuotedEntryIds = $state<number[]>([]);
	let refreshing = $state(false);
	let refreshError = $state<string | null>(null);
	let noteInput = $state('');
	let noteSubmitting = $state(false);
	let noteError = $state<string | null>(null);

	let hydratedOrderId: number | null = null;
	let autoSyncedOrderId: number | null = null;
	let lastEmailRefreshNonce = 0;
	let lastInitialFilterNonce = 0;

	$effect(() => {
		if (initialFilterNonce > lastInitialFilterNonce) {
			lastInitialFilterNonce = initialFilterNonce;
			activeFilter = initialFilter;
		}
	});

	$effect(() => {
		entries = initialEntries;
	});

	$effect(() => {
		localEmails = orderEmails;
	});

	$effect(() => {
		if (hydratedOrderId !== orderId) {
			hydratedOrderId = orderId;
			emailsLastSyncedAt = initialEmailsLastSyncedAt;
			emailSyncError = null;
			emailSyncWarnings = [];
			expandedQuotedEntryIds = [];
		}
	});

	$effect(() => {
		if (autoSyncedOrderId === orderId) return;
		autoSyncedOrderId = orderId;

		const lastMs = initialEmailsLastSyncedAt ? Date.parse(initialEmailsLastSyncedAt) : NaN;
		const isStale = !Number.isFinite(lastMs) || Date.now() - lastMs >= 60_000;
		if (isStale) {
			void syncOrderEmails(false);
		}
	});

	$effect(() => {
		if (emailRefreshNonce > lastEmailRefreshNonce) {
			lastEmailRefreshNonce = emailRefreshNonce;
			void syncOrderEmails(true);
		}
	});

	const mergedEntries = $derived(
		mergeOrderHistoryWithEmails(entries, localEmails, currentUserEmail, tenantDomains)
	);

	$effect(() => {
		entryCount = mergedEntries.length;
	});

	$effect(() => {
		if (!open) return;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			document.body.style.overflow = previousOverflow;
		};
	});

	const filterOptions: OrderHistoryFilter[] = [
		'all',
		'status',
		'email',
		'quote',
		'maropost',
		'edit',
		'note'
	];

	const categoryCounts = $derived(countOrderHistoryByCategory(mergedEntries));
	const filteredEntries = $derived(filterOrderHistoryEntries(mergedEntries, activeFilter));
	const milestones = $derived(
		deriveOrderMilestones({
			status: orderStatus,
			createdAt,
			creatorName,
			maropostOrderId,
			maropostSyncedAt,
			maropostSyncError,
			history: mergedEntries,
			quoteApprovals
		})
	);

	const quoteApprovalByLogId = $derived(
		new Map(
			quoteApprovals
				.filter(
					(entry): entry is OrderQuoteApprovalSummary & { quoteLogId: number } =>
						entry.quoteLogId !== null
				)
				.map((entry) => [entry.quoteLogId, entry])
		)
	);

	function resolveLogApprovalBadge(
		quoteLogId: number | null | undefined
	): { label: string; badgeClass: string } | null {
		if (!quoteLogId) return null;
		const approval = quoteApprovalByLogId.get(quoteLogId);
		if (!approval) return null;

		const snapshotHash = approval.includedBackorders
			? quoteSnapshotHashes.withBackorders
			: quoteSnapshotHashes.withoutBackorders;
		const state = evaluateQuoteApprovalState({
			approval: {
				approvedAt: approval.approvedAt,
				responseAction: approval.responseAction,
				respondedAt: approval.respondedAt,
				revokedAt: approval.revokedAt,
				expiresAt: approval.expiresAt,
				quoteSnapshotHash: approval.quoteSnapshotHash
			},
			currentOrderStatus: orderStatus,
			currentSnapshotHash: snapshotHash
		});

		switch (state) {
			case 'already_approved':
				return {
					label: 'Approved',
					badgeClass: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20'
				};
			case 'adjustment_requested':
				return {
					label: 'Adjustment Requested',
					badgeClass: 'bg-amber-50 text-amber-800 ring-amber-600/20'
				};
			case 'cancellation_requested':
				return {
					label: 'Cancellation Requested',
					badgeClass: 'bg-red-50 text-red-800 ring-red-600/20'
				};
			case 'valid':
				return {
					label: `Active · expires ${formatHistorySydneyDateTime(approval.expiresAt)}`,
					badgeClass: 'bg-sky-50 text-sky-800 ring-sky-600/20'
				};
			case 'expired':
				return {
					label: 'Expired',
					badgeClass: 'bg-amber-50 text-amber-800 ring-amber-600/20'
				};
			case 'stale':
				return {
					label: 'Outdated',
					badgeClass: 'bg-amber-50 text-amber-800 ring-amber-600/20'
				};
			case 'revoked':
				return {
					label: 'Superseded',
					badgeClass: 'bg-slate-100 text-slate-600 ring-slate-300/80'
				};
		}
	}

	async function syncOrderEmails(force: boolean): Promise<OrderEmailMessage[] | null> {
		if (emailSyncing) return null;
		emailSyncing = true;
		emailSyncError = null;

		try {
			const res = await fetch('/admin/orders/api/emails', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ orderId, force })
			});

			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				messages?: OrderEmailMessage[];
				warnings?: string[];
				lastSyncedAt?: string | null;
				error?: string;
			};

			if (!res.ok) {
				emailSyncError = payload.error || `Failed to sync emails (HTTP ${res.status}).`;
				return null;
			}

			if (payload.lastSyncedAt !== undefined) {
				emailsLastSyncedAt = payload.lastSyncedAt;
			}
			emailSyncWarnings = Array.isArray(payload.warnings) ? payload.warnings : [];

			if (Array.isArray(payload.messages)) {
				localEmails = payload.messages;
				return payload.messages;
			}
			return null;
		} catch (err) {
			emailSyncError =
				err instanceof Error ? err.message : 'Network error while syncing email conversations.';
			return null;
		} finally {
			emailSyncing = false;
		}
	}

	async function refreshHistory() {
		if (refreshing) return;
		refreshing = true;
		refreshError = null;

		try {
			const syncedMessages = await syncOrderEmails(true);
			const res = await fetch(`/admin/orders/api/history?orderId=${orderId}`);
			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				entries?: OrderHistoryEntry[];
				orderEmails?: OrderEmailMessage[];
				error?: string;
			};

			if (!res.ok || !payload.ok || !Array.isArray(payload.entries)) {
				refreshError = payload.error || `Unable to refresh history (HTTP ${res.status}).`;
				return;
			}

			entries = payload.entries;
			if (syncedMessages) {
				localEmails = syncedMessages;
			} else if (Array.isArray(payload.orderEmails)) {
				localEmails = payload.orderEmails;
			}
		} catch (err) {
			refreshError =
				err instanceof Error ? err.message : 'Network error while refreshing order history.';
		} finally {
			refreshing = false;
		}
	}

	async function handleAddNote(event: SubmitEvent) {
		event.preventDefault();
		if (noteSubmitting) return;

		const trimmed = noteInput.trim();
		if (!trimmed) {
			noteError = 'Please enter a note before submitting.';
			return;
		}

		noteSubmitting = true;
		noteError = null;

		try {
			const res = await fetch('/admin/orders/api/history', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ orderId, note: trimmed })
			});
			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				entry?: OrderHistoryEntry;
				error?: string;
			};

			if (!res.ok || !payload.ok || !payload.entry) {
				noteError = payload.error || `Unable to save note (HTTP ${res.status}).`;
				return;
			}

			entries = [payload.entry, ...entries];
			noteInput = '';
			if (activeFilter !== 'all' && activeFilter !== 'note') {
				activeFilter = 'all';
			}
			toast.success('Note added to order history');
		} catch (err) {
			noteError = err instanceof Error ? err.message : 'Network error while saving note.';
		} finally {
			noteSubmitting = false;
		}
	}

	function toggleEntryDetails(id: number) {
		if (expandedEntryIds.includes(id)) {
			expandedEntryIds = expandedEntryIds.filter((item) => item !== id);
		} else {
			expandedEntryIds = [...expandedEntryIds, id];
		}
	}

	function toggleQuotedEmail(entryId: number) {
		if (expandedQuotedEntryIds.includes(entryId)) {
			expandedQuotedEntryIds = expandedQuotedEntryIds.filter((item) => item !== entryId);
		} else {
			expandedQuotedEntryIds = [...expandedQuotedEntryIds, entryId];
		}
	}

	function hasExpandableDetails(entry: OrderHistoryEntry): boolean {
		const m = entry.metadata;
		return Boolean(
			(m.fieldChanges && m.fieldChanges.length > 0) ||
				(m.lineChanges && m.lineChanges.length > 0) ||
				m.fromEmail ||
				(m.toRecipients && m.toRecipients.length > 0) ||
				(m.ccRecipients && m.ccRecipients.length > 0) ||
				(m.recipients && m.recipients.length > 0) ||
				m.recipientEmail ||
				m.subject ||
				m.includedBackorders ||
				m.expiresAt ||
				m.maropostOrderId ||
				m.previousMaropostOrderId ||
				m.maropostInventoryId ||
				m.childBackorder ||
				(m.parentOrderId && m.parentOrderNumber) ||
				m.purchaseOrderNumber ||
				(m.previousStatus && m.nextStatus) ||
				(m.warnings && m.warnings.length > 0) ||
				m.warning ||
				m.error ||
				m.emailBodyText ||
				(m.attachments && m.attachments.length > 0) ||
				(m.brochureLinks && m.brochureLinks.length > 0) ||
				m.outlookWebLink ||
				m.sourceMailbox
		);
	}

	function formatActorDisplay(entry: OrderHistoryEntry): string {
		if (entry.actorName?.trim()) return entry.actorName.trim();
		if (entry.actorEmail?.trim()) return entry.actorEmail.trim();
		if (entry.actorType === 'customer') return 'Customer';
		if (entry.actorType === 'system') return 'System';
		return 'Staff';
	}

	function formatActorRoleLabel(entry: OrderHistoryEntry): string | null {
		if (entry.actorType === 'customer') return 'Customer';
		if (entry.actorType === 'system' || entry.actorRole === 'system') return 'System';
		if (entry.actorRole === 'superadmin') return 'Superadmin';
		if (entry.actorRole === 'sales') return 'Sales';
		return null;
	}

	function categoryBadgeClass(category: OrderHistoryCategory): string {
		switch (category) {
			case 'status':
				return 'bg-sky-50 text-sky-700 ring-sky-600/20';
			case 'email':
				return 'bg-indigo-50 text-indigo-700 ring-indigo-600/20';
			case 'quote':
				return 'bg-teal-50 text-teal-700 ring-teal-600/20';
			case 'maropost':
				return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
			case 'edit':
				return 'bg-slate-100 text-slate-700 ring-slate-300/80';
			case 'note':
				return 'bg-amber-50 text-amber-800 ring-amber-600/20';
		}
	}

	function dotColorClass(entry: OrderHistoryEntry): string {
		if (entry.severity === 'error') return 'border-red-600 bg-red-500 text-white';
		if (entry.severity === 'warning') return 'border-amber-500 bg-amber-500 text-white';
		if (entry.severity === 'success') return 'border-emerald-600 bg-emerald-600 text-white';
		switch (entry.category) {
			case 'email':
				return 'border-indigo-600 bg-indigo-600 text-white';
			case 'quote':
				return 'border-teal-600 bg-teal-600 text-white';
			case 'maropost':
				return 'border-emerald-600 bg-emerald-600 text-white';
			case 'note':
				return 'border-amber-600 bg-amber-500 text-white';
			case 'edit':
				return 'border-slate-500 bg-slate-500 text-white';
			default:
				return 'border-sky-600 bg-sky-600 text-white';
		}
	}

	function milestoneCardClass(state: OrderMilestoneState): string {
		switch (state) {
			case 'completed':
				return 'border-emerald-200 bg-emerald-50/60';
			case 'active':
				return 'border-sky-200 bg-sky-50/70';
			case 'warning':
				return 'border-amber-200 bg-amber-50/70';
			case 'error':
				return 'border-red-200 bg-red-50/70';
			case 'pending':
				return 'border-slate-200 bg-slate-50/70';
		}
	}

	function milestoneStatusTextClass(state: OrderMilestoneState): string {
		switch (state) {
			case 'completed':
				return 'text-emerald-800';
			case 'active':
				return 'text-sky-800';
			case 'warning':
				return 'text-amber-800';
			case 'error':
				return 'text-red-800';
			case 'pending':
				return 'text-slate-500';
		}
	}
</script>

<!-- Slide-Over Order History Drawer -->
{#if open}
	<div class="fixed inset-0 z-40 flex justify-end">
		<button
			type="button"
			aria-label="Close order history"
			onclick={() => (open = false)}
			transition:fade={{ duration: 150 }}
			class="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="order-history-drawer-title"
			transition:fly={{ x: 480, duration: 220 }}
			class="relative z-50 flex h-dvh w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl"
		>
			<!-- Drawer Header -->
			<div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
				<div class="min-w-0 flex-1">
					<div class="flex flex-wrap items-center gap-2">
						<h2 id="order-history-drawer-title" class="text-base font-semibold text-slate-900">
							Order History
						</h2>
						<span
							class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700"
						>
							{mergedEntries.length} {mergedEntries.length === 1 ? 'event' : 'events'}
						</span>
						<span
							class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset"
						>
							{orderDisplayNumber}
						</span>
					</div>
					<p class="mt-1 text-xs text-slate-500">
						Chronological audit log of status updates, superadmin reviews, emails, quotes, Maropost syncs, edits, and notes (Sydney time).
						{#if emailSyncing}
							· <span class="font-medium text-slate-700">Syncing mailbox emails...</span>
						{:else if emailsLastSyncedAt}
							· Emails synced:{' '}
							<span class="font-medium text-slate-700">
								{formatHistorySydneyDateTime(emailsLastSyncedAt)}
							</span>
						{/if}
					</p>
				</div>

				<div class="flex shrink-0 items-center gap-2">
					<button
						type="button"
						disabled={refreshing || emailSyncing}
						onclick={() => void refreshHistory()}
						class="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
					>
						{#if refreshing || emailSyncing}
							<span
								class="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700"
								aria-hidden="true"
							></span>
							Refreshing...
						{:else}
							Refresh
						{/if}
					</button>

					<button
						type="button"
						aria-label="Close order history"
						onclick={() => (open = false)}
						class="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
					>
						<svg
							class="h-4.5 w-4.5"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							aria-hidden="true"
						>
							<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
						</svg>
					</button>
				</div>
			</div>

			<div class="flex-1 space-y-5 overflow-y-auto p-5">
				<!-- 5-Step Milestone Summary Strip -->
				<section aria-label="Order milestones">
					<div class="grid grid-cols-2 gap-2 sm:grid-cols-5">
						{#each milestones as milestone (milestone.key)}
							<div class="rounded-lg border px-2.5 py-2 {milestoneCardClass(milestone.state)}">
								<div class="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
									{milestone.label}
								</div>
								<div class="mt-0.5 truncate text-xs font-semibold {milestoneStatusTextClass(milestone.state)}">
									{milestone.statusText}
								</div>
								{#if milestone.timestamp}
									<div class="mt-1 truncate text-[10px] text-slate-600" title={formatHistorySydneyDateTime(milestone.timestamp)}>
										{formatHistorySydneyDateTime(milestone.timestamp)}
									</div>
								{:else if milestone.detail}
									<div class="mt-1 truncate text-[10px] text-slate-500">
										{milestone.detail}
									</div>
								{:else if milestone.state === 'pending'}
									<div class="mt-1 text-[10px] text-slate-400">Pending</div>
								{/if}
								{#if milestone.actorText}
									<div class="truncate text-[10px] text-slate-500">
										{milestone.actorText}
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</section>

				<!-- Add Manual Note -->
				<form
					onsubmit={handleAddNote}
					class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
				>
					<div class="flex items-center justify-between gap-2">
						<label for="order-history-note-input" class="text-xs font-semibold text-slate-800">
							Add Manual Note
						</label>
						<span class="text-[11px] text-slate-500">
							Permanent audit log · cannot be edited or deleted
						</span>
					</div>
					<textarea
						id="order-history-note-input"
						bind:value={noteInput}
						rows="2"
						maxlength="2000"
						disabled={noteSubmitting}
						placeholder="Log a call summary, customer confirmation, or follow-up note..."
						class="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 focus:outline-none disabled:bg-slate-100"
					></textarea>
					{#if noteError}
						<p class="mt-1.5 text-xs text-red-700" role="alert">{noteError}</p>
					{/if}
					<div class="mt-2 flex items-center justify-between gap-2">
						<span class="text-[11px] text-slate-400">
							{noteInput.trim().length}/2000
						</span>
						<button
							type="submit"
							disabled={noteSubmitting || noteInput.trim().length === 0}
							class="inline-flex min-h-8 items-center justify-center rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
						>
							{noteSubmitting ? 'Adding Note...' : 'Add Note'}
						</button>
					</div>
				</form>

				{#if refreshError}
					<div class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" role="alert">
						{refreshError}
					</div>
				{/if}

				{#if emailSyncError}
					<div class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" role="alert">
						<p class="font-semibold">Unable to refresh email conversations</p>
						<p class="mt-0.5">{emailSyncError}</p>
					</div>
				{/if}

				{#if emailSyncWarnings.length > 0}
					<div class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" role="status">
						<p class="font-semibold">Some mailboxes reported email sync warnings</p>
						<ul class="mt-1 list-disc space-y-0.5 pl-4">
							{#each emailSyncWarnings as warning, idx (idx)}
								<li>{warning}</li>
							{/each}
						</ul>
					</div>
				{/if}

				<!-- Category Filter Pills -->
				<div class="flex flex-wrap items-center gap-1.5">
					{#each filterOptions as option (option)}
						{@const isSelected = activeFilter === option}
						{@const count = categoryCounts[option]}
						<button
							type="button"
							onclick={() => (activeFilter = option)}
							class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors {isSelected
								? 'bg-slate-900 text-white'
								: 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'}"
						>
							<span>{ORDER_HISTORY_CATEGORY_LABELS[option]}</span>
							<span
								class="rounded-full px-1.5 py-0.2 text-[10px] tabular-nums {isSelected
									? 'bg-white/20 text-white'
									: 'bg-slate-100 text-slate-600'}"
							>
								{count}
							</span>
						</button>
					{/each}
				</div>

				<!-- Timeline Feed -->
				{#if filteredEntries.length === 0}
					<div class="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-8 text-center">
						<p class="text-sm font-medium text-slate-700">
							{mergedEntries.length === 0
								? 'No order history events recorded yet'
								: `No ${ORDER_HISTORY_CATEGORY_LABELS[activeFilter].toLowerCase()} events recorded yet`}
						</p>
						<p class="mt-1 text-xs text-slate-500">
							Status changes, superadmin approvals, quote sends, Maropost syncs, order edits, and manual notes will appear here.
						</p>
					</div>
				{:else}
					<ol class="relative space-y-4 border-l border-slate-200 pl-5">
						{#each filteredEntries as entry (entry.id)}
							{@const quoteBadge =
								entry.eventType === 'quote_sent'
									? resolveLogApprovalBadge(entry.metadata.quoteLogId)
									: null}
							{@const roleLabel = formatActorRoleLabel(entry)}
							{@const expandable = hasExpandableDetails(entry)}
							{@const isExpanded = expandedEntryIds.includes(entry.id)}
							<li class="relative">
								<span
									class="absolute -left-[26px] top-1 flex h-3 w-3 items-center justify-center rounded-full border-2 ring-4 ring-white {dotColorClass(entry)}"
									aria-hidden="true"
								></span>

								<div class="rounded-lg border border-slate-200 bg-white p-3.5 shadow-2xs">
									<div class="flex flex-wrap items-start justify-between gap-2">
										<div class="flex min-w-0 flex-wrap items-center gap-1.5">
											<span class="text-xs font-semibold text-slate-900">{entry.title}</span>
											<span
												class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset {categoryBadgeClass(entry.category)}"
											>
												{ORDER_HISTORY_CATEGORY_LABELS[entry.category]}
											</span>
											{#if entry.eventType === 'email_conversation'}
												<span
													class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset {entry.metadata.emailDirection === 'outbound'
														? 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
														: 'bg-sky-50 text-sky-700 ring-sky-600/20'}"
												>
													{entry.metadata.emailDirection === 'outbound' ? 'Sent' : 'Received'}
												</span>
												{#if entry.metadata.hasAttachments}
													<span
														class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-300/70 ring-inset"
													>
														Attachment
													</span>
												{/if}
											{:else}
												{#if entry.metadata.attachments && entry.metadata.attachments.length > 0}
													<span
														class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-300/70 ring-inset"
													>
														{entry.metadata.attachments.length} {entry.metadata.attachments.length === 1 ? 'attachment' : 'attachments'}
													</span>
												{/if}
												{#if entry.metadata.brochureLinks && entry.metadata.brochureLinks.length > 0}
													<span
														class="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 ring-1 ring-indigo-600/20 ring-inset"
													>
														{entry.metadata.brochureLinks.length} {entry.metadata.brochureLinks.length === 1 ? 'brochure link' : 'brochure links'}
													</span>
												{/if}
											{/if}
											{#if quoteBadge}
												<span
													class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset {quoteBadge.badgeClass}"
												>
													{quoteBadge.label}
												</span>
											{/if}
											{#if entry.metadata.override === true}
												<span
													class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-amber-600/25 ring-inset"
												>
													Override
												</span>
											{/if}
											{#if entry.metadata.manualApproval === true}
												<span
													class="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-600/25 ring-inset"
												>
													Manual
												</span>
											{/if}
											{#if entry.severity === 'error'}
												<span
													class="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 ring-1 ring-red-600/20 ring-inset"
												>
													Failed
												</span>
											{:else if entry.severity === 'warning' && entry.category !== 'quote' && entry.category !== 'status'}
												<span
													class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-600/20 ring-inset"
												>
													Warning
												</span>
											{/if}
										</div>

										<div class="shrink-0 text-right text-[11px] text-slate-500">
											<span title={entry.occurredAt}>
												{formatHistorySydneyDateTime(entry.occurredAt)}
											</span>
											<span class="ml-1 text-slate-400">
												({formatRelativeHistoryTime(entry.occurredAt)})
											</span>
										</div>
									</div>

									<div class="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
										<span>
											by <strong class="font-medium text-slate-700">{formatActorDisplay(entry)}</strong>
										</span>
										{#if roleLabel}
											<span class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
												{roleLabel}
											</span>
										{/if}
									</div>

									{#if entry.description}
										<p
											class="mt-2 whitespace-pre-line text-xs leading-relaxed {entry.category === 'note'
												? 'rounded-md border border-amber-200/70 bg-amber-50/50 px-2.5 py-2 text-slate-800'
												: 'text-slate-700'}"
										>
											{entry.description}
										</p>
									{/if}

									{#if expandable}
										<div class="mt-2">
											<button
												type="button"
												onclick={() => toggleEntryDetails(entry.id)}
												class="text-[11px] font-medium text-indigo-700 hover:text-indigo-900 hover:underline"
											>
												{isExpanded ? 'Hide details' : 'Show details'}
											</button>

											{#if isExpanded}
												<div class="mt-2 space-y-2 rounded-lg border border-slate-200/90 bg-slate-50/80 p-2.5 text-[11px] text-slate-700">
													{#if entry.metadata.previousStatus && entry.metadata.nextStatus}
														<div>
															<span class="font-semibold text-slate-800">Status:</span>
															{' '}{entry.metadata.previousStatus} → {entry.metadata.nextStatus}
														</div>
													{/if}

													{#if entry.metadata.maropostOrderId}
														<div>
															<span class="font-semibold text-slate-800">Maropost Order ID:</span>
															{' '}<span class="font-mono">{entry.metadata.maropostOrderId}</span>
														</div>
													{/if}

													{#if entry.metadata.previousMaropostOrderId}
														<div>
															<span class="font-semibold text-slate-800">Previous Maropost ID:</span>
															{' '}<span class="font-mono">{entry.metadata.previousMaropostOrderId}</span>
														</div>
													{/if}

													{#if entry.metadata.maropostInventoryId}
														<div>
															<span class="font-semibold text-slate-800">Maropost Inventory ID:</span>
															{' '}<span class="font-mono">{entry.metadata.maropostInventoryId}</span>
														</div>
													{/if}

													{#if entry.metadata.childBackorder}
														<div>
															<span class="font-semibold text-slate-800">Linked Backorder:</span>
															{' '}
															<a
																href={`/admin/orders/${entry.metadata.childBackorder.id}`}
																onclick={() => (open = false)}
																class="font-semibold text-indigo-700 underline hover:text-indigo-900"
															>
																{entry.metadata.childBackorder.orderNumber}
															</a>
														</div>
													{/if}

													{#if entry.metadata.parentOrderId && entry.metadata.parentOrderNumber}
														<div>
															<span class="font-semibold text-slate-800">Parent Order:</span>
															{' '}
															<a
																href={`/admin/orders/${entry.metadata.parentOrderId}`}
																onclick={() => (open = false)}
																class="font-semibold text-indigo-700 underline hover:text-indigo-900"
															>
																{entry.metadata.parentOrderNumber}
															</a>
														</div>
													{/if}

													{#if entry.metadata.fromEmail}
														<div>
															<span class="font-semibold text-slate-800">From:</span>
															{' '}<span class="font-mono">{entry.metadata.fromEmail}</span>
														</div>
													{/if}

													{#if entry.metadata.toRecipients && entry.metadata.toRecipients.length > 0}
														<div>
															<span class="font-semibold text-slate-800">To:</span>
															{' '}{entry.metadata.toRecipients.join(', ')}
														</div>
													{/if}

													{#if entry.metadata.ccRecipients && entry.metadata.ccRecipients.length > 0}
														<div>
															<span class="font-semibold text-slate-800">CC:</span>
															{' '}{entry.metadata.ccRecipients.join(', ')}
														</div>
													{/if}

													{#if entry.metadata.recipients && entry.metadata.recipients.length > 0}
														<div>
															<span class="font-semibold text-slate-800">Recipients:</span>
															{' '}{entry.metadata.recipients.join(', ')}
														</div>
													{/if}

													{#if entry.metadata.recipientEmail}
														<div>
															<span class="font-semibold text-slate-800">Recipient:</span>
															{' '}{entry.metadata.recipientEmail}
														</div>
													{/if}

													{#if entry.metadata.subject}
														<div>
															<span class="font-semibold text-slate-800">Subject:</span>
															{' '}{entry.metadata.subject}
														</div>
													{/if}

													{#if entry.metadata.attachments && entry.metadata.attachments.length > 0}
														<div class="space-y-1">
															<div class="font-semibold text-slate-800">
																Attachments ({entry.metadata.attachments.length})
															</div>
															<ul class="space-y-1">
																{#each entry.metadata.attachments as att, idx (`${att.name}-${idx}`)}
																	<li class="flex items-center justify-between gap-2 rounded bg-white px-2 py-1 ring-1 ring-slate-200/80">
																		<span class="truncate font-medium text-slate-800" title={att.name}>
																			{att.name}
																		</span>
																		<span class="shrink-0 text-slate-500">
																			{formatAttachmentFileSize(att.size)}
																		</span>
																	</li>
																{/each}
															</ul>
														</div>
													{/if}

													{#if entry.metadata.brochureLinks && entry.metadata.brochureLinks.length > 0}
														<div class="space-y-1">
															<div class="font-semibold text-slate-800">
																Brochure Links ({entry.metadata.brochureLinks.length})
															</div>
															<ul class="space-y-1">
																{#each entry.metadata.brochureLinks as br, idx (`${br.id}-${idx}`)}
																	<li class="flex items-center justify-between gap-2 rounded bg-white px-2 py-1 ring-1 ring-slate-200/80">
																		<span class="truncate font-medium text-slate-800" title={br.fileName}>
																			{br.title}
																		</span>
																		<span class="shrink-0 text-slate-500">
																			{formatAttachmentFileSize(br.fileSize)}
																		</span>
																	</li>
																{/each}
															</ul>
														</div>
													{/if}

													{#if entry.metadata.sourceMailbox}
														<div>
															<span class="font-semibold text-slate-800">Mailbox:</span>
															{' '}<span class="font-mono">{entry.metadata.sourceMailbox}</span>
														</div>
													{/if}

													{#if entry.metadata.emailBodyText}
														{@const bodyParts = splitQuotedEmailBody(entry.metadata.emailBodyText)}
														{@const isQuotedExpanded = expandedQuotedEntryIds.includes(entry.id)}
														<div class="space-y-1.5">
															<div class="font-semibold text-slate-800">Message</div>
															<div class="max-h-60 overflow-y-auto whitespace-pre-line rounded border border-slate-200 bg-white p-2.5 text-xs leading-relaxed text-slate-800">
																{bodyParts.latestText || entry.metadata.emailBodyText}
															</div>
															{#if bodyParts.quotedText}
																<button
																	type="button"
																	onclick={() => toggleQuotedEmail(entry.id)}
																	class="text-[11px] font-medium text-indigo-700 hover:text-indigo-900 hover:underline"
																>
																	{isQuotedExpanded ? 'Hide quoted text' : 'Show quoted text'}
																</button>
																{#if isQuotedExpanded}
																	<div class="max-h-56 overflow-y-auto whitespace-pre-line rounded border border-slate-200/80 bg-white/80 p-2.5 text-[11px] leading-relaxed text-slate-600">
																		{bodyParts.quotedText}
																	</div>
																{/if}
															{/if}
														</div>
													{/if}

													{#if entry.eventType === 'email_conversation' && entry.metadata.outlookWebLink}
														<div class="flex flex-wrap items-center gap-3 pt-1">
															<a
																href={entry.metadata.outlookWebLink}
																target="_blank"
																rel="noopener noreferrer"
																class="inline-flex items-center gap-1 font-semibold text-indigo-700 underline hover:text-indigo-900"
															>
																Open in Outlook
															</a>
														</div>
													{/if}

													{#if entry.metadata.includedBackorders}
														<div>
															<span class="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-900">
																Includes backorder items
															</span>
														</div>
													{/if}

													{#if entry.metadata.expiresAt}
														<div>
															<span class="font-semibold text-slate-800">Link Expires:</span>
															{' '}{formatHistorySydneyDateTime(entry.metadata.expiresAt)}
														</div>
													{/if}

													{#if entry.metadata.purchaseOrderNumber}
														<div>
															<span class="font-semibold text-slate-800">Customer PO #:</span>
															{' '}<span class="font-mono">{entry.metadata.purchaseOrderNumber}</span>
														</div>
													{/if}

													{#if entry.metadata.fieldChanges && entry.metadata.fieldChanges.length > 0}
														<div class="space-y-1">
															<div class="font-semibold text-slate-800">Changed Fields</div>
															<ul class="space-y-1">
																{#each entry.metadata.fieldChanges as fc (fc.field)}
																	<li class="rounded bg-white px-2 py-1 ring-1 ring-slate-200/80">
																		<span class="font-medium text-slate-900">{fc.label}:</span>
																		{' '}
																		<span class="text-slate-500 line-through">{fc.before}</span>
																		{' → '}
																		<span class="font-medium text-slate-900">{fc.after}</span>
																	</li>
																{/each}
															</ul>
														</div>
													{/if}

													{#if entry.metadata.lineChanges && entry.metadata.lineChanges.length > 0}
														<div class="space-y-1">
															<div class="font-semibold text-slate-800">Line Item Changes</div>
															<ul class="space-y-1">
																{#each entry.metadata.lineChanges as lc, idx (`${lc.action}-${lc.sku}-${idx}`)}
																	<li class="rounded bg-white px-2 py-1 ring-1 ring-slate-200/80">
																		<div class="flex items-center gap-1.5">
																			<span
																				class="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase {lc.action === 'added'
																					? 'bg-emerald-50 text-emerald-700'
																					: lc.action === 'removed'
																						? 'bg-red-50 text-red-700'
																						: 'bg-sky-50 text-sky-700'}"
																			>
																				{lc.action}
																			</span>
																			<span class="font-mono font-semibold text-slate-900">
																				{lc.sku || lc.name || 'Line item'}
																			</span>
																		</div>
																		{#if lc.changes.length > 0}
																			<div class="mt-0.5 text-slate-600">
																				{lc.changes.join(' · ')}
																			</div>
																		{/if}
																	</li>
																{/each}
															</ul>
														</div>
													{/if}

													{#if typeof entry.metadata.totalBefore === 'number' && typeof entry.metadata.totalAfter === 'number' && entry.metadata.totalBefore !== entry.metadata.totalAfter}
														<div>
															<span class="font-semibold text-slate-800">Grand Total:</span>
															{' '}{formatCurrency(entry.metadata.totalBefore, 2)} → {formatCurrency(entry.metadata.totalAfter, 2)}
														</div>
													{/if}

													{#if entry.metadata.warnings && entry.metadata.warnings.length > 0}
														<div class="text-amber-800">
															<span class="font-semibold">Warnings:</span>
															{' '}{entry.metadata.warnings.join('; ')}
														</div>
													{/if}

													{#if entry.metadata.warning}
														<div class="text-amber-800">
															<span class="font-semibold">Warning:</span>
															{' '}{entry.metadata.warning}
														</div>
													{/if}

													{#if entry.metadata.error}
														<div class="text-red-700">
															<span class="font-semibold">Error:</span>
															{' '}{entry.metadata.error}
														</div>
													{/if}
												</div>
											{/if}
										</div>
									{/if}
								</div>
							</li>
						{/each}
					</ol>
				{/if}
			</div>
		</div>
	</div>
{/if}
