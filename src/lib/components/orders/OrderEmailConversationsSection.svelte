<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import {
		groupOrderEmailsIntoThreads,
		resolveOutlookWebLink,
		splitQuotedEmailBody,
		type OrderEmailMessage,
		type OrderEmailParticipant
	} from '#lib/orders/order-emails.ts';

	interface Props {
		orderId: number;
		orderNumber: string;
		currentUserEmail?: string | null;
		initialMessages: OrderEmailMessage[];
		initialLastSyncedAt: string | null;
		open?: boolean;
		messageCount?: number | null;
		refreshNonce?: number;
		onMessagesChange?: (messages: OrderEmailMessage[]) => void;
	}

	let {
		orderId,
		orderNumber,
		currentUserEmail = null,
		initialMessages,
		initialLastSyncedAt,
		open = $bindable(false),
		messageCount = $bindable<number | null>(null),
		refreshNonce = 0,
		onMessagesChange
	}: Props = $props();

	let messages = $state<OrderEmailMessage[]>([]);
	let lastSyncedAt = $state<string | null>(null);
	let syncing = $state(false);
	let syncError = $state<string | null>(null);
	let syncWarnings = $state<string[]>([]);
	let monitoredMailboxes = $state<string[]>([]);
	let expandedThreadKeys = $state<string[]>([]);
	let expandedQuotedIds = $state<number[]>([]);

	let hydratedOrderId: number | null = null;
	let autoSyncedOrderId: number | null = null;
	let lastRefreshNonce = 0;

	const threads = $derived(groupOrderEmailsIntoThreads(messages));
	const displayedCount = $derived(messageCount ?? initialMessages.length);
	const latestActivityIso = $derived(threads[0]?.latestSentAt ?? null);
	const hasWarnings = $derived(Boolean(syncError) || syncWarnings.length > 0);

	$effect(() => {
		if (hydratedOrderId !== orderId) {
			hydratedOrderId = orderId;
			messages = initialMessages;
			messageCount = initialMessages.length;
			lastSyncedAt = initialLastSyncedAt;
			syncError = null;
			syncWarnings = [];
			expandedQuotedIds = [];
			const initialThreads = groupOrderEmailsIntoThreads(initialMessages);
			expandedThreadKeys = initialThreads.length > 0 ? [initialThreads[0].threadKey] : [];
		}
	});

	$effect(() => {
		if (autoSyncedOrderId === orderId) return;
		autoSyncedOrderId = orderId;

		const lastMs = initialLastSyncedAt ? Date.parse(initialLastSyncedAt) : NaN;
		const isStale = !Number.isFinite(lastMs) || Date.now() - lastMs >= 60_000;
		if (isStale) {
			void runSync(false);
		}
	});

	$effect(() => {
		if (refreshNonce > lastRefreshNonce) {
			lastRefreshNonce = refreshNonce;
			void runSync(true);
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

	async function runSync(force: boolean) {
		if (syncing) return;
		syncing = true;
		syncError = null;

		try {
			const res = await fetch('/admin/orders/api/emails', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ orderId, force })
			});

			const payload = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				messages?: OrderEmailMessage[];
				monitoredMailboxes?: string[];
				warnings?: string[];
				lastSyncedAt?: string | null;
				error?: string;
			};

			if (!res.ok) {
				syncError = payload.error || `Failed to sync emails (HTTP ${res.status}).`;
				return;
			}

			if (Array.isArray(payload.messages)) {
				const hadNoExpanded = expandedThreadKeys.length === 0;
				messages = payload.messages;
				messageCount = payload.messages.length;
				onMessagesChange?.(payload.messages);
				const nextThreads = groupOrderEmailsIntoThreads(payload.messages);
				if (hadNoExpanded && nextThreads.length > 0) {
					expandedThreadKeys = [nextThreads[0].threadKey];
				}
			}

			if (payload.lastSyncedAt !== undefined) {
				lastSyncedAt = payload.lastSyncedAt;
			}
			syncWarnings = Array.isArray(payload.warnings) ? payload.warnings : [];
			monitoredMailboxes = Array.isArray(payload.monitoredMailboxes)
				? payload.monitoredMailboxes
				: [];
		} catch (err) {
			syncError =
				err instanceof Error ? err.message : 'Network error while syncing email conversations.';
		} finally {
			syncing = false;
		}
	}

	function toggleThread(threadKey: string) {
		if (expandedThreadKeys.includes(threadKey)) {
			expandedThreadKeys = expandedThreadKeys.filter((key) => key !== threadKey);
		} else {
			expandedThreadKeys = [...expandedThreadKeys, threadKey];
		}
	}

	function toggleQuoted(messageId: number) {
		if (expandedQuotedIds.includes(messageId)) {
			expandedQuotedIds = expandedQuotedIds.filter((id) => id !== messageId);
		} else {
			expandedQuotedIds = [...expandedQuotedIds, messageId];
		}
	}

	function formatTimestamp(iso: string | null | undefined): string {
		if (!iso) return 'Never';
		const parsed = new Date(iso);
		if (Number.isNaN(parsed.getTime())) return iso;
		return parsed.toLocaleString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	function formatSender(name: string | null, email: string): string {
		const trimmedEmail = email.trim();
		const trimmedName = (name ?? '').trim();
		if (trimmedName && trimmedEmail && trimmedName.toLowerCase() !== trimmedEmail.toLowerCase()) {
			return `${trimmedName} <${trimmedEmail}>`;
		}
		return trimmedName || trimmedEmail || 'Unknown sender';
	}

	function formatRecipientList(recipients: readonly OrderEmailParticipant[]): string {
		return recipients
			.map((r) => (r.name ? `${r.name} <${r.address}>` : r.address))
			.filter(Boolean)
			.join(', ');
	}
</script>

<div
	id="email-conversations"
	class="sticky bottom-0 z-30 -mx-4 mt-6 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-6px_18px_-6px_rgba(15,23,42,0.1)] backdrop-blur-xs sm:-mx-6 sm:px-6"
>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<button
			type="button"
			onclick={() => (open = true)}
			class="group flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
		>
			<span
				class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition-colors group-hover:border-slate-300 group-hover:bg-slate-100"
				aria-hidden="true"
			>
				<svg class="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
					/>
				</svg>
			</span>

			<div class="min-w-0 flex-1">
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-sm font-semibold text-slate-900 group-hover:text-slate-950">
						Email Conversations
					</span>
					<span
						class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700"
					>
						{threads.length} {threads.length === 1 ? 'thread' : 'threads'} · {displayedCount}{' '}
						{displayedCount === 1 ? 'message' : 'messages'}
					</span>
					<span
						class="hidden items-center rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset sm:inline-flex"
					>
						{orderNumber}
					</span>
					{#if syncing}
						<span class="inline-flex items-center gap-1.5 text-xs text-slate-500">
							<span
								class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700"
								aria-hidden="true"
							></span>
							Syncing...
						</span>
					{:else if hasWarnings}
						<span
							class="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900"
						>
							Sync warning
						</span>
					{/if}
				</div>
				<p class="mt-0.5 truncate text-xs text-slate-500">
					{#if latestActivityIso}
						Latest email: {formatTimestamp(latestActivityIso)}
					{:else}
						Click to view or refresh emails matching {orderNumber}
					{/if}
				</p>
			</div>
		</button>

		<div class="flex shrink-0 items-center gap-2">
			<span class="hidden text-xs text-slate-500 lg:inline">
				Last synced: {formatTimestamp(lastSyncedAt)}
			</span>
			<button
				type="button"
				onclick={() => (open = true)}
				class="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
			>
				<span>Open Conversations</span>
				<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
					<path
						fill-rule="evenodd"
						d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
						clip-rule="evenodd"
					/>
				</svg>
			</button>
		</div>
	</div>
</div>

{#if open}
	<div class="fixed inset-0 z-40 flex justify-end">
		<button
			type="button"
			aria-label="Close email conversations"
			onclick={() => (open = false)}
			transition:fade={{ duration: 150 }}
			class="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="email-conversations-drawer-title"
			transition:fly={{ x: 480, duration: 220 }}
			class="relative z-50 flex h-dvh w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl"
		>
			<div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
				<div class="min-w-0 flex-1">
					<div class="flex flex-wrap items-center gap-2">
						<h2 id="email-conversations-drawer-title" class="text-base font-semibold text-slate-900">
							Email Conversations
						</h2>
						<span
							class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700"
						>
							{threads.length} {threads.length === 1 ? 'thread' : 'threads'} · {displayedCount}{' '}
							{displayedCount === 1 ? 'message' : 'messages'}
						</span>
						<span
							class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset"
						>
							Matching: {orderNumber}
						</span>
					</div>
					<p class="mt-1 text-xs text-slate-500">
						{#if syncing}
							Syncing mailbox for <span class="font-mono">{orderNumber}</span>...
						{:else}
							Last synced: <span class="font-medium text-slate-700">{formatTimestamp(lastSyncedAt)}</span>
							{#if monitoredMailboxes.length > 0}
								· Monitoring{' '}
								<span
									class="font-medium text-slate-700"
									title={monitoredMailboxes.join(', ')}
								>
									{monitoredMailboxes.join(', ')}
								</span>
							{/if}
						{/if}
					</p>
				</div>

				<div class="flex shrink-0 items-center gap-2">
					<button
						type="button"
						disabled={syncing}
						onclick={() => void runSync(true)}
						class="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
					>
						{#if syncing}
							<span
								class="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700"
								aria-hidden="true"
							></span>
							Syncing...
						{:else}
							Refresh Emails
						{/if}
					</button>

					<button
						type="button"
						aria-label="Close email conversations"
						onclick={() => (open = false)}
						class="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
					>
						<svg class="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
							<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
						</svg>
					</button>
				</div>
			</div>

			<div class="flex-1 space-y-4 overflow-y-auto p-5">
				{#if syncError}
					<div
						class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
						role="alert"
					>
						<p class="font-semibold">Unable to refresh email conversations</p>
						<p class="mt-0.5">{syncError}</p>
					</div>
				{/if}

				{#if syncWarnings.length > 0}
					<div
						class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
						role="status"
					>
						<p class="font-semibold">Some mailboxes reported sync warnings</p>
						<ul class="mt-1 list-disc space-y-0.5 pl-4">
							{#each syncWarnings as warning, idx (idx)}
								<li>{warning}</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if threads.length === 0}
					<div class="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center">
						<p class="text-sm font-medium text-slate-700">No email conversations found yet</p>
						<p class="mt-1 text-xs text-slate-500">
							Emails and Outlook reply threads mentioning{' '}
							<span class="font-mono font-semibold text-slate-700">{orderNumber}</span> in the
							order creator's mailbox and email-event sender mailboxes will appear here
							automatically.
						</p>
					</div>
				{:else}
					<div class="space-y-3">
						{#each threads as thread (thread.threadKey)}
							{@const isExpanded = expandedThreadKeys.includes(thread.threadKey)}
							<div class="overflow-hidden rounded-lg border border-slate-200 bg-white">
								<button
									type="button"
									aria-expanded={isExpanded}
									onclick={() => toggleThread(thread.threadKey)}
									class="flex w-full items-start justify-between gap-3 bg-slate-50/80 px-4 py-3 text-left transition-colors hover:bg-slate-100/80"
								>
									<div class="min-w-0 flex-1">
										<div class="flex flex-wrap items-center gap-2">
											<span
												class="inline-block text-xs font-bold text-slate-500 transition-transform {isExpanded
													? 'rotate-90'
													: ''}"
												aria-hidden="true"
											>
												▶
											</span>
											<span class="truncate text-sm font-semibold text-slate-900">
												{thread.subject}
											</span>
											<span
												class="inline-flex items-center rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 ring-inset"
											>
												{thread.messageCount}{' '}
												{thread.messageCount === 1 ? 'message' : 'messages'}
											</span>
											{#if thread.hasAttachments}
												<span
													class="inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 ring-1 ring-sky-600/20 ring-inset"
												>
													Attachments
												</span>
											{/if}
										</div>
										<p class="mt-1 truncate pl-4 text-xs text-slate-500">
											{thread.participants.join(', ')}
										</p>
									</div>

									<span class="shrink-0 text-xs whitespace-nowrap text-slate-500">
										{formatTimestamp(thread.latestSentAt)}
									</span>
								</button>

								{#if isExpanded}
									<div class="divide-y divide-slate-200 border-t border-slate-200">
										{#each thread.messages as msg (msg.id)}
											{@const parsedBody = splitQuotedEmailBody(msg.bodyText || msg.bodyPreview)}
											{@const showQuoted = expandedQuotedIds.includes(msg.id)}
											{@const outlookLink = resolveOutlookWebLink(msg, currentUserEmail)}
											<article class="space-y-2.5 px-4 py-3.5">
												<div class="flex flex-wrap items-start justify-between gap-2">
													<div class="min-w-0 flex-1 space-y-0.5 text-xs">
														<p class="font-semibold text-slate-900">
															{formatSender(msg.fromName, msg.fromEmail)}
														</p>
														{#if msg.toRecipients.length > 0}
															<p class="break-words text-slate-600">
																<span class="font-medium text-slate-500">To:</span>{' '}
																{formatRecipientList(msg.toRecipients)}
															</p>
														{/if}
														{#if msg.ccRecipients.length > 0}
															<p class="break-words text-slate-600">
																<span class="font-medium text-slate-500">Cc:</span>{' '}
																{formatRecipientList(msg.ccRecipients)}
															</p>
														{/if}
													</div>

													<div class="flex shrink-0 flex-wrap items-center gap-2 text-xs text-slate-500">
														{#if msg.hasAttachments}
															<span
																class="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600"
															>
																Attachment
															</span>
														{/if}
														{#if outlookLink}
															<a
																href={outlookLink.url}
																target="_blank"
																rel="noopener noreferrer"
																title={outlookLink.mailbox
																	? `Open in Outlook Web (${outlookLink.mailbox})`
																	: 'Open in Outlook Web'}
																class="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-sky-700 transition-colors hover:border-sky-300 hover:bg-sky-50"
															>
																<span>Open in Outlook</span>
																<span aria-hidden="true">↗</span>
															</a>
														{/if}
														<span class="whitespace-nowrap">{formatTimestamp(msg.sentAt)}</span>
													</div>
												</div>

												<div
													class="rounded-lg bg-slate-50/70 px-3.5 py-2.5 text-sm leading-relaxed text-slate-800"
												>
													{#if parsedBody.latestText}
														<p class="whitespace-pre-wrap break-words">{parsedBody.latestText}</p>
													{:else}
														<p class="italic text-slate-400">(Empty message body)</p>
													{/if}

													{#if parsedBody.quotedText}
														<div class="mt-2.5 border-t border-slate-200/80 pt-2">
															<button
																type="button"
																onclick={() => toggleQuoted(msg.id)}
																class="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline"
															>
																{showQuoted ? 'Hide quoted text' : 'Show quoted text'}
															</button>
															{#if showQuoted}
																<pre
																	class="mt-2 border-l-2 border-slate-300 pl-3 font-sans text-xs leading-relaxed whitespace-pre-wrap break-words text-slate-500"
																>{parsedBody.quotedText}</pre>
															{/if}
														</div>
													{/if}
												</div>
											</article>
										{/each}
									</div>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}
