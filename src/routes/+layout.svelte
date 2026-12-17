<script lang="ts">
	import favicon from '$lib/assets/letter-f.png';
	import 'bootstrap';
	import '../app.scss';
	import { onMount } from 'svelte';
	import { preloadAssets } from '$lib/engine/preloadAssets';

	let { children } = $props();

	// Ladeanzeige aus app.html ausblenden, sobald alle Bilder vorgeladen sind
	onMount(() => {
		preloadAssets().then(() => {
			const loader = document.getElementById('app-loader');
			if (!loader) return;
			loader.classList.add('hidden');
			loader.addEventListener('transitionend', () => loader.remove(), { once: true });
			setTimeout(() => loader.remove(), 500);
		});
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Finn</title>
</svelte:head>

{@render children()}
