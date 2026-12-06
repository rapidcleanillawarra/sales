<script lang="ts">
	import { enhance } from '$app/forms';
	import {
		SHIPPING_OPTION_FIELD_LIMITS,
		SHIPPING_PRICING_MODE_LABELS,
		createEmptyShippingOptionFormValues,
		createTierDraft,
		formatShippingAmount,
		formatTierRangeLabel,
		type ShippingOptionAdminRow,
		type ShippingOptionFormValues,
		type ShippingPricingMode
	} from '#lib/shipping/constants.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let searchQuery = $state('');
	let statusFilter = $state<'all' | 'active' | 'inactive'>('all');

	let editorOpen = $state(false);
	let editorMode = $state<'create' | 'edit'>('create');
	let editingOptionId = $state<number | null>(null);
	let formValues = $state<ShippingOptionFormValues>(createEmptyShippingOptionFormValues(10));
	let saving = $state(false);

	let optionPendingDelete = $state<ShippingOptionAdminRow | null>(null);
	let deleting = $state(false);

	const filteredOptions = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return data.shippingOptions.filter((opt) => {
			if (statusFilter === 'active' && !opt.is_active) return false;
			if (statusFilter === 'inactive' && opt.is_active) return false;
			if (!q) return true;
			return (
				opt.name.toLowerCase().includes(q) ||
				(opt.description ?? '').toLowerCase().includes(q)
			);
		});
	});

	const activeCount = $derived(data.shippingOptions.filter((opt) => opt.is_active).length);
	const serializedTiers = $derived(JSON.stringify(formValues.tiers));

	const editorFieldErrors = $derived.by((): Record<string, string> => {
		if (
			form &&
			'fieldErrors' in form &&
			form.fieldErrors &&
			(form.action === 'create' || form.action === 'update')
		) {
			return form.fieldErrors as Record<string, string>;
		}
		return {};
	});

	const editorFormError = $derived.by((): string | null => {
		if (
			form &&
			'error' in form &&
			typeof form.error === 'string' &&
			(form.action === 'create' || form.action === 'update')
		) {
			return form.error;
		}
		return null;
	});

	const pageBannerError = $derived.by((): string | null => {
		if (
			form &&
			'error' in form &&
			typeof form.error === 'string' &&
			form.action !== 'create' &&
			form.action !== 'update'
		) {
			return form.error;
		}
		return null;
	});

	const pageBannerSuccess = $derived.by((): string | null => {
		if (form && 'success' in form && form.success && 'message' in form && form.message) {
			return String(form.message);
		}
		return null;
	});

	function openCreateModal() {
		const maxSort = data.shippingOptions.reduce(
			(max, opt) => Math.max(max, opt.sort_order),
			0
		);
		editorMode = 'create';
		editingOptionId = null;
		formValues = createEmptyShippingOptionFormValues(maxSort + 10);
		editorOpen = true;
	}

	function openEditModal(opt: ShippingOptionAdminRow) {
		editorMode = 'edit';
		editingOptionId = opt.id;
		formValues = {
			name: opt.name,
			description: opt.description ?? '',
			pricing_mode: opt.pricing_mode,
			default_cost: opt.default_cost.toFixed(2),
			tax_free: opt.tax_free,
			tax_inclusive: opt.tax_inclusive,
			is_active: opt.is_active,
			is_default: opt.is_default,
			sort_order: String(opt.sort_order),
			tiers:
				opt.tiers.length > 0
					? opt.tiers.map((tier, idx) =>
							createTierDraft(idx, {
								min_subtotal: tier.min_subtotal.toFixed(2),
								max_subtotal: tier.max_subtotal === null ? '' : tier.max_subtotal.toFixed(2),
								shipping_cost: tier.shipping_cost.toFixed(2),
								tax_inclusive: tier.tax_inclusive
							})
						)
					: [createTierDraft(0, { min_subtotal: '0.00', max_subtotal: '', shipping_cost: '0.00' })]
		};
		editorOpen = true;
	}

	function closeEditorModal() {
		if (saving) return;
		editorOpen = false;
	}

	function addTierRow() {
		const lastTier = formValues.tiers[formValues.tiers.length - 1];
		let nextMin = '0.00';
		if (lastTier) {
			const maxNum = Number(lastTier.max_subtotal);
			if (lastTier.max_subtotal.trim() !== '' && Number.isFinite(maxNum) && maxNum >= 0) {
				nextMin = (Math.round((maxNum + 0.01) * 100) / 100).toFixed(2);
			}
		}
		formValues.tiers = [
			...formValues.tiers,
			createTierDraft(formValues.tiers.length, {
				min_subtotal: nextMin,
				max_subtotal: '',
				shipping_cost: '0.00'
			})
		];
	}

	function removeTierRow(clientKey: string) {
		if (formValues.tiers.length <= 1) return;
		formValues.tiers = formValues.tiers.filter((t) => t.clientKey !== clientKey);
	}

	function setPricingMode(mode: ShippingPricingMode) {
		formValues.pricing_mode = mode;
		if (mode === 'subtotal_tiers' && formValues.tiers.length === 0) {
			formValues.tiers = [
				createTierDraft(0, { min_subtotal: '0.00', max_subtotal: '', shipping_cost: '0.00' })
			];
		}
	}

	function handleActiveToggle(checked: boolean) {
		formValues.is_active = checked;
		if (!checked) {
			formValues.is_default = false;
		}
	}

	function sortedTiers(opt: ShippingOptionAdminRow) {
		return [...opt.tiers].sort((a, b) => a.min_subtotal - b.min_subtotal || a.sort_order - b.sort_order);
	}

	function getTaxBadge(opt: ShippingOptionAdminRow): { label: string; className: string } {
		if (opt.tax_free) {
			return {
				label: 'Tax-free',
				className: 'bg-amber-50 text-amber-800 ring-amber-600/20'
			};
		}
		if (opt.pricing_mode === 'subtotal_tiers' && opt.tiers.length > 0) {
			const incCount = opt.tiers.filter((t) => t.tax_inclusive).length;
			if (incCount === opt.tiers.length) {
				return {
					label: 'Inc. tax',
					className: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
				};
			}
			if (incCount > 0) {
				return {
					label: 'Mixed (Ex/Inc)',
					className: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
				};
			}
			return {
				label: 'Ex. tax',
				className: 'bg-slate-100 text-slate-700 ring-slate-500/20'
			};
		}
		if (opt.tax_inclusive) {
			return {
				label: 'Inc. tax',
				className: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
			};
		}
		return {
			label: 'Ex. tax',
			className: 'bg-slate-100 text-slate-700 ring-slate-500/20'
		};
	}
</script>

<svelte:head>
	<title>Shipping Options — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			if (optionPendingDelete && !deleting) {
				optionPendingDelete = null;
			} else if (editorOpen && !saving) {
				editorOpen = false;
			}
		}
	}}
/>

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<div class="flex items-center gap-2.5">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
					Shipping Options
				</h1>
				<span
					class="inline-flex items-center rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-700"
				>
					{data.shippingOptions.length}
				</span>
			</div>
			<p class="mt-1 text-sm text-slate-600">
				Configure delivery zones, subtotal rate bands, flat fees, and manual shipping options used on orders.
			</p>
		</div>

		<button
			type="button"
			onclick={openCreateModal}
			class="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 sm:min-h-10"
		>
			<svg
				class="h-4 w-4"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2.5"
				aria-hidden="true"
			>
				<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
			</svg>
			<span>Add Shipping Option</span>
		</button>
	</div>

	{#if data.loadError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{data.loadError}
		</div>
	{/if}

	{#if pageBannerError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			{pageBannerError}
		</div>
	{:else if pageBannerSuccess}
		<div
			class="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
			role="status"
		>
			{pageBannerSuccess}
		</div>
	{/if}

	<!-- Search & Status Filter -->
	<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
		<div class="grid gap-3 md:grid-cols-12">
			<div class="md:col-span-6">
				<label for="shipping-search" class="sr-only">Search shipping options</label>
				<input
					id="shipping-search"
					type="search"
					bind:value={searchQuery}
					placeholder="Search by option name or description..."
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				/>
			</div>

			<div class="md:col-span-3">
				<label for="shipping-status-filter" class="sr-only">Filter by status</label>
				<select
					id="shipping-status-filter"
					bind:value={statusFilter}
					class="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				>
					<option value="all">All Statuses ({data.shippingOptions.length})</option>
					<option value="active">Active Only ({activeCount})</option>
					<option value="inactive">
						Inactive Only ({data.shippingOptions.length - activeCount})
					</option>
				</select>
			</div>

			{#if searchQuery.trim() || statusFilter !== 'all'}
				<div class="flex items-center md:col-span-3 md:justify-end">
					<button
						type="button"
						onclick={() => {
							searchQuery = '';
							statusFilter = 'all';
						}}
						class="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
					>
						Clear Filters
					</button>
				</div>
			{/if}
		</div>
	</div>

	<!-- Mobile Cards -->
	<div class="space-y-3 md:hidden">
		{#if filteredOptions.length === 0}
			<div
				class="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 shadow-xs"
			>
				{searchQuery.trim() || statusFilter !== 'all'
					? 'No shipping options match your filters.'
					: 'No shipping options configured yet.'}
			</div>
		{:else}
			{#each filteredOptions as opt (opt.id)}
				<div class="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0">
							<div class="flex flex-wrap items-center gap-2">
								<h2 class="text-base font-semibold text-slate-900">{opt.name}</h2>
								{#if opt.is_default}
									<span
										class="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-600/20 ring-inset"
									>
										Default
									</span>
								{/if}
							</div>
							{#if opt.description}
								<p class="mt-0.5 text-xs text-slate-600">{opt.description}</p>
							{/if}
						</div>

						<span
							class="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {opt.is_active
								? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
								: 'bg-slate-100 text-slate-600 ring-slate-500/20'}"
						>
							{opt.is_active ? 'Active' : 'Inactive'}
						</span>
					</div>

					<div class="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
						<div class="mb-1.5 flex items-center justify-between font-medium text-slate-500">
							<span>{SHIPPING_PRICING_MODE_LABELS[opt.pricing_mode]}</span>
							<span>{getTaxBadge(opt).label}</span>
						</div>
						{#if opt.pricing_mode === 'subtotal_tiers'}
							<ul class="space-y-1">
								{#each sortedTiers(opt) as tier (tier.id ?? `${tier.min_subtotal}-${tier.sort_order}`)}
									<li class="flex items-center justify-between gap-2 tabular-nums">
										<span>{formatTierRangeLabel(tier)}</span>
										<span class="flex items-center gap-1.5">
											{#if !opt.tax_free && tier.tax_inclusive}
												<span class="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
													Inc. tax
												</span>
											{/if}
											<span class="font-semibold text-slate-900">
												{formatShippingAmount(tier.shipping_cost)}
											</span>
										</span>
									</li>
								{/each}
							</ul>
						{:else if opt.pricing_mode === 'manual'}
							<p class="font-medium text-slate-900">
								Editable on order
								{#if opt.default_cost > 0}
									<span class="font-normal text-slate-600">
										(starts at {formatShippingAmount(opt.default_cost)})
									</span>
								{/if}
							</p>
						{:else}
							<p class="font-semibold text-slate-900">
								{formatShippingAmount(opt.default_cost)}
							</p>
						{/if}
					</div>

					<div class="mt-3 flex items-center justify-between text-xs text-slate-600">
						<span>Sort order: {opt.sort_order}</span>
						<a
							href={`/admin/orders?shipping=${encodeURIComponent(opt.name)}`}
							class="font-medium text-indigo-600 hover:text-indigo-700"
						>
							{opt.order_count} order{opt.order_count === 1 ? '' : 's'}
						</a>
					</div>

					<div class="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
						<button
							type="button"
							onclick={() => openEditModal(opt)}
							class="inline-flex min-h-9 flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
						>
							Edit
						</button>

						{#if opt.is_active && !opt.is_default}
							<form method="POST" action="?/setDefault" use:enhance>
								<input type="hidden" name="optionId" value={opt.id} />
								<button
									type="submit"
									class="inline-flex min-h-9 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
								>
									Set Default
								</button>
							</form>
						{/if}

						<form method="POST" action="?/toggleActive" use:enhance>
							<input type="hidden" name="optionId" value={opt.id} />
							<button
								type="submit"
								disabled={opt.is_default}
								class="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
							>
								{opt.is_active ? 'Deactivate' : 'Activate'}
							</button>
						</form>

						<button
							type="button"
							disabled={opt.order_count > 0 || opt.is_default}
							onclick={() => (optionPendingDelete = opt)}
							class="inline-flex min-h-9 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
						>
							Delete
						</button>
					</div>
				</div>
			{/each}
		{/if}
	</div>

	<!-- Desktop Table -->
	<div class="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:block">
		<div class="overflow-x-auto">
			<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
				<thead class="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
					<tr>
						<th class="px-4 py-3.5">Order</th>
						<th class="px-6 py-3.5">Shipping Option</th>
						<th class="px-6 py-3.5">Pricing &amp; Rates</th>
						<th class="px-4 py-3.5">Tax</th>
						<th class="px-4 py-3.5">Status</th>
						<th class="px-4 py-3.5 text-right">Orders</th>
						<th class="px-6 py-3.5 text-right">Actions</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-200">
					{#if filteredOptions.length === 0}
						<tr>
							<td colspan="7" class="px-6 py-10 text-center text-slate-500">
								{searchQuery.trim() || statusFilter !== 'all'
									? 'No shipping options match your filters.'
									: 'No shipping options configured yet.'}
							</td>
						</tr>
					{:else}
						{#each filteredOptions as opt, idx (opt.id)}
							{@const canReorder = !searchQuery.trim() && statusFilter === 'all'}
							{@const taxBadge = getTaxBadge(opt)}
							<tr class="hover:bg-slate-50/60">
								<td class="px-4 py-4 whitespace-nowrap">
									<div class="flex items-center gap-1">
										<form method="POST" action="?/move" use:enhance>
											<input type="hidden" name="optionId" value={opt.id} />
											<input type="hidden" name="direction" value="up" />
											<button
												type="submit"
												disabled={!canReorder || idx === 0}
												aria-label={`Move ${opt.name} up`}
												title={canReorder ? 'Move up' : 'Clear filters to reorder'}
												class="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
											>
												<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
													<path
														fill-rule="evenodd"
														d="M14.77 12.79a.75.75 0 01-1.06-.02L10 8.832 6.29 12.77a.75.75 0 11-1.08-1.04l4.25-4.5a.75.75 0 011.08 0l4.25 4.5a.75.75 0 01-.02 1.06z"
														clip-rule="evenodd"
													/>
												</svg>
											</button>
										</form>
										<form method="POST" action="?/move" use:enhance>
											<input type="hidden" name="optionId" value={opt.id} />
											<input type="hidden" name="direction" value="down" />
											<button
												type="submit"
												disabled={!canReorder || idx === filteredOptions.length - 1}
												aria-label={`Move ${opt.name} down`}
												title={canReorder ? 'Move down' : 'Clear filters to reorder'}
												class="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
											>
												<svg class="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
													<path
														fill-rule="evenodd"
														d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
														clip-rule="evenodd"
													/>
												</svg>
											</button>
										</form>
										<span class="ml-1 text-xs tabular-nums text-slate-400">{opt.sort_order}</span>
									</div>
								</td>

								<td class="px-6 py-4">
									<div class="flex flex-wrap items-center gap-2">
										<span class="font-semibold text-slate-900">{opt.name}</span>
										{#if opt.is_default}
											<span
												class="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-600/20 ring-inset"
											>
												Default
											</span>
										{/if}
									</div>
									{#if opt.description}
										<div class="mt-0.5 max-w-xs text-xs text-slate-500">{opt.description}</div>
									{/if}
								</td>

								<td class="px-6 py-4">
									<div class="text-xs font-medium text-slate-500">
										{SHIPPING_PRICING_MODE_LABELS[opt.pricing_mode]}
									</div>
									{#if opt.pricing_mode === 'subtotal_tiers'}
										<div class="mt-1 space-y-0.5 text-xs tabular-nums text-slate-700">
											{#each sortedTiers(opt) as tier (tier.id ?? `${tier.min_subtotal}-${tier.sort_order}`)}
												<div class="flex flex-wrap items-center gap-1.5">
													<span class="text-slate-500">{formatTierRangeLabel(tier)}:</span>
													<span class="font-semibold text-slate-900">
														{formatShippingAmount(tier.shipping_cost)}
													</span>
													{#if !opt.tax_free && tier.tax_inclusive}
														<span class="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
															Inc. tax
														</span>
													{/if}
												</div>
											{/each}
										</div>
									{:else if opt.pricing_mode === 'manual'}
										<div class="mt-0.5 text-xs text-slate-700">
											Adjustable on order
											{#if opt.default_cost > 0}
												<span class="text-slate-500">
													(default {formatShippingAmount(opt.default_cost)})
												</span>
											{/if}
										</div>
									{:else}
										<div class="mt-0.5 font-semibold tabular-nums text-slate-900">
											{formatShippingAmount(opt.default_cost)}
										</div>
									{/if}
								</td>

								<td class="px-4 py-4 whitespace-nowrap">
									<span
										class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {taxBadge.className}"
									>
										{taxBadge.label}
									</span>
								</td>

								<td class="px-4 py-4 whitespace-nowrap">
									<span
										class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset {opt.is_active
											? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
											: 'bg-slate-100 text-slate-600 ring-slate-500/20'}"
									>
										{opt.is_active ? 'Active' : 'Inactive'}
									</span>
								</td>

								<td class="px-4 py-4 text-right whitespace-nowrap">
									<a
										href={`/admin/orders?shipping=${encodeURIComponent(opt.name)}`}
										class="font-semibold tabular-nums text-indigo-600 hover:text-indigo-700"
									>
										{opt.order_count}
									</a>
								</td>

								<td class="px-6 py-4 text-right whitespace-nowrap">
									<div class="inline-flex items-center justify-end gap-2">
										{#if opt.is_active && !opt.is_default}
											<form method="POST" action="?/setDefault" use:enhance>
												<input type="hidden" name="optionId" value={opt.id} />
												<button
													type="submit"
													class="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 transition-colors hover:bg-indigo-100"
												>
													Set Default
												</button>
											</form>
										{/if}

										<button
											type="button"
											onclick={() => openEditModal(opt)}
											class="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
										>
											Edit
										</button>

										<form method="POST" action="?/toggleActive" use:enhance>
											<input type="hidden" name="optionId" value={opt.id} />
											<button
												type="submit"
												disabled={opt.is_default}
												title={opt.is_default
													? 'Set another default option before deactivating'
													: undefined}
												class="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
											>
												{opt.is_active ? 'Deactivate' : 'Activate'}
											</button>
										</form>

										<button
											type="button"
											disabled={opt.order_count > 0 || opt.is_default}
											title={opt.is_default
												? 'Cannot delete the default option'
												: opt.order_count > 0
													? 'Cannot delete an option used by existing orders — deactivate instead'
													: 'Delete shipping option'}
											onclick={() => (optionPendingDelete = opt)}
											class="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45"
										>
											Delete
										</button>
									</div>
								</td>
							</tr>
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
	</div>
</div>

<!-- Add / Edit Shipping Option Modal -->
{#if editorOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4">
		<button
			type="button"
			aria-label="Close shipping option modal"
			onclick={closeEditorModal}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="shipping-editor-title"
			class="relative z-10 my-8 w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<div class="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
				<div>
					<h2 id="shipping-editor-title" class="text-lg font-semibold text-slate-900">
						{editorMode === 'create' ? 'Add Shipping Option' : 'Edit Shipping Option'}
					</h2>
					<p class="mt-0.5 text-xs text-slate-500">
						Configure how this shipping option appears and calculates rates on orders.
					</p>
				</div>
				<button
					type="button"
					onclick={closeEditorModal}
					aria-label="Close modal"
					class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
				>
					<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
					</svg>
				</button>
			</div>

			{#if editorFormError}
				<div class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
					{editorFormError}
				</div>
			{/if}

			<form
				method="POST"
				action={editorMode === 'create' ? '?/create' : '?/update'}
				class="mt-5 space-y-5"
				use:enhance={() => {
					saving = true;
					return async ({ result, update }) => {
						saving = false;
						if (result.type === 'success') {
							editorOpen = false;
						} else if (result.type === 'failure' && result.data && 'values' in result.data && result.data.values) {
							formValues = result.data.values as ShippingOptionFormValues;
						}
						await update({ reset: false });
					};
				}}
			>
				{#if editorMode === 'edit' && editingOptionId !== null}
					<input type="hidden" name="optionId" value={editingOptionId} />
				{/if}
				<input type="hidden" name="pricing_mode" value={formValues.pricing_mode} />
				<input type="hidden" name="tiersJson" value={serializedTiers} />

				<div class="grid gap-4 sm:grid-cols-12">
					<div class="sm:col-span-8">
						<label for="shipping-name" class="block text-sm font-medium text-slate-800">
							Option Name <span class="text-red-500">*</span>
						</label>
						<input
							id="shipping-name"
							name="name"
							type="text"
							required
							maxlength={SHIPPING_OPTION_FIELD_LIMITS.name}
							bind:value={formValues.name}
							placeholder="e.g. North, Local, Express Courier"
							class="mt-1.5 block w-full rounded-lg border px-3 py-2 text-sm text-slate-900 focus:ring-2 focus:outline-none {editorFieldErrors.name
								? 'border-red-300 focus:border-red-500 focus:ring-red-500/15'
								: 'border-slate-300 focus:border-slate-900 focus:ring-slate-900/10'}"
						/>
						{#if editorFieldErrors.name}
							<p class="mt-1 text-xs text-red-600">{editorFieldErrors.name}</p>
						{/if}
					</div>

					<div class="sm:col-span-4">
						<label for="shipping-sort-order" class="block text-sm font-medium text-slate-800">
							Sort Order
						</label>
						<input
							id="shipping-sort-order"
							name="sort_order"
							type="number"
							min="0"
							step="1"
							bind:value={formValues.sort_order}
							class="mt-1.5 block w-full rounded-lg border px-3 py-2 text-sm tabular-nums text-slate-900 focus:ring-2 focus:outline-none {editorFieldErrors.sort_order
								? 'border-red-300 focus:border-red-500 focus:ring-red-500/15'
								: 'border-slate-300 focus:border-slate-900 focus:ring-slate-900/10'}"
						/>
						{#if editorFieldErrors.sort_order}
							<p class="mt-1 text-xs text-red-600">{editorFieldErrors.sort_order}</p>
						{/if}
					</div>
				</div>

				<div>
					<label for="shipping-description" class="block text-sm font-medium text-slate-800">
						Description
					</label>
					<input
						id="shipping-description"
						name="description"
						type="text"
						maxlength={SHIPPING_OPTION_FIELD_LIMITS.description}
						bind:value={formValues.description}
						placeholder="Optional internal note or delivery zone summary"
						class="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					{#if editorFieldErrors.description}
						<p class="mt-1 text-xs text-red-600">{editorFieldErrors.description}</p>
					{/if}
				</div>

				<!-- Pricing Mode -->
				<div>
					<span class="block text-sm font-medium text-slate-800">Pricing Calculation</span>
					<div class="mt-2 grid grid-cols-3 gap-2">
						{#each [
							{ value: 'subtotal_tiers', label: 'Subtotal Tiers', hint: 'Rate bands by product subtotal' },
							{ value: 'flat', label: 'Flat Rate', hint: 'Single fixed cost' },
							{ value: 'manual', label: 'Manual', hint: 'Editable per order' }
						] as modeOption (modeOption.value)}
							<button
								type="button"
								onclick={() => setPricingMode(modeOption.value as ShippingPricingMode)}
								class="rounded-lg border p-2.5 text-left transition-colors {formValues.pricing_mode ===
								modeOption.value
									? 'border-slate-900 bg-slate-900/5 ring-1 ring-slate-900'
									: 'border-slate-200 bg-white hover:bg-slate-50'}"
							>
								<div class="text-xs font-semibold text-slate-900">{modeOption.label}</div>
								<div class="mt-0.5 text-[11px] text-slate-500">{modeOption.hint}</div>
							</button>
						{/each}
					</div>
				</div>

				{#if formValues.pricing_mode === 'subtotal_tiers'}
					<div class="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
						<div class="mb-3 flex items-center justify-between gap-2">
							<div>
								<h3 class="text-xs font-semibold tracking-wide text-slate-700 uppercase">
									Order Product Subtotal Bands
								</h3>
								<p class="text-xs text-slate-500">
									Leave Max Subtotal blank on the highest band for "and above".
								</p>
							</div>
							<button
								type="button"
								onclick={addTierRow}
								class="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
							>
								+ Add Band
							</button>
						</div>

						<div class="space-y-2">
							{#each formValues.tiers as tier, idx (tier.clientKey)}
								<div class="grid grid-cols-12 items-end gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
									<div class="col-span-6 sm:col-span-3">
										<label
											for={`tier-min-${idx}`}
											class="block text-[11px] font-medium text-slate-600"
										>
											From ($)
										</label>
										<input
											id={`tier-min-${idx}`}
											type="number"
											min="0"
											step="0.01"
											required
											bind:value={tier.min_subtotal}
											class="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 text-xs tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
										/>
									</div>

									<div class="col-span-6 sm:col-span-3">
										<label
											for={`tier-max-${idx}`}
											class="block text-[11px] font-medium text-slate-600"
										>
											To ($)
										</label>
										<input
											id={`tier-max-${idx}`}
											type="number"
											min="0"
											step="0.01"
											placeholder="No limit"
											bind:value={tier.max_subtotal}
											class="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 text-xs tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
										/>
									</div>

									<div class="col-span-6 sm:col-span-3">
										<label
											for={`tier-cost-${idx}`}
											class="block text-[11px] font-medium text-slate-600"
										>
											Shipping ($)
										</label>
										<input
											id={`tier-cost-${idx}`}
											type="number"
											min="0"
											step="0.01"
											required
											bind:value={tier.shipping_cost}
											class="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 text-xs tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
										/>
									</div>

									<div class="col-span-4 flex h-8 items-center sm:col-span-2">
										<label class="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 select-none">
											<input
												type="checkbox"
												disabled={formValues.tax_free}
												bind:checked={tier.tax_inclusive}
												class="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900 disabled:opacity-50"
											/>
											<span>Tax incl.</span>
										</label>
									</div>

									<div class="col-span-2 flex justify-end sm:col-span-1">
										<button
											type="button"
											disabled={formValues.tiers.length <= 1}
											onclick={() => removeTierRow(tier.clientKey)}
											aria-label={`Remove band ${idx + 1}`}
											class="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-35"
										>
											<svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
												<path
													fill-rule="evenodd"
													d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.52.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5zM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4zM8.58 7.72a.75.75 0 00-1.5.06l.3 7.5a.75.75 0 101.5-.06l-.3-7.5zm4.34.06a.75.75 0 10-1.5-.06l-.3 7.5a.75.75 0 101.5.06l.3-7.5z"
													clip-rule="evenodd"
												/>
											</svg>
										</button>
									</div>
								</div>
							{/each}
						</div>

						{#if editorFieldErrors.tiers}
							<p class="mt-2 text-xs text-red-600">{editorFieldErrors.tiers}</p>
						{/if}
					</div>
				{:else}
					<div>
						<label for="shipping-default-cost" class="block text-sm font-medium text-slate-800">
							{formValues.pricing_mode === 'manual' ? 'Initial Default Cost ($)' : 'Flat Shipping Cost ($)'}
						</label>
						<input
							id="shipping-default-cost"
							name="default_cost"
							type="number"
							min="0"
							step="0.01"
							bind:value={formValues.default_cost}
							class="mt-1.5 block w-full max-w-xs rounded-lg border px-3 py-2 text-sm tabular-nums text-slate-900 focus:ring-2 focus:outline-none {editorFieldErrors.default_cost
								? 'border-red-300 focus:border-red-500 focus:ring-red-500/15'
								: 'border-slate-300 focus:border-slate-900 focus:ring-slate-900/10'}"
						/>
						<p class="mt-1 text-xs text-slate-500">
							{formValues.pricing_mode === 'manual'
								? 'Starting value when staff choose this option; they can adjust it directly on each order.'
								: 'Fixed shipping charge applied to every order using this option (0.00 = Free).'}
						</p>
						{#if editorFieldErrors.default_cost}
							<p class="mt-1 text-xs text-red-600">{editorFieldErrors.default_cost}</p>
						{/if}
					</div>
				{/if}

				<div
					class="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 {formValues.pricing_mode ===
					'subtotal_tiers'
						? 'sm:grid-cols-3'
						: 'sm:grid-cols-2'}"
				>
					<label class="flex items-start gap-2.5 text-sm text-slate-800">
						<input
							type="checkbox"
							name="tax_free"
							checked={formValues.tax_free}
							onchange={(e) => {
								formValues.tax_free = e.currentTarget.checked;
								if (e.currentTarget.checked) {
									formValues.tax_inclusive = false;
									formValues.tiers = formValues.tiers.map((t) => ({
										...t,
										tax_inclusive: false
									}));
								}
							}}
							class="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
						/>
						<span>
							<span class="block font-medium">Tax-free shipping</span>
							<span class="block text-xs text-slate-500">Exclude from GST calculation</span>
						</span>
					</label>

					{#if formValues.pricing_mode !== 'subtotal_tiers'}
						<label class="flex items-start gap-2.5 text-sm text-slate-800">
							<input
								type="checkbox"
								name="tax_inclusive"
								disabled={formValues.tax_free}
								checked={formValues.tax_inclusive}
								onchange={(e) => {
									formValues.tax_inclusive = e.currentTarget.checked;
									if (e.currentTarget.checked) {
										formValues.tax_free = false;
									}
								}}
								class="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 disabled:opacity-50"
							/>
							<span>
								<span class="block font-medium">Tax included in price</span>
								<span class="block text-xs text-slate-500">
									Shipping prices already include GST
								</span>
							</span>
						</label>
					{/if}

					<label class="flex items-start gap-2.5 text-sm text-slate-800">
						<input
							type="checkbox"
							name="is_active"
							checked={formValues.is_active}
							onchange={(e) => handleActiveToggle(e.currentTarget.checked)}
							class="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
						/>
						<span>
							<span class="block font-medium">Active</span>
							<span class="block text-xs text-slate-500">Selectable on new orders</span>
						</span>
					</label>

					<label class="flex items-start gap-2.5 text-sm text-slate-800">
						<input
							type="checkbox"
							name="is_default"
							disabled={!formValues.is_active}
							bind:checked={formValues.is_default}
							class="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 disabled:opacity-50"
						/>
						<span>
							<span class="block font-medium">Default option</span>
							<span class="block text-xs text-slate-500">Pre-selected on new orders</span>
						</span>
					</label>
				</div>
				{#if editorFieldErrors.is_active || editorFieldErrors.is_default || editorFieldErrors.tax_inclusive}
					<p class="text-xs text-red-600">
						{editorFieldErrors.tax_inclusive ??
							editorFieldErrors.is_default ??
							editorFieldErrors.is_active}
					</p>
				{/if}

				<div class="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
					<button
						type="button"
						disabled={saving}
						onclick={closeEditorModal}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={saving}
						class="min-h-10 rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
					>
						{saving
							? 'Saving...'
							: editorMode === 'create'
								? 'Create Shipping Option'
								: 'Save Changes'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- Delete Confirmation Modal -->
{#if optionPendingDelete}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close delete confirmation"
			onclick={() => {
				if (!deleting) optionPendingDelete = null;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="delete-shipping-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="delete-shipping-title" class="text-lg font-semibold text-slate-900">
				Delete Shipping Option
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Are you sure you want to delete{' '}
				<span class="font-semibold text-slate-900">{optionPendingDelete.name}</span>? This action
				cannot be undone.
			</p>

			<form
				method="POST"
				action="?/delete"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					deleting = true;
					return async ({ update }) => {
						deleting = false;
						optionPendingDelete = null;
						await update();
					};
				}}
			>
				<input type="hidden" name="optionId" value={optionPendingDelete.id} />
				<button
					type="button"
					disabled={deleting}
					onclick={() => (optionPendingDelete = null)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={deleting}
					class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
				>
					{deleting ? 'Deleting...' : 'Delete'}
				</button>
			</form>
		</div>
	</div>
{/if}
