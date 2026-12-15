<script lang="ts">
	/** Hinweis, wenn das Browserfenster zu klein ist (Breite und Höhe unter 550px). */
	import { Modal } from 'bootstrap';
	import { MediaQuery } from 'svelte/reactivity';

	const tooSmall = new MediaQuery('(max-width: 549.98px) and (max-height: 549.98px)', false);

	let element = $state<HTMLDivElement | null>(null);
	let innerWidth = $state(0);
	let innerHeight = $state(0);
	// höchstens einmal pro Seitenaufruf anzeigen, damit es beim Drehen/Größe ändern nicht nervt
	let shown = false;

	$effect(() => {
		if (!element || !tooSmall.current || shown) return;
		shown = true;
		Modal.getOrCreateInstance(element).show();
	});
</script>

<svelte:window bind:innerWidth bind:innerHeight />

<div
	class="modal fade"
	id="smallScreenModal"
	tabindex="-1"
	aria-labelledby="smallScreenModalLabel"
	aria-hidden="true"
	bind:this={element}
>
	<div class="modal-dialog modal-dialog-centered">
		<div class="modal-content">
			<div class="modal-header">
				<h1 class="modal-title fs-5" id="smallScreenModalLabel">Bildschirm zu klein</h1>
				<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
			</div>
			<div class="modal-body">
				<p>
					Dein Browserfenster ist sehr klein! <br />
					Finn wird bei dieser Größe nicht vernünftig funktionieren können.
				</p>
			</div>
			<div class="modal-footer">
				<button type="button" class="btn btn-primary" data-bs-dismiss="modal">Verstanden</button>
			</div>
		</div>
	</div>
</div>
