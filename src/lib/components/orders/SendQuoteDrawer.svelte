<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import { resolveGrandTotalTaxLabel } from '#lib/orders/constants.ts';
	import {
		buildCustomerQuoteEmail,
		toCustomerQuoteEmailContext,
		type CustomerQuotePreviewData,
		type OrderQuoteSendLogEntry
	} from '#lib/orders/customer-quote-email.ts';
	import { parseRecipientEmails } from '#lib/orders/for-review-email.ts';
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
		warning: string | null;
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

	let wasOpen = false;
	let initializedForOrderId: number | null = null;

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
	const canSubmit = $derived(
		!sending &&
			parsedTo.recipients.length > 0 &&
			parsedTo.invalid.length === 0 &&
			parsedCc.invalid.length === 0
	);

	const previewExpiryIso = $derived(computeQuoteApprovalExpiryIso(expiryDays));
	const grandTotalTaxLabel = $derived(resolveGrandTotalTaxLabel(previewData.taxAmount));

	const renderedPreview = $derived(
		buildCustomerQuoteEmail(
			toCustomerQuoteEmailContext(previewData, {
				subject: subjectInput,
				personalMessage: personalMessageInput,
				includeBackorders,
				approvalUrl: '#preview-approval-link',
				approvalExpiresAt: previewExpiryIso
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
			const res = await fetch('/admin/orders/api/send-quote', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					orderId: previewData.orderId,
					to: toInput,
					cc: ccInput,
					subject: subjectInput,
					personalMessage: personalMessageInput,
					includeBackorders,
					expiryDays
				})
			});

			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				sentAt?: string;
				sentTo?: string;
				fromEmail?: string;
				warning?: string | null;
				error?: string;
			};

			if (!res.ok || !payload.ok) {
				sendError = payload.error || 'Failed to send customer quote email.';
				return;
			}

			open = false;
			if (onSent) {
				await onSent({
					sentAt: payload.sentAt ?? new Date().toISOString(),
					sentTo: payload.sentTo ?? parsedTo.recipients.join(', '),
					fromEmail: payload.fromEmail ?? previewData.sender.fromEmail,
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
					Sending a quote is optional. Order status stays <span class="font-medium text-slate-700">{previewData.status}</span>.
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
