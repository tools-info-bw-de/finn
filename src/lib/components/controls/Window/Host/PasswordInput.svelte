<script lang="ts">
	/**
	 * Passwortfeld mit Auge: Solange der Knopf gedrückt gehalten wird, ist das Passwort lesbar.
	 * Als Bootstrap-`.input-group`, damit der Knopf rechts bündig am Feld sitzt.
	 */
	let {
		value = $bindable(''),
		id,
		placeholder = '',
		ariaLabel = 'Passwort'
	}: { value?: string; id?: string; placeholder?: string; ariaLabel?: string } = $props();

	let visible = $state(false);

	function show() {
		visible = true;
	}

	function hide() {
		visible = false;
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === ' ' || event.key === 'Enter') {
			event.preventDefault();
			show();
		}
	}
</script>

<div class="input-group input-group-sm flex-nowrap">
	<input
		{id}
		bind:value
		class="form-control form-control-sm"
		type={visible ? 'text' : 'password'}
		{placeholder}
		aria-label={ariaLabel}
		spellcheck="false"
		autocomplete="off"
	/>
	<button
		type="button"
		class="btn btn-outline-secondary eyeBtn"
		title="Gedrückt halten, um das Passwort anzuzeigen"
		aria-label="Passwort anzeigen"
		aria-pressed={visible}
		onpointerdown={show}
		onpointerup={hide}
		onpointerleave={hide}
		onpointercancel={hide}
		onkeydown={handleKeydown}
		onkeyup={hide}
		onblur={hide}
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
			{#if visible}
				<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" />
				<circle cx="12" cy="12" r="3" />
			{:else}
				<path
					d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"
				/>
				<line x1="1" y1="1" x2="23" y2="23" />
			{/if}
		</svg>
	</button>
</div>

<style>
	.eyeBtn {
		display: flex;
		align-items: center;
		padding-inline: 0.45rem;
		touch-action: none;
	}

	.eyeBtn svg {
		width: 1rem;
		height: 1rem;
	}
</style>
