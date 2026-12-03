<script lang="ts">
	import { invalidate } from '$app/navigation';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	const supabase = $derived(data.supabase);

	$effect(() => {
		if (!supabase) return;

		let lastInvalidatedExpiresAt: number | null | undefined = undefined;

		const {
			data: { subscription }
		} = supabase.auth.onAuthStateChange((_, newSession) => {
			const nextExpiresAt = newSession?.expires_at ?? null;
			const serverExpiresAt = data.session?.expires_at ?? null;
			if (nextExpiresAt !== serverExpiresAt && nextExpiresAt !== lastInvalidatedExpiresAt) {
				lastInvalidatedExpiresAt = nextExpiresAt;
				invalidate('supabase:auth');
			}
		});

		return () => subscription.unsubscribe();
	});
</script>

{@render children()}
