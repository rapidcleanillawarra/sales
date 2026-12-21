<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { page } from '$app/state';
	import { resolveDisplayProductImageUrl } from '#lib/orders/product-image-proxy.ts';
	import { resolveGrandTotalTaxLabel } from '#lib/orders/constants.ts';
	import {
		getBrochureFileTypeBadge,
		partitionSuggestedBrochures,
		resolveQuoteBrochureDeliveryPlan,
		type BrochureRecord
	} from '#lib/orders/brochures.ts';
	import {
		buildCustomerQuoteEmail,
		toCustomerQuoteEmailContext,
		type CustomerQuotePreviewData,
		type OrderQuoteSendLogEntry
	} from '#lib/orders/customer-quote-email.ts';
	import { parseRecipientEmails } from '#lib/orders/for-review-email.ts';
	import {
		QUOTE_ATTACHMENT_ACCEPT,
		QUOTE_ATTACHMENT_FIELD_NAME,
		QUOTE_ATTACHMENT_MAX_FILES,
		QUOTE_ATTACHMENT_MAX_TOTAL_BYTES,
		QUOTE_ATTACHMENT_SUPPORTED_LABEL,
		deduplicateQuoteAttachmentNames,
		formatAttachmentFileSize,
		validateQuoteAttachmentFile
	} from '#lib/orders/quote-attachments.ts';
	import {
		DEFAULT_QUOTE_APPROVAL_EXPIRY_DAYS,
		QUOTE_APPROVAL_EXPIRY_OPTIONS,
		computeQuoteApprovalExpiryIso,
		type QuoteApprovalExpiryDays
	} from '#lib/orders/quote-approval.ts';

	interface QuoteSentResult {
		sentAt: string;
		sentTo: string;
		fromEmail: string;
		attachmentCount?: number;
		brochureCount?: number;
		warning: string | null;
	}

	interface AttachedQuoteFile {
		id: string;
		file: File;
		name: string;
		size: number;
		contentType: string;
		extension: string;
		isImage: boolean;
		previewUrl: string | null;
	}

	interface Props {
		open?: boolean;
		sending?: boolean;
		previewData: CustomerQuotePreviewData;
		sendLogs?: OrderQuoteSendLogEntry[];
		onSent?: (result: QuoteSentResult) => void | Promise<void>;
	}

	let {
		open = $bindable(false),
		sending = $bindable(false),
		previewData,
		sendLogs = [],
		onSent
	}: Props = $props();

	let toInput = $state('');
	let ccInput = $state('');
	let subjectInput = $state('');
	let personalMessageInput = $state('');
	let includeBackorders = $state(false);
	let expiryDays = $state<QuoteApprovalExpiryDays>(DEFAULT_QUOTE_APPROVAL_EXPIRY_DAYS);
	let sendError = $state<string | null>(null);
	let attachedFiles = $state<AttachedQuoteFile[]>([]);
	let attachmentError = $state<string | null>(null);
	let isDraggingFiles = $state(false);
	let fileInputEl = $state<HTMLInputElement | null>(null);
	let libraryBrochures = $state<BrochureRecord[]>([]);
	let brochuresLoading = $state(false);
	let brochuresError = $state<string | null>(null);
	let brochureSearch = $state('');
	let selectedBrochureEntries = $state<Array<{ brochureId: number; forceLink: boolean }>>([]);

	let wasOpen = false;
	let initializedForOrderId: number | null = null;
	let attachmentCounter = 0;

	function revokePreviewUrls(items: readonly AttachedQuoteFile[]) {
		for (const item of items) {
			if (item.previewUrl) {
				URL.revokeObjectURL(item.previewUrl);
			}
		}
	}

	function clearAttachments() {
		revokePreviewUrls(attachedFiles);
		attachedFiles = [];
		attachmentError = null;
		isDraggingFiles = false;
		if (fileInputEl) {
			fileInputEl.value = '';
		}
	}

	async function loadLibraryBrochures() {
		brochuresLoading = true;
		brochuresError = null;
		try {
			const res = await fetch('/admin/brochures/api/list');
			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				brochures?: BrochureRecord[];
				error?: string;
			};
			if (!res.ok || !payload.ok || !Array.isArray(payload.brochures)) {
				brochuresError = payload.error || 'Could not load brochures library.';
				return;
			}
			libraryBrochures = payload.brochures;
		} catch (err) {
			brochuresError =
				err instanceof Error ? err.message : 'Network error while loading brochures.';
		} finally {
			brochuresLoading = false;
		}
	}

	onDestroy(() => {
		revokePreviewUrls(attachedFiles);
	});

	$effect(() => {
		if (open && (!wasOpen || initializedForOrderId !== previewData.orderId)) {
			wasOpen = true;
			initializedForOrderId = previewData.orderId;
			toInput = previewData.defaultTo;
			ccInput = '';
			subjectInput = previewData.defaultSubject;
			personalMessageInput = '';
			includeBackorders = previewData.backorders.length > 0;
			expiryDays = DEFAULT_QUOTE_APPROVAL_EXPIRY_DAYS;
			sendError = null;
			brochureSearch = '';
			selectedBrochureEntries = [];
			untrack(() => {
				clearAttachments();
				void loadLibraryBrochures();
			});
		} else if (!open && wasOpen) {
			wasOpen = false;
		}
	});

	$effect(() => {
		if (!open) return;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			document.body.style.overflow = previousOverflow;
		};
	});

	const parsedTo = $derived(parseRecipientEmails(toInput));
	const parsedCc = $derived(parseRecipientEmails(ccInput));
	const ccSet = $derived(new Set(parsedCc.recipients.map((email) => email.toLowerCase())));
	const totalAttachmentBytes = $derived(
		attachedFiles.reduce((sum, item) => sum + item.size, 0)
	);
	const orderSkus = $derived([
		...previewData.lines.map((line) => line.sku),
		...(includeBackorders
			? previewData.backorders.flatMap((group) => group.lines.map((line) => line.sku))
			: [])
	]);
	const filteredLibraryBrochures = $derived.by(() => {
		const q = brochureSearch.trim().toLowerCase();
		if (!q) return libraryBrochures;
		return libraryBrochures.filter(
			(b) =>
				b.title.toLowerCase().includes(q) ||
				b.category.toLowerCase().includes(q) ||
				b.brand.toLowerCase().includes(q) ||
				b.fileName.toLowerCase().includes(q) ||
				b.tags.some((t) => t.toLowerCase().includes(q)) ||
				b.linkedSkus.some((s) => s.toLowerCase().includes(q))
		);
	});
	const partitionedBrochures = $derived(
		partitionSuggestedBrochures(filteredLibraryBrochures, orderSkus)
	);
	const brochureById = $derived(new Map(libraryBrochures.map((b) => [b.id, b])));
	const selectedBrochureIdSet = $derived(
		new Set(selectedBrochureEntries.map((entry) => entry.brochureId))
	);
	const deliveryPlan = $derived(
		resolveQuoteBrochureDeliveryPlan({
			selectedBrochures: selectedBrochureEntries
				.map((entry) => {
					const brochure = brochureById.get(entry.brochureId);
					return brochure ? { brochure, forceLink: entry.forceLink } : null;
				})
				.filter((item): item is { brochure: BrochureRecord; forceLink: boolean } => Boolean(item)),
			localAttachmentsTotalBytes: totalAttachmentBytes
		})
	);
	const combinedAttachmentBytes = $derived(deliveryPlan.totalAttachmentBytes);
	const attachmentPercent = $derived(
		Math.min(100, Math.round((combinedAttachmentBytes / QUOTE_ATTACHMENT_MAX_TOTAL_BYTES) * 100))
	);
	const emailBrochureLinks = $derived(
		deliveryPlan.linkedBrochures.map((item) => ({
			title: item.brochure.title,
			fileName: item.brochure.fileName,
			fileUrl: item.brochure.fileUrl,
			fileSize: item.brochure.fileSize,
			category: item.brochure.category
		}))
	);
	const canSubmit = $derived(
		!sending &&
			parsedTo.recipients.length > 0 &&
			parsedTo.invalid.length === 0 &&
			parsedCc.invalid.length === 0
	);

	const previewExpiryIso = $derived(computeQuoteApprovalExpiryIso(expiryDays));
	const grandTotalTaxLabel = $derived(resolveGrandTotalTaxLabel(previewData.taxAmount));

	const iframePreviewData = $derived<CustomerQuotePreviewData>({
		...previewData,
		lines: previewData.lines.map((line) => ({
			...line,
			imageUrl: resolveDisplayProductImageUrl(line.imageUrl, { origin: page.url.origin })
		})),
		backorders: previewData.backorders.map((group) => ({
			...group,
			lines: group.lines.map((line) => ({
				...line,
				imageUrl: resolveDisplayProductImageUrl(line.imageUrl, { origin: page.url.origin })
			}))
		}))
	});

	const renderedPreview = $derived(
		buildCustomerQuoteEmail(
			toCustomerQuoteEmailContext(iframePreviewData, {
				subject: subjectInput,
				personalMessage: personalMessageInput,
				includeBackorders,
				approvalUrl: '#preview-approval-link',
				approvalExpiresAt: previewExpiryIso,
				brochureLinks: emailBrochureLinks
			})
		)
	);

	function toggleSecondaryCc(email: string) {
		const lower = email.toLowerCase();
		const current = parsedCc.recipients;
		const next = current.some((item) => item.toLowerCase() === lower)
			? current.filter((item) => item.toLowerCase() !== lower)
			: [...current, email];
		ccInput = next.join(', ');
	}

	function formatTimestamp(iso: string | null): string {
		if (!iso) return '';
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return iso;
		return date.toLocaleString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			timeZone: 'Australia/Sydney'
		});
	}

	function formatCurrency(value: number): string {
		const numeric = Number.isFinite(value) ? value : 0;
		return `$${numeric.toLocaleString('en-AU', {
			minimumFractionDigits: 2,
			maximumFractionDigits: 2
		})}`;
	}

	function toggleBrochureSelection(brochureId: number) {
		if (sending) return;
		if (selectedBrochureIdSet.has(brochureId)) {
			selectedBrochureEntries = selectedBrochureEntries.filter(
				(entry) => entry.brochureId !== brochureId
			);
		} else {
			selectedBrochureEntries = [...selectedBrochureEntries, { brochureId, forceLink: false }];
		}
	}

	function toggleBrochureForceLink(brochureId: number) {
		if (sending) return;
		selectedBrochureEntries = selectedBrochureEntries.map((entry) =>
			entry.brochureId === brochureId ? { ...entry, forceLink: !entry.forceLink } : entry
		);
	}

	function removeAttachment(id: string) {
		const target = attachedFiles.find((item) => item.id === id);
		if (target?.previewUrl) {
			URL.revokeObjectURL(target.previewUrl);
		}
		attachedFiles = attachedFiles.filter((item) => item.id !== id);
		attachmentError = null;
	}

	function addFiles(fileList: FileList | File[]) {
		if (sending) return;
		const incoming = Array.from(fileList);
		if (incoming.length === 0) return;

		const rejected: string[] = [];
		const nextItems: AttachedQuoteFile[] = [...attachedFiles];
		let runningBytes = nextItems.reduce((sum, item) => sum + item.size, 0);

		for (const file of incoming) {
			const isDuplicate = nextItems.some(
				(existing) =>
					existing.file.name === file.name &&
					existing.file.size === file.size &&
					existing.file.lastModified === file.lastModified
			);
			if (isDuplicate) {
				continue;
			}

			if (nextItems.length >= QUOTE_ATTACHMENT_MAX_FILES) {
				rejected.push(
					`Maximum of ${QUOTE_ATTACHMENT_MAX_FILES} attachments reached ("${file.name}" skipped).`
				);
				continue;
			}

			const validated = validateQuoteAttachmentFile({
				name: file.name,
				type: file.type,
				size: file.size
			});
			if (!validated.ok) {
				rejected.push(validated.error);
				continue;
			}

			if (runningBytes + validated.meta.size > QUOTE_ATTACHMENT_MAX_TOTAL_BYTES) {
				rejected.push(
					`"${file.name}" (${formatAttachmentFileSize(validated.meta.size)}) exceeds the ${formatAttachmentFileSize(QUOTE_ATTACHMENT_MAX_TOTAL_BYTES)} total attachment limit.`
				);
				continue;
			}

			runningBytes += validated.meta.size;
			attachmentCounter += 1;
			const isImage = validated.meta.contentType.startsWith('image/');
			nextItems.push({
				id: `quote-att-${attachmentCounter}`,
				file,
				name: validated.meta.sanitizedName,
				size: validated.meta.size,
				contentType: validated.meta.contentType,
				extension: validated.meta.extension,
				isImage,
				previewUrl: isImage ? URL.createObjectURL(file) : null
			});
		}

		const dedupedMetas = deduplicateQuoteAttachmentNames(
			nextItems.map((item) => ({
				sanitizedName: item.name,
				contentType: item.contentType,
				extension: item.extension,
				size: item.size
			}))
		);

		attachedFiles = nextItems.map((item, idx) => ({
			...item,
			name: dedupedMetas[idx]?.sanitizedName ?? item.name
		}));

		attachmentError = rejected.length > 0 ? rejected.join(' ') : null;
	}

	function handleFileInputChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		if (input.files && input.files.length > 0) {
			addFiles(input.files);
		}
		input.value = '';
	}

	function handleDragOver(event: DragEvent) {
		event.preventDefault();
		if (sending) return;
		isDraggingFiles = true;
	}

	function handleDragLeave(event: DragEvent) {
		event.preventDefault();
		const currentTarget = event.currentTarget as HTMLElement;
		const related = event.relatedTarget as Node | null;
		if (!related || !currentTarget.contains(related)) {
			isDraggingFiles = false;
		}
	}

	function handleDrop(event: DragEvent) {
		event.preventDefault();
		isDraggingFiles = false;
		if (sending) return;
		if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
			addFiles(event.dataTransfer.files);
		}
	}

	function closeDrawer() {
		if (sending) return;
		open = false;
	}

	async function handleConfirmSend() {
		if (sending) return;
		sendError = null;

		if (parsedTo.invalid.length > 0) {
			sendError = `Invalid To email address: ${parsedTo.invalid.join(', ')}`;
			return;
		}
		if (parsedTo.recipients.length === 0) {
			sendError = 'Please enter at least one recipient email in To.';
			return;
		}
		if (parsedCc.invalid.length > 0) {
			sendError = `Invalid CC email address: ${parsedCc.invalid.join(', ')}`;
			return;
		}

		sending = true;
		try {
			const formData = new FormData();
			formData.set('orderId', String(previewData.orderId));
			formData.set('to', toInput);
			formData.set('cc', ccInput);
			formData.set('subject', subjectInput);
			formData.set('personalMessage', personalMessageInput);
			formData.set('includeBackorders', String(includeBackorders));
			formData.set('expiryDays', String(expiryDays));
			for (const attachment of attachedFiles) {
				formData.append(QUOTE_ATTACHMENT_FIELD_NAME, attachment.file, attachment.name);
			}
			if (selectedBrochureEntries.length > 0) {
				formData.set('brochureSelections', JSON.stringify(selectedBrochureEntries));
			}

			const sentAttachmentCount =
				attachedFiles.length + deliveryPlan.attachedBrochures.length;
			const sentBrochureCount = selectedBrochureEntries.length;
			const res = await fetch('/admin/orders/api/send-quote', {
				method: 'POST',
				body: formData
			});

			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				sentAt?: string;
				sentTo?: string;
				fromEmail?: string;
				attachmentCount?: number;
				brochureCount?: number;
				warning?: string | null;
				error?: string;
			};

			if (!res.ok || !payload.ok) {
				sendError = payload.error || 'Failed to send customer quote email.';
				return;
			}

			clearAttachments();
			selectedBrochureEntries = [];
			open = false;
			if (onSent) {
				await onSent({
					sentAt: payload.sentAt ?? new Date().toISOString(),
					sentTo: payload.sentTo ?? parsedTo.recipients.join(', '),
					fromEmail: payload.fromEmail ?? previewData.sender.fromEmail,
					attachmentCount: payload.attachmentCount ?? sentAttachmentCount,
					brochureCount: payload.brochureCount ?? sentBrochureCount,
					warning: payload.warning ?? null
				});
			}
		} catch (err) {
			sendError =
				err instanceof Error ? err.message : 'Network error while sending customer quote email.';
		} finally {
			sending = false;
		}
	}
</script>

{#if open}
	<div class="fixed inset-0 z-50 overflow-hidden">
		<button
			type="button"
			aria-label="Close quote preview drawer"
			onclick={closeDrawer}
			disabled={sending}
			transition:fade={{ duration: 150 }}
			class="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px] disabled:cursor-not-allowed"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="send-quote-drawer-title"
			transition:fly={{ x: 520, duration: 220, opacity: 1 }}
			class="fixed inset-y-0 right-0 z-10 flex w-full max-w-3xl flex-col border-l border-slate-200 bg-white shadow-2xl"
		>
			<!-- Drawer Header -->
			<div class="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
				<div class="min-w-0">
					<div class="flex flex-wrap items-center gap-2">
						<h2 id="send-quote-drawer-title" class="text-base font-semibold text-slate-900">
							Send Quote to Customer
						</h2>
						<span class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-medium text-slate-700">
							{previewData.orderNumber}
						</span>
						<span class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
							{formatCurrency(previewData.grandTotal)} AUD{#if grandTotalTaxLabel} {grandTotalTaxLabel}{/if}
						</span>
					</div>
					<p class="mt-1 text-xs text-slate-500">
						Review the email recipients and live quote preview below before sending. Line items and totals are locked to the saved order.
					</p>
				</div>

				<button
					type="button"
					onclick={closeDrawer}
					disabled={sending}
					aria-label="Close drawer"
					class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
				>
					<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
					</svg>
				</button>
			</div>

			<!-- Drawer Scrollable Body -->
			<div class="flex-1 space-y-5 overflow-y-auto bg-slate-50/70 p-5">
				{#if sendError}
					<div class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
						{sendError}
					</div>
				{/if}

				{#if sendLogs.length > 0}
					{@const latestLog = sendLogs[0]}
					<div class="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
						<span class="font-semibold text-slate-900">
							{sendLogs.length === 1 ? 'Quote sent log:' : `Sent ${sendLogs.length} times — latest:`}
						</span>
						{formatTimestamp(latestLog.sentAt)} by{' '}
						<span class="font-medium text-slate-900">
							{latestLog.sentByName || latestLog.sentByEmail || latestLog.fromEmail}
						</span>
						to <span class="font-medium text-slate-900">{latestLog.toRecipients.join(', ')}</span>.
						Confirming below will send another copy and record a new log entry.
					</div>
				{/if}

				<!-- Email Controls Card -->
				<div class="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
					<div class="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<div class="text-xs text-slate-600">
								<span class="font-medium text-slate-700">From:</span>
								<span class="ml-1 font-mono font-medium text-slate-900">{previewData.sender.fromEmail}</span>
							</div>
							<span
								class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium {previewData.sender.usesLoggedInMailbox
									? 'bg-emerald-100 text-emerald-800'
									: 'bg-amber-100 text-amber-800'}"
							>
								{previewData.sender.usesLoggedInMailbox ? 'Your Mailbox' : 'Default Sender'}
							</span>
						</div>
						<p class="mt-1 text-[11px] text-slate-500">
							Customer replies go directly to {previewData.sender.fromEmail}.
						</p>
						{#if previewData.sender.fallbackReason}
							<p class="mt-1 text-[11px] text-amber-800">
								{previewData.sender.fallbackReason}
							</p>
						{/if}
					</div>

					<div class="grid gap-3.5 sm:grid-cols-2">
						<div class="sm:col-span-2">
							<label for="quote-to-input" class="block text-xs font-medium text-slate-700">
								To <span class="text-red-600">*</span>
							</label>
							<input
								id="quote-to-input"
								type="text"
								bind:value={toInput}
								disabled={sending}
								placeholder="customer@example.com (comma-separated for multiple)"
								class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 focus:outline-none disabled:bg-slate-100"
							/>
							{#if parsedTo.invalid.length > 0}
								<p class="mt-1 text-xs text-red-600">
									Invalid email: {parsedTo.invalid.join(', ')}
								</p>
							{:else if parsedTo.recipients.length === 0}
								<p class="mt-1 text-xs text-amber-700">
									No billing email found on this order. Enter at least one recipient email above.
								</p>
							{/if}
						</div>

						<div class="sm:col-span-2">
							<label for="quote-cc-input" class="block text-xs font-medium text-slate-700">
								CC <span class="font-normal text-slate-400">(optional)</span>
							</label>
							<input
								id="quote-cc-input"
								type="text"
								bind:value={ccInput}
								disabled={sending}
								placeholder="accounts@example.com, buyer@example.com"
								class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 focus:outline-none disabled:bg-slate-100"
							/>
							{#if parsedCc.invalid.length > 0}
								<p class="mt-1 text-xs text-red-600">
									Invalid CC email: {parsedCc.invalid.join(', ')}
								</p>
							{/if}

							{#if previewData.secondaryEmails.length > 0}
								<div class="mt-2 flex flex-wrap items-center gap-1.5">
									<span class="text-[11px] font-medium text-slate-500">Customer secondary emails:</span>
									{#each previewData.secondaryEmails as secEmail}
										{@const active = ccSet.has(secEmail.toLowerCase())}
										<button
											type="button"
											disabled={sending}
											onclick={() => toggleSecondaryCc(secEmail)}
											class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors {active
												? 'border-emerald-300 bg-emerald-50 text-emerald-800'
												: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'}"
										>
											<span>{active ? '✓' : '+'}</span>
											<span>{secEmail}</span>
										</button>
									{/each}
								</div>
							{/if}
						</div>

						<div class="sm:col-span-2">
							<label for="quote-subject-input" class="block text-xs font-medium text-slate-700">
								Subject
							</label>
							<input
								id="quote-subject-input"
								type="text"
								bind:value={subjectInput}
								disabled={sending}
								class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 focus:outline-none disabled:bg-slate-100"
							/>
							<p class="mt-1 text-[11px] text-slate-500">
								Keep <span class="font-mono font-medium text-slate-700">{previewData.orderNumber}</span> in the subject so customer replies auto-sync into Email Conversations.
							</p>
						</div>

						<div class="sm:col-span-2">
							<label for="quote-expiry-select" class="block text-xs font-medium text-slate-700">
								Approval Link Expiry
							</label>
							<select
								id="quote-expiry-select"
								bind:value={expiryDays}
								disabled={sending}
								class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 focus:outline-none disabled:bg-slate-100"
							>
								{#each QUOTE_APPROVAL_EXPIRY_OPTIONS as days (days)}
									<option value={days}>
										{days} days{days === DEFAULT_QUOTE_APPROVAL_EXPIRY_DAYS ? ' (Recommended)' : ''}
									</option>
								{/each}
							</select>
							<p class="mt-1 text-[11px] text-slate-500">
								Includes secure, single-use Approve, Request Adjustment, and Cancel links valid until {formatTimestamp(previewExpiryIso)}. Sending a newer quote revokes earlier links.
							</p>
						</div>

						<div class="sm:col-span-2">
							<label for="quote-message-input" class="block text-xs font-medium text-slate-700">
								Personal Message <span class="font-normal text-slate-400">(optional, shown above quote details)</span>
							</label>
							<textarea
								id="quote-message-input"
								rows="3"
								bind:value={personalMessageInput}
								disabled={sending}
								placeholder="e.g. Thanks for chatting earlier — please let us know if you would like to proceed or adjust quantities."
								class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 focus:outline-none disabled:bg-slate-100"
							></textarea>
						</div>

						<!-- Brochures from Library -->
						<div class="sm:col-span-2">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<div class="text-xs font-medium text-slate-700">
									Brochures from Library <span class="font-normal text-slate-400">(optional)</span>
								</div>
								<div class="flex items-center gap-3 text-[11px]">
									{#if selectedBrochureEntries.length > 0}
										<button
											type="button"
											disabled={sending}
											onclick={() => (selectedBrochureEntries = [])}
											class="font-medium text-red-600 hover:underline disabled:opacity-50"
										>
											Clear brochures ({selectedBrochureEntries.length})
										</button>
									{/if}
									<a
										href="/admin/brochures"
										target="_blank"
										rel="noopener noreferrer"
										class="font-medium text-indigo-700 hover:underline"
									>
										Manage Library
									</a>
								</div>
							</div>

							<div class="mt-1.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
								{#if brochuresLoading}
									<p class="text-xs text-slate-500">Loading brochures library...</p>
								{:else if brochuresError}
									<div class="flex items-center justify-between gap-2 text-xs text-red-700">
										<span>{brochuresError}</span>
										<button
											type="button"
											onclick={() => void loadLibraryBrochures()}
											class="font-semibold underline"
										>
											Retry
										</button>
									</div>
								{:else if libraryBrochures.length === 0}
									<p class="text-xs text-slate-500">
										No active brochures in the library yet.{' '}
										<a href="/admin/brochures" target="_blank" rel="noopener noreferrer" class="font-medium text-indigo-700 underline">
											Upload brochures
										</a>
										{' '}to reuse them across quotes.
									</p>
								{:else}
									<input
										type="search"
										bind:value={brochureSearch}
										disabled={sending}
										placeholder="Search brochures by title, SKU, brand, or tag..."
										class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
									/>

									<div class="mt-2.5 max-h-48 space-y-2.5 overflow-y-auto pr-0.5">
										{#if partitionedBrochures.suggested.length > 0}
											<div>
												<div class="mb-1 text-[10px] font-bold tracking-wider text-emerald-700 uppercase">
													Suggested for this quote
												</div>
												<div class="space-y-1">
													{#each partitionedBrochures.suggested as brochure (brochure.id)}
														{@const selected = selectedBrochureIdSet.has(brochure.id)}
														{@const matchedSkus = partitionedBrochures.matchedSkusByBrochureId[brochure.id] ?? []}
														{@const badge = getBrochureFileTypeBadge(brochure.contentType, brochure.fileName)}
														<button
															type="button"
															disabled={sending}
															onclick={() => toggleBrochureSelection(brochure.id)}
															class="flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors {selected
																? 'border-emerald-400 bg-emerald-50/80'
																: 'border-emerald-200/80 bg-white hover:bg-emerald-50/40'}"
														>
															<div class="flex min-w-0 items-center gap-2">
																<span class="inline-flex h-6 w-8 shrink-0 items-center justify-center rounded border text-[9px] font-bold {badge.colorClass}">
																	{badge.label}
																</span>
																<div class="min-w-0">
																	<div class="truncate font-semibold text-slate-900">{brochure.title}</div>
																	<div class="flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
																		<span>{brochure.category}</span>
																		<span>· {formatAttachmentFileSize(brochure.fileSize)}</span>
																		{#each matchedSkus as sku (sku)}
																			<span class="rounded bg-emerald-100 px-1 py-0.2 font-mono font-semibold text-emerald-800">
																				{sku}
																			</span>
																		{/each}
																	</div>
																</div>
															</div>
															<span class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold {selected
																? 'bg-emerald-700 text-white'
																: 'bg-slate-100 text-slate-700'}">
																{selected ? '✓ Added' : '+ Add'}
															</span>
														</button>
													{/each}
												</div>
											</div>
										{/if}

										{#if partitionedBrochures.other.length > 0}
											<div>
												{#if partitionedBrochures.suggested.length > 0}
													<div class="mb-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
														All Library Brochures
													</div>
												{/if}
												<div class="space-y-1">
													{#each partitionedBrochures.other as brochure (brochure.id)}
														{@const selected = selectedBrochureIdSet.has(brochure.id)}
														{@const badge = getBrochureFileTypeBadge(brochure.contentType, brochure.fileName)}
														<button
															type="button"
															disabled={sending}
															onclick={() => toggleBrochureSelection(brochure.id)}
															class="flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors {selected
																? 'border-emerald-400 bg-emerald-50/80'
																: 'border-slate-200 bg-white hover:bg-slate-50'}"
														>
															<div class="flex min-w-0 items-center gap-2">
																<span class="inline-flex h-6 w-8 shrink-0 items-center justify-center rounded border text-[9px] font-bold {badge.colorClass}">
																	{badge.label}
																</span>
																<div class="min-w-0">
																	<div class="truncate font-medium text-slate-900">{brochure.title}</div>
																	<div class="truncate text-[10px] text-slate-500">
																		{brochure.category}{brochure.brand ? ` · ${brochure.brand}` : ''} · {formatAttachmentFileSize(brochure.fileSize)}
																	</div>
																</div>
															</div>
															<span class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold {selected
																? 'bg-emerald-700 text-white'
																: 'bg-slate-100 text-slate-700'}">
																{selected ? '✓ Added' : '+ Add'}
															</span>
														</button>
													{/each}
												</div>
											</div>
										{:else if partitionedBrochures.suggested.length === 0}
											<p class="py-2 text-center text-xs text-slate-500">
												No brochures match "{brochureSearch}".
											</p>
										{/if}
									</div>

									{#if deliveryPlan.items.length > 0}
										<div class="mt-3 space-y-1.5 border-t border-slate-200 pt-2.5">
											<div class="text-[11px] font-semibold text-slate-700">
												Selected Brochures ({deliveryPlan.items.length}) — also downloadable on the quote page
											</div>
											{#each deliveryPlan.items as item (item.brochure.id)}
												<div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
													<div class="min-w-0 flex-1">
														<div class="flex flex-wrap items-center gap-1.5">
															<span class="truncate font-medium text-slate-900">{item.brochure.title}</span>
															<span class="text-[11px] text-slate-500">({formatAttachmentFileSize(item.brochure.fileSize)})</span>
															{#if item.deliveryMode === 'attachment'}
																<span class="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
																	Email attachment
																</span>
															{:else}
																<span class="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-600/20 ring-inset">
																	Download link
																</span>
															{/if}
														</div>
														{#if item.autoLinkedDueToSize}
															<p class="mt-0.5 text-[10px] text-slate-500">
																Sent as download link because remaining 2.50 MB email attachment budget is full.
															</p>
														{/if}
													</div>

													<div class="flex items-center gap-2">
														{#if item.canAttachAsFile}
															<button
																type="button"
																disabled={sending}
																onclick={() => toggleBrochureForceLink(item.brochure.id)}
																class="text-[11px] font-medium text-indigo-700 hover:underline disabled:opacity-50"
															>
																{item.forceLink ? 'Attach file' : 'Send as link'}
															</button>
														{/if}
														<button
															type="button"
															disabled={sending}
															onclick={() => toggleBrochureSelection(item.brochure.id)}
															aria-label={`Remove ${item.brochure.title}`}
															class="text-slate-400 hover:text-red-600 disabled:opacity-50"
														>
															&times;
														</button>
													</div>
												</div>
											{/each}
										</div>
									{/if}
								{/if}
							</div>
						</div>

						<!-- Attachments Picker -->
						<div class="sm:col-span-2">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<label for="quote-attachments-input" class="block text-xs font-medium text-slate-700">
									Additional File Attachments <span class="font-normal text-slate-400">(optional)</span>
								</label>
								<div class="flex items-center gap-2.5 text-[11px] text-slate-500">
									<span>
										{attachedFiles.length} / {QUOTE_ATTACHMENT_MAX_FILES} files · {formatAttachmentFileSize(combinedAttachmentBytes)} / {formatAttachmentFileSize(QUOTE_ATTACHMENT_MAX_TOTAL_BYTES)} email budget
									</span>
									{#if attachedFiles.length > 0}
										<button
											type="button"
											disabled={sending}
											onclick={clearAttachments}
											class="font-medium text-red-600 hover:text-red-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
										>
											Clear all
										</button>
									{/if}
								</div>
							</div>

							<input
								id="quote-attachments-input"
								bind:this={fileInputEl}
								type="file"
								multiple
								accept={QUOTE_ATTACHMENT_ACCEPT}
								disabled={sending}
								onchange={handleFileInputChange}
								class="sr-only"
							/>

							<button
								type="button"
								disabled={sending}
								onclick={() => fileInputEl?.click()}
								ondragover={handleDragOver}
								ondragleave={handleDragLeave}
								ondrop={handleDrop}
								class="mt-1.5 flex w-full flex-col items-center justify-center rounded-lg border border-dashed px-4 py-3.5 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-60 {isDraggingFiles
									? 'border-emerald-500 bg-emerald-50/70'
									: 'border-slate-300 bg-slate-50/60 hover:border-emerald-500 hover:bg-slate-50'}"
							>
								<div class="flex items-center gap-2 text-xs font-medium text-slate-700">
									<svg class="h-4 w-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
										<path stroke-linecap="round" stroke-linejoin="round" d="m18.375 12.739-7.693 7.693a4.5 4.5 0 0 1-6.364-6.364l10.94-10.94A3 3 0 1 1 19.5 7.372L8.552 18.32m.009-.01-.01.01m5.699-9.941-7.81 7.81a1.5 1.5 0 0 0 2.112 2.13" />
									</svg>
									<span>Attach files or drag and drop</span>
								</div>
								<p class="mt-1 text-[11px] text-slate-500">
									{QUOTE_ATTACHMENT_SUPPORTED_LABEL} · Max {formatAttachmentFileSize(QUOTE_ATTACHMENT_MAX_TOTAL_BYTES)} total
								</p>
							</button>

							{#if attachedFiles.length > 0 || deliveryPlan.attachedBrochures.length > 0}
								<div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
									<div
										class="h-full rounded-full transition-all {attachmentPercent >= 80 ? 'bg-amber-500' : 'bg-emerald-600'}"
										style={`width: ${attachmentPercent}%`}
									></div>
								</div>
							{/if}

							{#if attachmentError}
								<p class="mt-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700" role="alert">
									{attachmentError}
								</p>
							{/if}

							{#if attachedFiles.length > 0}
								<ul class="mt-2.5 space-y-1.5">
									{#each attachedFiles as item (item.id)}
										<li class="flex items-center justify-between gap-2.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2">
											<div class="flex min-w-0 items-center gap-2.5">
												{#if item.isImage && item.previewUrl}
													<img
														src={item.previewUrl}
														alt={item.name}
														class="h-9 w-9 shrink-0 rounded border border-slate-200 object-cover"
													/>
												{:else}
													<span
														class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded border text-[10px] font-bold uppercase {item.extension === 'pdf'
															? 'border-red-200 bg-red-50 text-red-700'
															: 'border-indigo-200 bg-indigo-50 text-indigo-700'}"
													>
														{item.extension.slice(0, 4)}
													</span>
												{/if}
												<div class="min-w-0">
													<p class="truncate text-xs font-medium text-slate-800" title={item.name}>
														{item.name}
													</p>
													<p class="text-[11px] text-slate-500">
														{formatAttachmentFileSize(item.size)}
													</p>
												</div>
											</div>

											<button
												type="button"
												disabled={sending}
												onclick={() => removeAttachment(item.id)}
												aria-label={`Remove ${item.name}`}
												class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
											>
												<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
													<path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
												</svg>
											</button>
										</li>
									{/each}
								</ul>
							{/if}
						</div>
					</div>

					{#if previewData.backorders.length > 0}
						<div class="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5">
							<label class="flex cursor-pointer items-start gap-2.5">
								<input
									type="checkbox"
									bind:checked={includeBackorders}
									disabled={sending}
									class="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
								/>
								<span class="text-xs text-amber-950">
									<span class="font-semibold">Include linked backorder items (pending stock)</span>
									<span class="mt-0.5 block text-[11px] text-amber-800">
										Adds a separate reference section for {previewData.backorders
											.map((b) => `${b.orderNumber} (${b.lines.length} ${b.lines.length === 1 ? 'item' : 'items'})`)
											.join(', ')}.
									</span>
								</span>
							</label>
						</div>
					{/if}
				</div>

				<!-- Live HTML Email Preview -->
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<h3 class="text-xs font-semibold tracking-wider text-slate-500 uppercase">
							Live Email Preview
						</h3>
						<span class="text-[11px] text-slate-500">
							{previewData.lines.length} {previewData.lines.length === 1 ? 'item' : 'items'}
						</span>
					</div>
					<div class="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
						<div class="border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
							<span class="font-medium text-slate-700">Subject:</span>
							<span class="ml-1 font-medium text-slate-900">{renderedPreview.subject}</span>
						</div>
						{#if attachedFiles.length > 0 || deliveryPlan.attachedBrochures.length > 0 || deliveryPlan.linkedBrochures.length > 0}
							<div class="space-y-1 border-b border-slate-200 bg-slate-50/70 px-3.5 py-2 text-[11px] text-slate-600">
								{#if attachedFiles.length > 0 || deliveryPlan.attachedBrochures.length > 0}
									<div class="flex flex-wrap items-center gap-1.5">
										<span class="font-medium text-slate-700">
											Email Attachments ({attachedFiles.length + deliveryPlan.attachedBrochures.length}):
										</span>
										{#each attachedFiles as item (item.id)}
											<span class="inline-flex max-w-full items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700">
												<span class="max-w-[180px] truncate" title={item.name}>{item.name}</span>
												<span class="shrink-0 text-slate-400">({formatAttachmentFileSize(item.size)})</span>
											</span>
										{/each}
										{#each deliveryPlan.attachedBrochures as item (item.brochure.id)}
											<span class="inline-flex max-w-full items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-800">
												<span class="max-w-[180px] truncate" title={item.brochure.fileName}>{item.brochure.title}</span>
												<span class="shrink-0 text-emerald-600">({formatAttachmentFileSize(item.brochure.fileSize)})</span>
											</span>
										{/each}
									</div>
								{/if}
								{#if deliveryPlan.linkedBrochures.length > 0}
									<div class="flex flex-wrap items-center gap-1.5">
										<span class="font-medium text-indigo-700">
											Brochure Links ({deliveryPlan.linkedBrochures.length}):
										</span>
										{#each deliveryPlan.linkedBrochures as item (item.brochure.id)}
											<span class="inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] text-indigo-800">
												<span class="max-w-[180px] truncate" title={item.brochure.title}>{item.brochure.title}</span>
												<span class="shrink-0 text-indigo-500">({formatAttachmentFileSize(item.brochure.fileSize)})</span>
											</span>
										{/each}
									</div>
								{/if}
							</div>
						{/if}
						<iframe
							title="Customer quote email preview"
							sandbox=""
							srcdoc={renderedPreview.html}
							class="h-[480px] w-full border-0 bg-white"
						></iframe>
					</div>
				</div>
			</div>

			<!-- Sticky Footer -->
			<div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5">
				<p class="text-xs text-slate-500">
					{#if previewData.status === 'Quote Sent'}
						Sending a quote is optional. Order status stays <span class="font-medium text-slate-700">Quote Sent</span>.
					{:else}
						Sending this quote will update the order status to <span class="font-medium text-slate-700">Quote Sent</span>.
					{/if}
				</p>
				<div class="flex items-center gap-2.5">
					<button
						type="button"
						onclick={closeDrawer}
						disabled={sending}
						class="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
					>
						Cancel
					</button>
					<button
						type="button"
						onclick={() => void handleConfirmSend()}
						disabled={!canSubmit}
						class="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
					>
						{#if sending}
							<svg class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
								<circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" class="opacity-25"></circle>
								<path fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" class="opacity-75"></path>
							</svg>
							<span>Sending Quote...</span>
						{:else}
							<span>Confirm &amp; Send</span>
						{/if}
					</button>
				</div>
			</div>
		</div>
	</div>
{/if}
