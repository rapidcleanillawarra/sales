<script lang="ts">
	import './layout.css';
	import PageLoader from '#lib/components/PageLoader.svelte';
	import ToastContainer from '#lib/components/ToastContainer.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" type="image/png" href="/images/favicon.png" />
	<link rel="apple-touch-icon" href="/images/favicon.png" />
</svelte:head>

<PageLoader />
<ToastContainer />
{@render children()}
