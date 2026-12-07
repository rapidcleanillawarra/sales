<script lang="ts">
	import { tick } from 'svelte';
	import {
		filterAndRankDropdownOptions,
		type SearchableDropdownOption
	} from '#lib/orders/requested-product-meta.ts';

	interface Props {
		label: string;
		placeholder?: string;
		searchPlaceholder?: string;
		value?: string;
		displayValue?: string;
		options?: readonly SearchableDropdownOption[];
		loading?: boolean;
		error?: string | null;
		emptyMessage?: string;
		noMatchMessage?: string;
		allowCustomWhenEmpty?: boolean;
		disabled?: boolean;
		onSelect: (option: SearchableDropdownOption | null) => void;
		onOpen?: () => void;
		onRetry?: () => void;
	}

	let {
		label,
		placeholder = 'Select...',
		searchPlaceholder = 'Search...',
		value = '',
		displayValue = '',
		options = [],
		loading = false,
		error = null,
		emptyMessage = 'No options available.',
		noMatchMessage = 'No matching options found.',
		allowCustomWhenEmpty = false,
		disabled = false,
		onSelect,
		onOpen,
		onRetry
	}: Props = $props();

	let open = $state(false);
	let query = $state('');
	let activeIndex = $state(-1);
	let popoverStyle = $state('');

	let containerEl: HTMLDivElement | undefined = $state();
	let triggerEl: HTMLButtonElement | undefined = $state();
	let popoverEl: HTMLDivElement | undefined = $state();
	let searchInputEl: HTMLInputElement | undefined = $state();

	const hasValue = $derived(value.trim().length > 0 || displayValue.trim().length > 0);
	const resolvedDisplay = $derived((displayValue || value).trim());
	const filtered = $derived(filterAndRankDropdownOptions(options, query, 100));
	const trimmedQuery = $derived(query.trim());
	const showCustomOption = $derived(
		allowCustomWhenEmpty && options.length === 0 && trimmedQuery.length > 0
	);

	function positionPopover() {
		if (!triggerEl || typeof window === 'undefined') return;
		const rect = triggerEl.getBoundingClientRect();
		const viewportPadding = 8;
		const width = Math.min(
			Math.max(rect.width, 260),
			Math.max(200, window.innerWidth - viewportPadding * 2)
		);
		const left = Math.max(
			viewportPadding,
			Math.min(rect.left, window.innerWidth - width - viewportPadding)
		);
		const spaceBelow = window.innerHeight - rect.bottom - 12;
		const spaceAbove = rect.top - 12;

		if (spaceBelow >= 220 || spaceBelow >= spaceAbove) {
			const top = rect.bottom + 4;
			const maxListHeight = Math.max(140, Math.min(260, spaceBelow - 56));
			popoverStyle = `top: ${top}px; left: ${left}px; width: ${width}px; --dropdown-list-max-h: ${maxListHeight}px;`;
		} else {
			const bottom = window.innerHeight - rect.top + 4;
			const maxListHeight = Math.max(140, Math.min(260, spaceAbove - 56));
			popoverStyle = `bottom: ${bottom}px; left: ${left}px; width: ${width}px; --dropdown-list-max-h: ${maxListHeight}px;`;
		}
	}

	async function openDropdown() {
		if (disabled) return;
		open = true;
		query = '';
		activeIndex = filtered.items.length > 0 ? 0 : -1;
		positionPopover();
		onOpen?.();
		await tick();
		positionPopover();
		searchInputEl?.focus();
	}

	function closeDropdown(restoreFocus = false) {
		if (!open) return;
		open = false;
		query = '';
		activeIndex = -1;
		if (restoreFocus) {
			triggerEl?.focus();
		}
	}

	function toggleDropdown() {
		if (open) {
			closeDropdown(false);
		} else {
			void openDropdown();
		}
	}

	function selectOption(option: SearchableDropdownOption) {
		onSelect(option);
		closeDropdown(true);
	}

	function selectCustomValue() {
		const text = trimmedQuery;
		if (!text) return;
		onSelect({ value: text, label: text });
		closeDropdown(true);
	}

	function clearSelection() {
		if (disabled) return;
		onSelect(null);
		closeDropdown(false);
	}

	function handleDocumentClick(e: MouseEvent) {
		if (!open) return;
		const target = e.target as Node;
		if (containerEl?.contains(target) || popoverEl?.contains(target)) {
			return;
		}
		closeDropdown(false);
	}

	function handleSearchKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			closeDropdown(true);
			return;
		}

		const count = filtered.items.length;

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (count > 0) {
				activeIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % count;
			}
			return;
		}

		if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (count > 0) {
				activeIndex = activeIndex <= 0 ? count - 1 : activeIndex - 1;
			}
			return;
		}

		if (e.key === 'Enter') {
			e.preventDefault();
			if (count > 0 && activeIndex >= 0 && filtered.items[activeIndex]) {
				selectOption(filtered.items[activeIndex]);
			} else if (showCustomOption) {
				selectCustomValue();
			}
		}
	}

	$effect(() => {
		if (!open) return;

		const handleReposition = () => positionPopover();
		window.addEventListener('scroll', handleReposition, true);
		window.addEventListener('resize', handleReposition);

		return () => {
			window.removeEventListener('scroll', handleReposition, true);
			window.removeEventListener('resize', handleReposition);
		};
	});

	$effect(() => {
		const count = filtered.items.length;
		if (count === 0) {
			activeIndex = -1;
		} else if (activeIndex < 0 || activeIndex >= count) {
			activeIndex = 0;
		}
	});
</script>

<svelte:document onclick={handleDocumentClick} />

<div
	bind:this={containerEl}
	class="relative flex items-center rounded-lg border bg-white transition-colors {open
		? 'border-green-700 ring-2 ring-green-600/15'
		: 'border-slate-200 hover:border-slate-300'} {disabled ? 'bg-slate-50 opacity-60' : ''}"
>
	<button
		bind:this={triggerEl}
		type="button"
		{disabled}
		onclick={toggleDropdown}
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-label={label}
		title={resolvedDisplay || placeholder}
		class="flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-xs focus:outline-none disabled:cursor-not-allowed {hasValue
			? 'font-medium text-slate-900'
			: 'text-slate-400'}"
	>
		<span class="truncate">{resolvedDisplay || placeholder}</span>
		<svg
			class="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform {open ? 'rotate-180' : ''}"
			viewBox="0 0 20 20"
			fill="currentColor"
			aria-hidden="true"
		>
			<path
				fill-rule="evenodd"
				d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
				clip-rule="evenodd"
			/>
		</svg>
	</button>

	{#if hasValue && !disabled}
		<button
			type="button"
			onclick={clearSelection}
			aria-label={`Clear ${label}`}
			title={`Clear ${label}`}
			class="mr-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-xs font-semibold text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
		>
			&times;
		</button>
	{/if}
</div>

{#if open}
	<div
		bind:this={popoverEl}
		style={popoverStyle}
		class="fixed z-50 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
	>
		<div class="border-b border-slate-100 p-2">
			<div class="relative">
				<span
					class="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-slate-400"
					aria-hidden="true"
				>
					<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-4.35-4.35m1.85-5.15a7 7 0 11-14 0 7 7 0 0114 0z" />
					</svg>
				</span>
				<input
					bind:this={searchInputEl}
					type="text"
					bind:value={query}
					onkeydown={handleSearchKeydown}
					placeholder={searchPlaceholder}
					aria-label={`Search ${label}`}
					class="block w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-2.5 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-green-700 focus:bg-white focus:outline-none"
				/>
			</div>
		</div>

		<div
			role="listbox"
			aria-label={label}
			class="overflow-y-auto"
			style="max-height: var(--dropdown-list-max-h, 240px);"
		>
			{#if loading && options.length === 0}
				<div class="flex items-center gap-2 px-3 py-3 text-xs text-slate-600" role="status">
					<svg class="h-3.5 w-3.5 shrink-0 animate-spin text-green-700" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
					</svg>
					<span>Loading options...</span>
				</div>
			{:else if error}
				<div class="space-y-2 px-3 py-3 text-xs text-red-700" role="alert">
					<p>{error}</p>
					{#if onRetry}
						<button
							type="button"
							onclick={() => onRetry?.()}
							class="inline-flex items-center rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-800 hover:bg-red-100"
						>
							Retry
						</button>
					{/if}
				</div>
			{:else if options.length === 0}
				{#if showCustomOption}
					<button
						type="button"
						role="option"
						aria-selected={false}
						onmousedown={(e) => e.preventDefault()}
						onclick={selectCustomValue}
						class="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-green-800 hover:bg-green-50"
					>
						<span class="truncate">Use &ldquo;{trimmedQuery}&rdquo;</span>
						<span class="shrink-0 text-[10px] text-green-700">Enter</span>
					</button>
				{:else}
					<div class="px-3 py-3 text-xs text-slate-500">{emptyMessage}</div>
				{/if}
			{:else if filtered.items.length === 0}
				<div class="px-3 py-3 text-xs text-slate-500">{noMatchMessage}</div>
			{:else}
				{#each filtered.items as option, idx (option.value)}
					{@const isSelected = option.value === value}
					{@const showSublabel = Boolean(
						option.sublabel &&
							option.sublabel.trim().toLowerCase() !== option.label.trim().toLowerCase()
					)}
					<button
						type="button"
						role="option"
						aria-selected={isSelected}
						onmousedown={(e) => e.preventDefault()}
						onmouseenter={() => (activeIndex = idx)}
						onclick={() => selectOption(option)}
						class="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left transition-colors last:border-b-0 {activeIndex === idx
							? 'bg-green-50'
							: isSelected
								? 'bg-slate-50'
								: 'hover:bg-slate-50'}"
					>
						<div class="min-w-0 flex-1">
							<p class="truncate text-xs font-medium text-slate-900">{option.label}</p>
							{#if showSublabel}
								<p class="truncate font-mono text-[10px] text-slate-500">{option.sublabel}</p>
							{/if}
						</div>
						{#if isSelected}
							<svg
								class="h-3.5 w-3.5 shrink-0 text-green-700"
								viewBox="0 0 20 20"
								fill="currentColor"
								aria-hidden="true"
							>
								<path
									fill-rule="evenodd"
									d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
									clip-rule="evenodd"
								/>
							</svg>
						{/if}
					</button>
				{/each}
			{/if}
		</div>

		{#if filtered.truncated}
			<div class="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
				Showing top {filtered.items.length} of {filtered.totalMatches} matches. Type to narrow results.
			</div>
		{/if}
	</div>
{/if}
