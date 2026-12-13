<script lang="ts">
	/**
	 * Kopier-Knopf für ein Eingabefeld. Gedacht als letztes Element in einer Bootstrap-
	 * `.input-group`, damit er rechts bündig am Feld sitzt.
	 */
	let { value, small = false }: { value: string | undefined; small?: boolean } = $props();

	let copied = $state(false);
	let resetTimer: ReturnType<typeof setTimeout> | undefined;

	async function copy() {
		if (!value) return;
		try {
			await navigator.clipboard.writeText(value);
			copied = true;
			clearTimeout(resetTimer);
			resetTimer = setTimeout(() => (copied = false), 1200);
		} catch {
			// Zwischenablage nicht verfügbar (z. B. ohne sicheren Kontext) -> still ignorieren
		}
	}
</script>

<button
	type="button"
	class="btn btn-outline-secondary copy-btn"
	class:btn-sm={small}
	title={copied ? 'Kopiert' : 'In die Zwischenablage kopieren'}
	aria-label="In die Zwischenablage kopieren"
	disabled={!value}
	onclick={copy}
>
	{#if copied}
		<!-- Haken -->
		<svg viewBox="0 0 640 640" aria-hidden="true"
			><path
				d="M530.8 134.1C545.1 144.5 548.3 164.5 537.9 178.8L281.9 530.8C276.4 538.4 267.9 543.1 258.5 543.9C249.1 544.7 240 541.2 233.4 534.6L105.4 406.6C92.9 394.1 92.9 373.8 105.4 361.3C117.9 348.8 138.2 348.8 150.7 361.3L252.2 462.8L486.2 141.1C496.6 126.8 516.6 123.6 530.9 134z"
			/></svg
		>
	{:else}
		<!-- Zwei Blätter (kopieren) -->
		<svg viewBox="0 0 640 640" aria-hidden="true"
			><path
				d="M288 64C252.7 64 224 92.7 224 128L224 384C224 419.3 252.7 448 288 448L480 448C515.3 448 544 419.3 544 384L544 183.4C544 166 536.9 149.3 524.3 137.2L466.6 81.8C454.7 70.4 438.8 64 422.3 64L288 64zM160 192C124.7 192 96 220.7 96 256L96 512C96 547.3 124.7 576 160 576L352 576C387.3 576 416 547.3 416 512L416 496L352 496L352 512L160 512L160 256L176 256L176 192L160 192z"
			/></svg
		>
	{/if}
</button>

<style>
	.copy-btn {
		display: flex;
		align-items: center;
		padding-inline: 0.5rem;
	}

	.copy-btn svg {
		width: 1rem;
		height: 1rem;
	}

	.copy-btn svg path {
		fill: currentColor;
	}
</style>
