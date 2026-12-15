<script lang="ts">
	import type {
		OrderFooterActionTone,
		OrderFooterPrimaryAction,
		OrderFooterPrimaryIcon,
		OrderFooterSecondaryAction
	} from '#lib/orders/footer-actions.ts';

	interface Props {
		primaryAction?: OrderFooterPrimaryAction | null;
		secondaryActions?: readonly OrderFooterSecondaryAction[];
		menuLabel?: string;
	}

	let {
		primaryAction = null,
		secondaryActions = [],
		menuLabel = 'Actions'
	}: Props = $props();

	let menuOpen = $state(false);
	let containerEl: HTMLDivElement | undefined = $state();

	const hasPrimary = $derived(Boolean(primaryAction));
	const hasSecondary = $derived(secondaryActions.length > 0);

	$effect(() => {
		if (secondaryActions.length === 0) {
			menuOpen = false;
		}
	});

	function handleDocumentClick(e: MouseEvent) {
		if (menuOpen && containerEl && !containerEl.contains(e.target as Node)) {
			menuOpen = false;
		}
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && menuOpen) {
			e.stopPropagation();
			menuOpen = false;
		}
	}

	function primaryToneClasses(tone: OrderFooterActionTone = 'green'): string {
		switch (tone) {
			case 'emerald':
				return 'bg-emerald-700 text-white hover:bg-emerald-800';
			case 'indigo':
				return 'bg-indigo-600 text-white hover:bg-indigo-700';
			case 'sky':
				return 'bg-sky-600 text-white hover:bg-sky-700';
			case 'amber':
				return 'bg-amber-600 text-white hover:bg-amber-700';
			case 'danger':
				return 'bg-red-600 text-white hover:bg-red-700';
			case 'slate':
				return 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50';
			case 'green':
			default:
				return 'bg-green-700 text-white hover:bg-green-800';
		}
	}

	function chevronDividerClasses(tone: OrderFooterActionTone = 'green'): string {
		return tone === 'slate' ? 'border-l border-slate-300' : 'border-l border-white/25';
	}

	function secondaryToneClasses(tone: OrderFooterSecondaryAction['tone'] = 'default'): string {
		switch (tone) {
			case 'danger':
				return 'text-red-700 hover:bg-red-50';
			case 'warning':
				return 'text-amber-800 hover:bg-amber-50';
			default:
				return 'text-slate-700 hover:bg-slate-50';
		}
	}

	function handlePrimaryClick() {
		if (!primaryAction || primaryAction.disabled || primaryAction.loading) return;
		menuOpen = false;
		if (!primaryAction.submitIntent) {
			primaryAction.onClick?.();
		}
	}

	function handleSecondaryClick(item: OrderFooterSecondaryAction) {
		if (item.disabled) return;
		menuOpen = false;
		item.onClick();
	}

	function resolvedIcon(action: OrderFooterPrimaryAction): OrderFooterPrimaryIcon {
		return action.icon ?? 'check';
	}
</script>

{#snippet primaryIconSvg(icon: OrderFooterPrimaryIcon)}
	{#if icon === 'send'}
		<svg class="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75"
			/>
		</svg>
	{:else if icon === 'review'}
		<svg class="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25Z"
			/>
		</svg>
	{:else if icon === 'reopen' || icon === 'refresh'}
		<svg class="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
			/>
		</svg>
	{:else}
		<svg class="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
			<path
				fill-rule="evenodd"
				d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12Zm13.36-1.814a.75.75 0 1 0-1.22-.872l-3.236 4.53L9.53 12.22a.75.75 0 0 0-1.06 1.06l2.25 2.25a.75.75 0 0 0 1.14-.094l3.75-5.25Z"
				clip-rule="evenodd"
			/>
		</svg>
	{/if}
{/snippet}

<svelte:document onclick={handleDocumentClick} />
<svelte:window onkeydown={handleWindowKeydown} />

{#if hasPrimary || hasSecondary}
	<div bind:this={containerEl} class="relative inline-flex max-w-full min-w-0 items-stretch">
		{#if primaryAction && hasSecondary}
			{@const tone = primaryAction.tone ?? 'green'}
			{@const isDisabled = Boolean(primaryAction.disabled || primaryAction.loading)}
			<div class="inline-flex max-w-full min-w-0 items-stretch rounded-xl shadow-xs">
				<button
					type={primaryAction.submitIntent ? 'submit' : 'button'}
					data-submit-intent={primaryAction.submitIntent}
					formnovalidate={primaryAction.formNoValidate ? true : undefined}
					disabled={isDisabled}
					title={primaryAction.title}
					onclick={handlePrimaryClick}
					class="inline-flex min-h-10.5 min-w-0 items-center justify-center gap-2 rounded-l-xl px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 {primaryToneClasses(tone)}"
				>
					{#if primaryAction.loading}
						<svg class="h-4 w-4 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
							<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
							<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
						</svg>
						<span class="truncate">{primaryAction.loadingLabel ?? primaryAction.label}</span>
					{:else}
						{@render primaryIconSvg(resolvedIcon(primaryAction))}
						<span class="truncate">{primaryAction.label}</span>
					{/if}
				</button>
				<button
					type="button"
					aria-haspopup="menu"
					aria-expanded={menuOpen}
					aria-label="More order actions"
					title="More order actions"
					onclick={() => (menuOpen = !menuOpen)}
					class="inline-flex min-h-10.5 shrink-0 items-center justify-center rounded-r-xl px-2.5 py-2 transition-colors {chevronDividerClasses(tone)} {primaryToneClasses(tone)}"
				>
					<svg
						class="h-4 w-4 transition-transform {menuOpen ? 'rotate-180' : ''}"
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
			</div>
		{:else if primaryAction}
			{@const tone = primaryAction.tone ?? 'green'}
			{@const isDisabled = Boolean(primaryAction.disabled || primaryAction.loading)}
			<button
				type={primaryAction.submitIntent ? 'submit' : 'button'}
				data-submit-intent={primaryAction.submitIntent}
				formnovalidate={primaryAction.formNoValidate ? true : undefined}
				disabled={isDisabled}
				title={primaryAction.title}
				onclick={handlePrimaryClick}
				class="inline-flex min-h-10.5 max-w-full min-w-0 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold shadow-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 {primaryToneClasses(tone)}"
			>
				{#if primaryAction.loading}
					<svg class="h-4 w-4 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
						<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
						<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path>
					</svg>
					<span class="truncate">{primaryAction.loadingLabel ?? primaryAction.label}</span>
				{:else}
					{@render primaryIconSvg(resolvedIcon(primaryAction))}
					<span class="truncate">{primaryAction.label}</span>
				{/if}
			</button>
		{:else if hasSecondary}
			<button
				type="button"
				aria-haspopup="menu"
				aria-expanded={menuOpen}
				onclick={() => (menuOpen = !menuOpen)}
				class="inline-flex min-h-10.5 max-w-full min-w-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
			>
				<span class="truncate">{menuLabel}</span>
				<svg
					class="h-4 w-4 shrink-0 text-slate-500 transition-transform {menuOpen ? 'rotate-180' : ''}"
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
		{/if}

		{#if menuOpen && hasSecondary}
			<div
				role="menu"
				aria-label="Optional order actions"
				class="absolute right-0 bottom-full z-50 mb-2.5 min-w-[200px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl ring-1 ring-slate-900/5"
			>
				{#each secondaryActions as item, idx (item.id)}
					{#if item.dividerBefore && idx > 0}
						<div class="my-1 border-t border-slate-100" role="separator"></div>
					{/if}
					<button
						type="button"
						role="menuitem"
						disabled={item.disabled}
						title={item.title}
						onclick={() => handleSecondaryClick(item)}
						class="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 {secondaryToneClasses(item.tone)}"
					>
						<span>{item.label}</span>
					</button>
				{/each}
			</div>
		{/if}
	</div>
{/if}
