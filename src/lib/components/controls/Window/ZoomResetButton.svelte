<script lang="ts">
	/** Zeigt die Zoomstufe eines Fensters an (nur ≠ 100 %); ein Klick setzt auf 100 % zurück. */
	let { zoom, onreset }: { zoom: number; onreset: () => void } = $props();
</script>

{#if Math.abs(zoom - 1) > 0.001}
	<button
		type="button"
		class="zoom-reset"
		title="Zoom zurücksetzen (100 %) – zoomen mit Strg + Mausrad"
		aria-label="Zoom {Math.round(zoom * 100)} %, zurücksetzen auf 100 %"
		onclick={(event) => {
			event.stopPropagation();
			onreset();
		}}
	>
		<svg
			viewBox="0 0 24 24"
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
		>
			<circle cx="11" cy="11" r="7" />
			<line x1="21" y1="21" x2="16" y2="16" />
		</svg>
		{Math.round(zoom * 100)} %
	</button>
{/if}

<style>
	.zoom-reset {
		background: transparent;
		border: 1px solid #89b4fa88;
		border-radius: 4px;
		color: inherit;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 3px;
		height: 22px;
		padding: 0 5px;
		font-size: 12px;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.zoom-reset svg {
		width: 12px;
		height: 12px;
	}

	.zoom-reset:hover {
		background: #89b4fa55;
	}
</style>
