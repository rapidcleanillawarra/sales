<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import { toast, type ToastVariant } from '#lib/toast.svelte.ts';

	const VARIANT_CLASSES: Record<ToastVariant, string> = {
		error: 'border-red-700 bg-red-600 text-white shadow-lg shadow-red-950/20',
		warning: 'border-amber-600 bg-amber-500 text-white shadow-lg shadow-amber-950/20',
		success: 'border-emerald-700 bg-emerald-600 text-white shadow-lg shadow-emerald-950/20',
		info: 'border-slate-800 bg-slate-900 text-white shadow-lg shadow-slate-950/20'
	};
</script>

{#if toast.items.length > 0}
	<div
		aria-label="Notifications"
		class="pointer-events-none fixed top-4 right-4 left-4 z-[70] flex flex-col items-end gap-2.5 sm:left-auto sm:w-full sm:max-w-md print:hidden"
	>
		{#each toast.items as item (item.id)}
			<div
				in:fly={{ y: -12, x: 16, duration: 200 }}
				out:fade={{ duration: 150 }}
				role={item.variant === 'error' ? 'alert' : 'status'}
				aria-live={item.variant === 'error' ? 'assertive' : 'polite'}
				onmouseenter={() => toast.pause(item.id)}
				onmouseleave={() => toast.resume(item.id)}
				onfocusin={() => toast.pause(item.id)}
				onfocusout={() => toast.resume(item.id)}
				class="pointer-events-auto flex w-full items-start gap-3 rounded-xl border px-4 py-3.5 text-sm ring-1 ring-black/10 {VARIANT_CLASSES[
					item.variant
				]}"
			>
				<span class="mt-0.5 shrink-0" aria-hidden="true">
					{#if item.variant === 'error'}
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
						</svg>
					{:else if item.variant === 'warning'}
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
						</svg>
					{:else if item.variant === 'success'}
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
						</svg>
					{:else}
						<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
						</svg>
					{/if}
				</span>

				<div class="min-w-0 flex-1">
					<p class="font-semibold leading-snug">{item.title}</p>
					{#if item.message}
						<p class="mt-0.5 text-xs leading-relaxed text-white/95">{item.message}</p>
					{/if}
					{#if item.details && item.details.length > 0}
						<ul class="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-white/95">
							{#each item.details as detail (detail)}
								<li>{detail}</li>
							{/each}
						</ul>
					{/if}
				</div>

				<button
					type="button"
					onclick={() => toast.dismiss(item.id)}
					aria-label="Dismiss notification"
					class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-white/80 transition-colors hover:bg-white/15 hover:text-white focus:ring-2 focus:ring-white/60 focus:outline-none"
				>
					<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
						<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
					</svg>
				</button>
			</div>
		{/each}
	</div>
{/if}
