<script lang="ts">
	import { untrack } from 'svelte';
	import { navigating } from '$app/state';

	let visible = $state(false);
	let showPill = $state(false);
	let progress = $state(0);

	const isNavigating = $derived(navigating.to !== null);

	$effect(() => {
		let showDelayTimer: ReturnType<typeof setTimeout> | undefined;
		let pillDelayTimer: ReturnType<typeof setTimeout> | undefined;
		let trickleInterval: ReturnType<typeof setInterval> | undefined;
		let hideTimer: ReturnType<typeof setTimeout> | undefined;
		let resetTimer: ReturnType<typeof setTimeout> | undefined;

		if (isNavigating) {
			showDelayTimer = setTimeout(() => {
				visible = true;
				progress = 18;
				trickleInterval = setInterval(() => {
					progress = Math.min(90, progress + Math.max(1, (90 - progress) * 0.15));
				}, 200);
			}, 120);

			pillDelayTimer = setTimeout(() => {
				showPill = true;
			}, 350);
		} else {
			showPill = false;

			if (untrack(() => visible)) {
				progress = 100;
				hideTimer = setTimeout(() => {
					visible = false;
					resetTimer = setTimeout(() => {
						progress = 0;
					}, 200);
				}, 220);
			}
		}

		return () => {
			if (showDelayTimer) clearTimeout(showDelayTimer);
			if (pillDelayTimer) clearTimeout(pillDelayTimer);
			if (trickleInterval) clearInterval(trickleInterval);
			if (hideTimer) clearTimeout(hideTimer);
			if (resetTimer) clearTimeout(resetTimer);
		};
	});
</script>

{#if visible || progress > 0}
	<div
		aria-hidden="true"
		class="pointer-events-none fixed inset-x-0 top-0 z-50 h-[3px] overflow-hidden transition-opacity duration-200 motion-reduce:transition-none print:hidden {visible
			? 'opacity-100'
			: 'opacity-0'}"
	>
		<div
			class="h-full bg-gradient-to-r from-slate-900 via-indigo-600 to-emerald-500 transition-[width] duration-200 ease-out motion-reduce:transition-none"
			style="width: {progress}%"
		></div>
	</div>
{/if}

{#if showPill}
	<div
		role="status"
		aria-live="polite"
		class="pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-slate-200 bg-white/95 px-3.5 py-2 text-xs font-medium text-slate-700 shadow-lg backdrop-blur-xs sm:right-4 sm:left-auto sm:translate-x-0 print:hidden"
	>
		<svg
			class="h-3.5 w-3.5 animate-spin text-indigo-600 motion-reduce:animate-none"
			xmlns="http://www.w3.org/2000/svg"
			fill="none"
			viewBox="0 0 24 24"
			aria-hidden="true"
		>
			<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
			<path
				class="opacity-75"
				fill="currentColor"
				d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z"
			></path>
		</svg>
		<span>Loading...</span>
	</div>
{/if}
