<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import PageLoader from '#lib/components/PageLoader.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<PageLoader />
{@render children()}
