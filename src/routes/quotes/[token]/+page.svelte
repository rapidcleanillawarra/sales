<script lang="ts">
	import { enhance } from '$app/forms';
	import type { CustomerQuoteAddress } from '#lib/orders/customer-quote-email.ts';
	import { formatSydneyDateTime } from '#lib/orders/quote-approval.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let approverName = $state('');
	let purchaseOrderNumber = $state('');
	let approvalNote = $state('');
	let submitting = $state(false);
	let initializedForId: number | null = null;

	$effect(() => {
		if (!data.found) return;
		if (initializedForId !== data.approval.id) {
			initializedForId = data.approval.id;
			const formValues = (form as { values?: { approverName?: string; purchaseOrderNumber?: string; approvalNote?: string } } | null)?.values;
			approverName = formValues?.approverName ?? data.quote.billingName ?? '';
			purchaseOrderNumber = formValues?.purchaseOrderNumber ?? data.quote.purchaseOrderNumber ?? '';
			approvalNote = formValues?.approvalNote ?? '';
		}
	});

	function formatCurrency(value: number): string {
		const numeric = Number.isFinite(value) ? value : 0;
		return `$${numeric.toLocaleString('en-AU', {
			minimumFractionDigits: 2,
			maximumFractionDigits: 2
		})}`;
	}

	function formatQty(value: number): string {
		const numeric = Number.isFinite(value) ? value : 0;
		return Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(2).replace(/\.?0+$/, '');
	}

	function formatPercent(value: number): string {
		const numeric = Number.isFinite(value) ? value : 0;
		return Number.isInteger(numeric) ? `${numeric}%` : `${numeric.toFixed(2).replace(/\.?0+$/, '')}%`;
	}

	function formatDisplayDate(isoOrDate: string | null | undefined): string | null {
		if (!isoOrDate?.trim()) return null;
		const parsed = new Date(isoOrDate);
		if (Number.isNaN(parsed.getTime())) return isoOrDate.trim();
		return parsed.toLocaleDateString('en-AU', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			timeZone: 'Australia/Sydney'
		});
	}

	function formatAddressLines(address: CustomerQuoteAddress | null | undefined): string[] {
		if (!address) return [];
		const lines: string[] = [];
		const person = [address.firstName?.trim(), address.lastName?.trim()].filter(Boolean).join(' ');
		if (address.company?.trim()) lines.push(address.company.trim());
		if (person && person !== address.company?.trim()) lines.push(person);
		if (address.street1?.trim()) lines.push(address.street1.trim());
		if (address.street2?.trim()) lines.push(address.street2.trim());
		const city = [address.suburb?.trim(), address.state?.trim(), address.postalCode?.trim()]
			.filter(Boolean)
			.join(' ');
		if (city) lines.push(city);
		if (address.country?.trim() && address.country.trim().toLowerCase() !== 'australia') {
			lines.push(address.country.trim());
		}
		return lines;
	}

	function sanitizeImageUrl(url: string | null | undefined): string | null {
		if (typeof url !== 'string') return null;
		const trimmed = url.trim();
		if (!trimmed || trimmed.length > 1000) return null;
		return /^https?:\/\//i.test(trimmed) ? trimmed : null;
	}

	const formError = $derived((form as { error?: string } | null)?.error ?? null);
</script>

<svelte:head>
	<title>
		{data.found ? `Quote ${data.quote.orderNumber} — Rapid Clean Illawarra` : 'Quote Link — Rapid Clean Illawarra'}
	</title>
</svelte:head>

<div class="min-h-dvh bg-slate-50 text-slate-900">
	<header class="border-b border-emerald-800/10 bg-emerald-700 text-white">
		<div class="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-5 sm:px-6">
			<div>
				<div class="text-[11px] font-bold tracking-widest text-emerald-200 uppercase">
					Rapid Clean Illawarra
				</div>
				<h1 class="mt-0.5 text-lg font-bold tracking-tight sm:text-xl">
					{data.found ? `Quote ${data.quote.orderNumber}` : 'Customer Quote Approval'}
				</h1>
			</div>

			{#if data.found}
				<div class="flex flex-wrap items-center gap-2">
					{#if data.state === 'already_approved'}
						<span class="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-emerald-800">
							✓ Approved
						</span>
					{:else if data.state === 'valid'}
						<span class="inline-flex items-center rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white ring-1 ring-white/30">
							Awaiting Your Approval
						</span>
					{:else if data.state === 'expired'}
						<span class="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
							Link Expired
						</span>
					{:else}
						<span class="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-800">
							Link No Longer Active
						</span>
					{/if}
				</div>
			{/if}
		</div>
	</header>

	<main class="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
		{#if !data.found}
			<div class="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
				<h2 class="text-lg font-semibold text-slate-900">
					{data.unavailable ? 'Quote Service Temporarily Unavailable' : 'Quote Link Not Found'}
				</h2>
				<p class="mx-auto mt-2 max-w-md text-sm text-slate-600">
					{data.unavailable
						? 'We could not verify this quote link right now. Please try again in a moment or reply directly to your quote email.'
						: 'This quote approval link is invalid or no longer exists. Please check the link in your email or contact Rapid Clean Illawarra for assistance.'}
				</p>
			</div>
		{:else}
			{@const quote = data.quote}
			{@const approval = data.approval}
			{@const hasDiscounts = quote.lines.some((line) => Number(line.discountPercent) > 0)}
			{@const billingLines = formatAddressLines(quote.billingAddress)}
			{@const shippingLines = formatAddressLines(quote.shippingAddress)}
			{@const issuedDisplay = formatDisplayDate(quote.createdAt)}
			{@const requiredDisplay = formatDisplayDate(quote.dateRequired)}

			{#if data.state === 'already_approved'}
				<div class="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 shadow-xs">
					<div class="flex flex-wrap items-start justify-between gap-4">
						<div>
							<h2 class="text-base font-bold text-emerald-950">Quote Approved</h2>
							<p class="mt-1 text-sm text-emerald-900">
								Quote <strong class="font-mono">{quote.orderNumber}</strong> was approved by{' '}
								<strong>{approval.approvedByName || 'Customer'}</strong> on{' '}
								<strong>{formatSydneyDateTime(approval.approvedAt)}</strong> (Sydney time).
							</p>
							{#if approval.approvedPoNumber}
								<p class="mt-1 text-xs text-emerald-800">
									Purchase Order #: <strong class="font-mono">{approval.approvedPoNumber}</strong>
								</p>
							{/if}
							{#if approval.approvalNote}
								<p class="mt-1 text-xs text-emerald-800">
									Notes: {approval.approvalNote}
								</p>
							{/if}
						</div>
						<span class="inline-flex items-center rounded-full bg-emerald-700 px-3 py-1 text-xs font-semibold text-white">
							Confirmed
						</span>
					</div>
					<p class="mt-3 text-xs text-emerald-800">
						Our team has been notified and will process your order shortly.
					</p>
				</div>
			{:else if data.state === 'expired'}
				<div class="rounded-2xl border border-amber-200 bg-amber-50 p-6 shadow-xs" role="alert">
					<h2 class="text-base font-bold text-amber-950">This Approval Link Has Expired</h2>
					<p class="mt-1 text-sm text-amber-900">
						This link expired on <strong>{formatSydneyDateTime(approval.expiresAt)}</strong> (Sydney time).
						Please contact{' '}
						<a href={`mailto:${approval.sentFromEmail}`} class="font-semibold underline">
							{approval.sentFromEmail}
						</a>{' '}
						to request an updated approval link for Quote <strong class="font-mono">{quote.orderNumber}</strong>.
					</p>
				</div>
			{:else if data.state === 'revoked'}
				<div class="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs" role="alert">
					<h2 class="text-base font-bold text-slate-900">This Quote Link Is No Longer Active</h2>
					<p class="mt-1 text-sm text-slate-600">
						{data.orderStatus === 'Cancelled'
							? `Quote ${quote.orderNumber} has been cancelled.`
							: `A newer version of Quote ${quote.orderNumber} was issued, which replaced this earlier link. Please use the latest email from our team or contact ${approval.sentFromEmail}.`}
					</p>
				</div>
			{:else if data.state === 'stale'}
				<div class="rounded-2xl border border-amber-200 bg-amber-50 p-6 shadow-xs" role="alert">
					<h2 class="text-base font-bold text-amber-950">Quote Details Have Changed</h2>
					<p class="mt-1 text-sm text-amber-900">
						The items, pricing, or totals on Quote <strong class="font-mono">{quote.orderNumber}</strong> have been updated since this link was sent, so online approval via this earlier link has been paused. Please request the updated quote email from{' '}
						<a href={`mailto:${approval.sentFromEmail}`} class="font-semibold underline">
							{approval.sentFromEmail}
						</a>.
					</p>
				</div>
			{/if}

			{#if formError}
				<div class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
					{formError}
				</div>
			{/if}

			<!-- Quote Summary Card -->
			<section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
				<div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-6 py-4">
					<div>
						<h2 class="text-base font-semibold text-slate-900">{quote.customerDisplayName}</h2>
						<div class="mt-0.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
							<span>Quote Ref: <strong class="font-mono text-slate-700">{quote.orderNumber}</strong></span>
							{#if issuedDisplay}
								<span>Issued: <strong class="text-slate-700">{issuedDisplay}</strong></span>
							{/if}
							{#if requiredDisplay}
								<span>Date Required: <strong class="text-slate-700">{requiredDisplay}</strong></span>
							{/if}
							{#if quote.shippingOption}
								<span>Delivery: <strong class="text-slate-700">{quote.shippingOption}</strong></span>
							{/if}
						</div>
					</div>

					<div class="text-right">
						<div class="text-xs font-medium text-slate-500 uppercase">Grand Total (AUD)</div>
						<div class="text-xl font-bold text-emerald-700">
							{formatCurrency(quote.grandTotal)}
							<span class="text-xs font-medium text-slate-500">
								{quote.taxInclusive ? 'incl. GST' : 'excl. GST'}
							</span>
						</div>
					</div>
				</div>

				<div class="space-y-6 p-6">
					{#if billingLines.length > 0 || shippingLines.length > 0}
						<div class="grid gap-4 sm:grid-cols-2">
							{#if billingLines.length > 0}
								<div class="rounded-xl border border-slate-200 bg-slate-50 p-4">
									<div class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">
										Billing Details
									</div>
									<div class="mt-1.5 space-y-0.5 text-sm text-slate-700">
										{#each billingLines as addrLine}
											<div>{addrLine}</div>
										{/each}
									</div>
								</div>
							{/if}
							{#if shippingLines.length > 0}
								<div class="rounded-xl border border-slate-200 bg-slate-50 p-4">
									<div class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">
										Delivery Address
									</div>
									<div class="mt-1.5 space-y-0.5 text-sm text-slate-700">
										{#each shippingLines as addrLine}
											<div>{addrLine}</div>
										{/each}
									</div>
								</div>
							{/if}
						</div>
					{/if}

					<!-- Line Items Table -->
					<div class="overflow-x-auto rounded-xl border border-slate-200">
						<table class="min-w-full divide-y divide-slate-200 text-sm">
							<thead class="bg-slate-50">
								<tr>
									<th class="px-4 py-3 text-left text-xs font-semibold tracking-wider text-slate-500 uppercase">
										Item
									</th>
									<th class="px-3 py-3 text-right text-xs font-semibold tracking-wider text-slate-500 uppercase">
										Qty
									</th>
									<th class="px-3 py-3 text-right text-xs font-semibold tracking-wider text-slate-500 uppercase">
										Unit Price
									</th>
									{#if hasDiscounts}
										<th class="px-3 py-3 text-right text-xs font-semibold tracking-wider text-slate-500 uppercase">
											Discount
										</th>
									{/if}
									<th class="px-4 py-3 text-right text-xs font-semibold tracking-wider text-slate-500 uppercase">
										Total
									</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-slate-200 bg-white">
								{#each quote.lines as line}
									{@const imgUrl = sanitizeImageUrl(line.imageUrl)}
									<tr>
										<td class="px-4 py-3">
											<div class="flex items-start gap-3">
												{#if imgUrl}
													<img
														src={imgUrl}
														alt={line.title || line.sku || 'Product'}
														class="h-12 w-12 shrink-0 rounded-lg border border-slate-200 bg-white object-contain"
													/>
												{/if}
												<div>
													<div class="font-semibold text-slate-900">{line.title || line.sku}</div>
													{#if line.sku}
														<div class="font-mono text-xs text-slate-500">SKU: {line.sku}</div>
													{/if}
												</div>
											</div>
										</td>
										<td class="px-3 py-3 text-right whitespace-nowrap text-slate-800">
											{formatQty(line.qty)}
										</td>
										<td class="px-3 py-3 text-right whitespace-nowrap text-slate-800">
											{formatCurrency(line.unitPrice)}
										</td>
										{#if hasDiscounts}
											<td class="px-3 py-3 text-right whitespace-nowrap text-slate-600">
												{line.discountPercent > 0 ? formatPercent(line.discountPercent) : '—'}
											</td>
										{/if}
										<td class="px-4 py-3 text-right font-semibold whitespace-nowrap text-slate-900">
											{formatCurrency(line.lineTotal)}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>

					<!-- Totals Summary -->
					<div class="flex justify-end">
						<dl class="w-full max-w-xs space-y-1.5 text-sm">
							<div class="flex justify-between text-slate-600">
								<dt>Product Subtotal</dt>
								<dd class="font-medium text-slate-900">{formatCurrency(quote.productSubtotal)}</dd>
							</div>
							{#if quote.discountSubtotal > 0}
								<div class="flex justify-between text-emerald-700">
									<dt>Discount</dt>
									<dd class="font-semibold">-{formatCurrency(quote.discountSubtotal)}</dd>
								</div>
							{/if}
							{#if quote.shippingCost > 0 || quote.shippingOption}
								<div class="flex justify-between text-slate-600">
									<dt>Shipping{quote.shippingOption ? ` (${quote.shippingOption})` : ''}</dt>
									<dd class="font-medium text-slate-900">{formatCurrency(quote.shippingCost)}</dd>
								</div>
							{/if}
							{#if quote.surchargeAmount > 0}
								<div class="flex justify-between text-slate-600">
									<dt>Surcharge</dt>
									<dd class="font-medium text-slate-900">{formatCurrency(quote.surchargeAmount)}</dd>
								</div>
							{/if}
							<div class="flex justify-between text-slate-600">
								<dt>GST ({formatPercent(quote.taxRate)}){quote.taxInclusive ? ' included' : ''}</dt>
								<dd class="font-medium text-slate-900">{formatCurrency(quote.taxAmount)}</dd>
							</div>
							<div class="flex justify-between border-t-2 border-slate-200 pt-2 text-base font-bold text-slate-900">
								<dt>Grand Total (AUD)</dt>
								<dd class="text-emerald-700">
									{formatCurrency(quote.grandTotal)}
									<span class="text-xs font-medium text-slate-500">
										{quote.taxInclusive ? 'incl. GST' : 'excl. GST'}
									</span>
								</dd>
							</div>
						</dl>
					</div>

					{#if quote.backorders.length > 0}
						<div class="rounded-xl border border-amber-200 bg-amber-50/80 p-4">
							<h3 class="text-sm font-bold text-amber-950">Items on Backorder (Pending Stock)</h3>
							<p class="mt-0.5 text-xs text-amber-900">
								The following items are currently on backorder pending stock availability:
							</p>
							<div class="mt-3 space-y-2.5">
								{#each quote.backorders as group}
									<div class="overflow-hidden rounded-lg border border-amber-200 bg-white">
										<div class="bg-amber-100/70 px-3 py-1.5 text-xs font-semibold text-amber-950">
											{group.orderNumber} — {group.status}
										</div>
										<ul class="divide-y divide-amber-100">
											{#each group.lines as line}
												{@const boImgUrl = sanitizeImageUrl(line.imageUrl)}
												<li class="flex items-center justify-between gap-3 px-3 py-2 text-xs">
													<div class="flex items-center gap-2.5">
														{#if boImgUrl}
															<img
																src={boImgUrl}
																alt={line.title || line.sku}
																class="h-9 w-9 shrink-0 rounded border border-amber-200 bg-white object-contain"
															/>
														{/if}
														<div>
															<span class="font-semibold text-slate-900">{line.title || line.sku}</span>
															{#if line.sku}
																<span class="ml-1 font-mono text-[11px] text-slate-500">({line.sku})</span>
															{/if}
														</div>
													</div>
													<span class="font-semibold whitespace-nowrap text-slate-900">
														Qty: {formatQty(line.qty)}
													</span>
												</li>
											{/each}
										</ul>
									</div>
								{/each}
							</div>
						</div>
					{/if}

					{#if quote.customerInstructions}
						<div class="rounded-xl border border-slate-200 bg-slate-50 p-4">
							<div class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">
								Customer Instructions
							</div>
							<p class="mt-1 whitespace-pre-line text-sm text-slate-700">
								{quote.customerInstructions}
							</p>
						</div>
					{/if}
				</div>
			</section>

			<!-- Approval Form (Only when valid) -->
			{#if data.state === 'valid'}
				<section class="rounded-2xl border border-emerald-200 bg-white p-6 shadow-xs">
					<div class="flex flex-wrap items-start justify-between gap-2">
						<div>
							<h2 class="text-base font-bold text-slate-900">Approve This Quote</h2>
							<p class="mt-1 text-sm text-slate-600">
								Confirm your details below to approve Quote <strong class="font-mono">{quote.orderNumber}</strong>.
							</p>
						</div>
						<span class="text-xs text-slate-500">
							Valid until <strong>{formatSydneyDateTime(approval.expiresAt)}</strong> (Sydney)
						</span>
					</div>

					<form
						method="POST"
						action="?/approve"
						use:enhance={() => {
							submitting = true;
							return async ({ update }) => {
								submitting = false;
								await update();
							};
						}}
						class="mt-5 space-y-4"
					>
						<div class="grid gap-4 sm:grid-cols-2">
							<div>
								<label for="approver_name" class="block text-xs font-semibold text-slate-700">
									Your Full Name <span class="text-red-600">*</span>
								</label>
								<input
									id="approver_name"
									name="approver_name"
									type="text"
									required
									minlength="2"
									maxlength="100"
									bind:value={approverName}
									disabled={submitting}
									placeholder="e.g. Jane Smith"
									class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 focus:outline-none disabled:bg-slate-100"
								/>
							</div>

							<div>
								<label for="purchase_order_number" class="block text-xs font-semibold text-slate-700">
									Purchase Order # <span class="font-normal text-slate-400">(optional)</span>
								</label>
								<input
									id="purchase_order_number"
									name="purchase_order_number"
									type="text"
									maxlength="100"
									bind:value={purchaseOrderNumber}
									disabled={submitting}
									placeholder="e.g. PO-12345"
									class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 focus:outline-none disabled:bg-slate-100"
								/>
							</div>
						</div>

						<div>
							<label for="approval_note" class="block text-xs font-semibold text-slate-700">
								Notes / Delivery Comments <span class="font-normal text-slate-400">(optional)</span>
							</label>
							<textarea
								id="approval_note"
								name="approval_note"
								rows="3"
								maxlength="1000"
								bind:value={approvalNote}
								disabled={submitting}
								placeholder="Any delivery timing or special instructions..."
								class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 focus:outline-none disabled:bg-slate-100"
							></textarea>
						</div>

						<div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
							<p class="text-xs text-slate-500">
								Questions? Contact {approval.sentByName || 'our sales team'} at{' '}
								<a href={`mailto:${approval.sentFromEmail}`} class="font-medium text-emerald-700 underline">
									{approval.sentFromEmail}
								</a>.
							</p>
							<button
								type="submit"
								disabled={submitting}
								class="inline-flex min-h-11 items-center justify-center rounded-lg bg-emerald-700 px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
							>
								{submitting ? 'Confirming Approval...' : 'Confirm & Approve Quote'}
							</button>
						</div>
					</form>
				</section>
			{/if}
		{/if}
	</main>
</div>
