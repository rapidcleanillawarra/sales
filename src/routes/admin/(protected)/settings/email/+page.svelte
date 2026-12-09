<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let saving = $state(false);
	let testing = $state(false);
	let refreshingDomains = $state(false);

	const tenantDomainsInfo = $derived(
		form?.action === 'refreshDomains' && 'tenantDomains' in form && form.tenantDomains
			? form.tenantDomains
			: data.tenantDomains
	);

	const senderEmailValue = $derived(
		form?.action === 'saveSettings' && 'values' in form && form.values
			? form.values.senderEmail
			: data.senderEmail
	);

	const defaultReplyToValue = $derived(
		form?.action === 'saveSettings' && 'values' in form && form.values
			? form.values.defaultReplyTo
			: data.defaultReplyTo
	);

	const saveToSentItemsValue = $derived(
		form?.action === 'saveSettings' && 'values' in form && form.values
			? form.values.saveToSentItems
			: data.saveToSentItems
	);

	const forReviewRecipientsTextValue = $derived(
		form?.action === 'saveSettings' && 'values' in form && form.values
			? form.values.forReviewRecipientsText
			: data.forReviewRecipients.join('\n')
	);

	const testRecipientValue = $derived(
		form?.action === 'testEmail' && 'testRecipient' in form && typeof form.testRecipient === 'string'
			? form.testRecipient
			: data.currentUserEmail
	);

	const fromOverrideValue = $derived(
		form?.action === 'testEmail' && 'fromOverride' in form && typeof form.fromOverride === 'string'
			? form.fromOverride
			: ''
	);
</script>

<svelte:head>
	<title>Email Settings — Settings — Sales Admin</title>
</svelte:head>

<div class="space-y-6">
	<div>
		<p class="text-xs font-semibold tracking-wider text-slate-500 uppercase">Settings</p>
		<h1 class="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
			Email Settings
		</h1>
		<p class="mt-1 text-sm text-slate-600">
			Configure the default global sender mailbox stored in the database (overridable per send via
			<code class="rounded bg-slate-200/70 px-1 py-0.5 text-xs">from</code>) and inspect your
			Microsoft Entra Graph connection.
		</p>
	</div>

	{#if data.loadError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			<p class="font-semibold">Failed to load saved email settings</p>
			<p class="mt-1">{data.loadError}</p>
		</div>
	{/if}

	<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
			<div>
				<h2 class="text-base font-semibold text-slate-900">Default Sender Configuration</h2>
				<p class="mt-0.5 text-xs text-slate-500">
					Used when <code class="rounded bg-slate-100 px-1 py-0.5">sendEmail()</code> is called
					without an explicit <code class="rounded bg-slate-100 px-1 py-0.5">from</code> override.
				</p>
			</div>

			{#if data.senderEmail}
				<span
					class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
				>
					Configured
				</span>
			{:else}
				<span
					class="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-700 ring-1 ring-amber-600/20 ring-inset"
				>
					Not set
				</span>
			{/if}
		</div>

		{#if form?.action === 'saveSettings' && form.saveSuccess}
			<div
				class="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900"
				role="status"
			>
				<p class="font-semibold">Email settings saved</p>
				<p class="mt-0.5 text-emerald-800">
					Default sender is now <span class="font-mono text-xs">{form.senderEmail}</span>.
				</p>
			</div>
		{:else if form?.action === 'saveSettings' && form.saveError}
			<div
				class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
				role="alert"
			>
				<p class="font-semibold">Could not save settings</p>
				<p class="mt-0.5">{form.saveError}</p>
			</div>
		{/if}

		<form
			method="POST"
			action="?/saveSettings"
			class="mt-5 space-y-4"
			use:enhance={() => {
				saving = true;
				return async ({ update }) => {
					saving = false;
					await update();
				};
			}}
		>
			<div>
				<label for="sender_email" class="block text-sm font-medium text-slate-700">
					Default Sender Email <span class="text-red-600">*</span>
				</label>
				<input
					id="sender_email"
					name="sender_email"
					type="email"
					required
					value={senderEmailValue}
					placeholder="sales@yourdomain.com.au"
					class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				/>
				<p class="mt-1 text-xs text-slate-500">
					Must be a valid Microsoft 365 / Exchange Online mailbox your Entra app has permission to
					send from. Individual calls can override this with
					<code class="rounded bg-slate-100 px-1 py-0.5">from</code>.
				</p>
			</div>

			<div>
				<label for="default_reply_to" class="block text-sm font-medium text-slate-700">
					Default Reply-To Email <span class="font-normal text-slate-400">(optional)</span>
				</label>
				<input
					id="default_reply_to"
					name="default_reply_to"
					type="email"
					value={defaultReplyToValue}
					placeholder="support@yourdomain.com.au"
					class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				/>
				<p class="mt-1 text-xs text-slate-500">
					Applied when <code class="rounded bg-slate-100 px-1 py-0.5">replyTo</code> is not
					specified per call. Pass <code class="rounded bg-slate-100 px-1 py-0.5">replyTo: null</code>
					to omit it.
				</p>
			</div>

			<div>
				<label for="for_review_recipients" class="block text-sm font-medium text-slate-700">
					For Review Notification Recipients
				</label>
				<textarea
					id="for_review_recipients"
					name="for_review_recipients"
					rows="3"
					value={forReviewRecipientsTextValue}
					placeholder="marketing@rapidcleanillawarra.com.au&#10;orders@rapidcleanillawarra.com.au"
					class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none sm:text-sm"
				></textarea>
				<p class="mt-1 text-xs text-slate-500">
					One email per line (or comma-separated). Notified when a new order is submitted or an
					order status changes to <span class="font-medium text-slate-700">For Review</span>. Emails
					send from the submitting user's mailbox (falling back to the default sender if unavailable).
					Leave blank to disable automatic For Review notifications.
				</p>
			</div>

			<div class="flex items-start gap-2.5 pt-1">
				<input
					id="save_to_sent_items"
					name="save_to_sent_items"
					type="checkbox"
					checked={saveToSentItemsValue}
					class="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
				/>
				<div>
					<label for="save_to_sent_items" class="text-sm font-medium text-slate-700">
						Save sent emails to Sent Items
					</label>
					<p class="text-xs text-slate-500">
						Stores a copy of outgoing messages in the sender mailbox's Sent Items folder by default.
					</p>
				</div>
			</div>

			<div class="flex items-center justify-end border-t border-slate-200 pt-4">
				<button
					type="submit"
					disabled={saving}
					class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0"
				>
					{saving ? 'Saving settings...' : 'Save Settings'}
				</button>
			</div>
		</form>
	</div>

	<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
			<div>
				<h2 class="text-base font-semibold text-slate-900">
					Microsoft Entra Connection (Environment)
				</h2>
				<p class="mt-0.5 text-xs text-slate-500">
					App-only OAuth 2.0 credentials used to call Microsoft Graph
					<code class="rounded bg-slate-100 px-1 py-0.5">Mail.Send</code> (outgoing notifications),
					<code class="rounded bg-slate-100 px-1 py-0.5">Mail.Read</code> (syncing order email
					conversations from the order creator's and email-event senders' user/shared mailboxes), and
					<code class="rounded bg-slate-100 px-1 py-0.5">Domain.Read.All</code> /
					<code class="rounded bg-slate-100 px-1 py-0.5">Organization.Read.All</code>
					(auto-discovering verified Microsoft 365 organization domains).
				</p>
			</div>

			{#if data.entraConfigured}
				<span
					class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
				>
					Configured
				</span>
			{:else}
				<span
					class="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-700 ring-1 ring-amber-600/20 ring-inset"
				>
					Not configured
				</span>
			{/if}
		</div>

		<dl class="mt-4 divide-y divide-slate-100 text-sm">
			<div class="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
				<dt class="font-medium text-slate-500">Tenant ID</dt>
				<dd class="font-mono text-xs break-all text-slate-900 sm:col-span-2 sm:text-sm">
					{data.tenantId || 'Not configured'}
				</dd>
			</div>

			<div class="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
				<dt class="font-medium text-slate-500">Client ID</dt>
				<dd class="font-mono text-xs break-all text-slate-900 sm:col-span-2 sm:text-sm">
					{data.clientId || 'Not configured'}
				</dd>
			</div>

			<div class="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
				<dt class="font-medium text-slate-500">Client Secret</dt>
				<dd class="font-mono text-xs break-all text-slate-900 sm:col-span-2 sm:text-sm">
					{data.maskedClientSecret ?? 'Not configured'}
				</dd>
			</div>
		</dl>

		<div class="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
			Credentials are read from server-only environment variables
			(<code class="rounded bg-white px-1 py-0.5">MS_ENTRA_TENANT_ID</code>,
			<code class="rounded bg-white px-1 py-0.5">MS_ENTRA_CLIENT_ID</code>,
			<code class="rounded bg-white px-1 py-0.5">MS_ENTRA_CLIENT_SECRET</code>) in
			<code class="rounded bg-white px-1 py-0.5">.env</code> locally and Cloudflare Worker secrets in
			production.
		</div>

		<div class="mt-5 border-t border-slate-200 pt-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<h3 class="text-sm font-semibold text-slate-900">
						Verified Organization Domains (Microsoft 365)
					</h3>
					{#if tenantDomainsInfo.source === 'microsoft_graph'}
						<span
							class="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
						>
							Microsoft Graph ({tenantDomainsInfo.sourceEndpoint === 'organization'
								? '/organization'
								: '/domains'})
						</span>
					{:else}
						<span
							class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset"
						>
							Fallback
						</span>
					{/if}
				</div>

				<form
					method="POST"
					action="?/refreshDomains"
					use:enhance={() => {
						refreshingDomains = true;
						return async ({ update }) => {
							refreshingDomains = false;
							await update();
						};
					}}
				>
					<button
						type="submit"
						disabled={!data.entraConfigured || refreshingDomains}
						class="inline-flex min-h-8 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
					>
						{refreshingDomains ? 'Refreshing...' : 'Refresh Domains'}
					</button>
				</form>
			</div>

			<div class="mt-2.5 flex flex-wrap gap-1.5">
				{#each tenantDomainsInfo.domains as domain (domain)}
					<span
						class="inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 font-mono text-xs font-medium text-slate-800 ring-1 ring-slate-200 ring-inset"
					>
						{domain}
					</span>
				{/each}
			</div>

			{#if tenantDomainsInfo.source === 'fallback' && tenantDomainsInfo.warning}
				<div
					class="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
					role="status"
				>
					<p class="font-semibold">Using fallback organization domains</p>
					<p class="mt-0.5">{tenantDomainsInfo.warning}</p>
				</div>
			{/if}

			<p class="mt-2.5 text-xs text-slate-500">
				Shared and user mailboxes on any verified domain above work automatically with Microsoft Graph
				<code class="rounded bg-slate-100 px-1 py-0.5">Mail.Read</code> and{' '}
				<code class="rounded bg-slate-100 px-1 py-0.5">Mail.Send</code> (unless restricted by an
				Exchange Application Access Policy).
			</p>
		</div>
	</div>

	<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="border-b border-slate-200 pb-4">
			<h2 class="text-base font-semibold text-slate-900">Send Test Email</h2>
			<p class="mt-0.5 text-xs text-slate-500">
				Verify your Microsoft Entra <code class="rounded bg-slate-100 px-1 py-0.5">Mail.Send</code>
				permissions and sender mailbox configuration.
			</p>
		</div>

		{#if form?.action === 'testEmail' && form.testSuccess}
			<div
				class="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900"
				role="status"
			>
				<p class="font-semibold">Test email accepted by Microsoft Graph</p>
				<p class="mt-1 text-emerald-800">
					Sent from <span class="font-mono text-xs">{form.from}</span> to
					<span class="font-mono text-xs">{form.to}</span> in
					<span class="font-medium tabular-nums">{form.latencyMs} ms</span>.
				</p>
				{#if form.requestId}
					<p class="mt-1 text-xs text-emerald-800">
						Graph request ID: <span class="font-mono">{form.requestId}</span>
					</p>
				{/if}
			</div>
		{:else if form?.action === 'testEmail' && form.testError}
			<div
				class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
				role="alert"
			>
				<p class="font-semibold">Test email failed</p>
				<p class="mt-1">{form.testError}</p>
			</div>
		{/if}

		<form
			method="POST"
			action="?/testEmail"
			class="mt-5 space-y-4"
			use:enhance={() => {
				testing = true;
				return async ({ update }) => {
					testing = false;
					await update();
				};
			}}
		>
			<div class="grid gap-4 sm:grid-cols-2">
				<div>
					<label for="test_recipient" class="block text-sm font-medium text-slate-700">
						Recipient Email <span class="text-red-600">*</span>
					</label>
					<input
						id="test_recipient"
						name="test_recipient"
						type="email"
						required
						value={testRecipientValue}
						placeholder="you@yourdomain.com.au"
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
				</div>

				<div>
					<label for="from_override" class="block text-sm font-medium text-slate-700">
						Override Sender Email <span class="font-normal text-slate-400">(optional)</span>
					</label>
					<input
						id="from_override"
						name="from_override"
						type="email"
						value={fromOverrideValue}
						placeholder="Leave blank to use default sender"
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
				</div>
			</div>

			<div class="flex items-center justify-end border-t border-slate-200 pt-4">
				<button
					type="submit"
					disabled={!data.entraConfigured || testing}
					class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0"
				>
					{testing ? 'Sending test email...' : 'Send Test Email'}
				</button>
			</div>
		</form>
	</div>
</div>
