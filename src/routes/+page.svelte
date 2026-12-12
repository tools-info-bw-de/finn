<script lang="ts">
	import Navbar from '$lib/components/controls/Navbar.svelte';
	import DeviceSelector from '$lib/components/controls/DeviceSelector.svelte';
	import NetworkCanvas from '$lib/components/controls/NetworkCanvas.svelte';
	import { settings } from '$lib/states/settings.svelte';
	import { startAutosave } from '$lib/engine/saveLoadState.svelte';
	import { onMount } from 'svelte';

	// Letztes Netz aus dem localStorage wiederherstellen und danach alle 5 s automatisch speichern
	onMount(startAutosave);
</script>

<div class="page-layout d-flex flex-column vw-100">
	<Navbar />

	<div class="workspace d-flex flex-row flex-fill">
		{#if settings.mode === 'edit'}
			<DeviceSelector />
		{/if}
		<NetworkCanvas />
	</div>
</div>

<style>
	.page-layout {
		overflow: hidden;
		/* dvh: tatsächlich sichtbare Höhe. 100vh ist auf iPad/iPhone größer (ohne eingeblendete
		   Adress-/Werkzeugleisten), unten läge dann ein Teil der Seite außerhalb des Bildschirms. */
		height: 100vh;
		height: 100dvh;
	}

	.workspace {
		position: relative;
		min-height: 0;
		overflow: hidden;
	}

	:global([data-bs-theme='dark'] .form-control) {
		background-color: #1e1e1e;
	}

	:global([data-bs-theme='light'] .form-control, [data-bs-theme='light'] .form-check-input) {
		background-color: #ffffff;
	}

	:global([data-bs-theme='light'] .form-check-input:checked) {
		background-color: var(--bs-primary);
	}
</style>
