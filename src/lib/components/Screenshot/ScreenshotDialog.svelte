<script lang="ts">
	import { fade } from 'svelte/transition';
	import { settings } from '$lib/states/settings.svelte';
	import { canvasToPng, renderNetwork, type ScreenshotOptions } from './renderNetwork';
	import { Modal } from 'bootstrap';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	// Einstellungen bleiben bis zum Neuladen der Seite erhalten; Bilder sind standardmäßig hell
	const options = $state<Omit<ScreenshotOptions, 'mode'>>({
		margin: 30,
		theme: 'light',
		dots: false,
		names: true,
		ips: true,
		services: false,
		scale: 2
	});

	let canvas = $state<HTMLCanvasElement | null>(null);
	let previewUrl = $state('');
	let error = $state('');
	let feedback = $state('');
	let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
	let generation = 0;

	$effect(() => {
		if (!open) return;
		const current: ScreenshotOptions = { ...options, mode: settings.mode };
		// renderNetwork liest das Netz synchron (vor dem ersten await) -> Änderungen zeichnen neu
		const run = ++generation;
		error = '';
		renderNetwork(current)
			.then(async (result) => {
				const blob = await canvasToPng(result);
				if (run !== generation) return;
				if (previewUrl) URL.revokeObjectURL(previewUrl);
				canvas = result;
				previewUrl = URL.createObjectURL(blob);
			})
			.catch((e: Error) => {
				if (run === generation) error = e.message;
			});
	});

	// Bootstrap übernimmt Ein-/Ausblenden (Fade), Escape und Klick auf den Hintergrund
	function attachModal(element: HTMLDivElement) {
		const modal = Modal.getOrCreateInstance(element);
		// Erst nach dem Ausblenden aufräumen, sonst verschwindet die Vorschau mitten im Fade
		const onHidden = () => {
			open = false;
			if (previewUrl) URL.revokeObjectURL(previewUrl);
			previewUrl = '';
			canvas = null;
			feedback = '';
		};
		element.addEventListener('hidden.bs.modal', onHidden);
		$effect(() => {
			if (open) modal.show();
			else modal.hide();
		});
		return () => {
			element.removeEventListener('hidden.bs.modal', onHidden);
			modal.dispose();
		};
	}

	function showFeedback(text: string) {
		feedback = text;
		clearTimeout(feedbackTimer);
		feedbackTimer = setTimeout(() => (feedback = ''), 2500);
	}

	async function copy() {
		if (!canvas) return;
		try {
			// Promise direkt übergeben: Safari verlangt, dass write() noch im Klick-Handler startet
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': canvasToPng(canvas) })]);
			showFeedback('In die Zwischenablage kopiert');
		} catch {
			error = 'Kopieren wird von diesem Browser nicht unterstützt. Bitte das Bild herunterladen.';
		}
	}

	async function download() {
		if (!canvas) return;
		const url = URL.createObjectURL(await canvasToPng(canvas));
		const a = document.createElement('a');
		a.href = url;
		a.download = 'Netzwerk.png';
		a.click();
		URL.revokeObjectURL(url);
		showFeedback('Heruntergeladen');
	}
</script>

<div
	class="modal fade"
	tabindex="-1"
	aria-labelledby="screenshotTitle"
	aria-hidden="true"
	{@attach attachModal}
>
	<div class="modal-dialog modal-xl modal-dialog-centered">
		<div class="modal-content">
			<div class="modal-header">
				<h1 class="modal-title fs-5" id="screenshotTitle">Bild des Netzwerks</h1>
				<button type="button" class="btn-close" aria-label="Schließen" data-bs-dismiss="modal"
				></button>
			</div>
			<div class="modal-body d-flex flex-row gap-4">
				<div class="preview flex-fill">
					{#if previewUrl}
						<img src={previewUrl} alt="Vorschau des Netzwerks" />
					{:else if !error}
						<div class="spinner-border text-secondary" role="status"></div>
					{/if}
				</div>

				<div class="options d-flex flex-column gap-3">
					<div>
						<label for="screenshotMargin" class="form-label mb-1"
							>Rand: <code>{options.margin} px</code></label
						>
						<input
							id="screenshotMargin"
							type="range"
							class="form-range"
							min="0"
							max="200"
							step="5"
							bind:value={options.margin}
						/>
					</div>

					<div>
						<div class="form-label mb-1">Farbschema</div>
						<div class="btn-group w-100" role="group" aria-label="Farbschema">
							<button
								type="button"
								class="btn btn-sm {options.theme === 'light'
									? 'btn-secondary'
									: 'btn-outline-secondary'}"
								onclick={() => (options.theme = 'light')}>Light</button
							>
							<button
								type="button"
								class="btn btn-sm {options.theme === 'dark'
									? 'btn-secondary'
									: 'btn-outline-secondary'}"
								onclick={() => (options.theme = 'dark')}>Dark</button
							>
						</div>
					</div>

					<div>
						<div class="form-label mb-1">Anzeigen</div>
						<div class="form-check">
							<input
								id="screenshotDots"
								class="form-check-input"
								type="checkbox"
								bind:checked={options.dots}
							/>
							<label class="form-check-label" for="screenshotDots">Punkte im Hintergrund</label>
						</div>
						<div class="form-check">
							<input
								id="screenshotNames"
								class="form-check-input"
								type="checkbox"
								bind:checked={options.names}
							/>
							<label class="form-check-label" for="screenshotNames">Namen</label>
						</div>
						<div class="form-check">
							<input
								id="screenshotIps"
								class="form-check-input"
								type="checkbox"
								bind:checked={options.ips}
							/>
							<label class="form-check-label" for="screenshotIps">IP-Adressen</label>
						</div>
						<div class="form-check">
							<input
								id="screenshotServices"
								class="form-check-input"
								type="checkbox"
								bind:checked={options.services}
							/>
							<label class="form-check-label" for="screenshotServices">Dienste (DNS, WWW …)</label>
						</div>
					</div>

					<div>
						<div class="form-label mb-1">Auflösung</div>
						<div class="btn-group w-100" role="group" aria-label="Auflösung">
							{#each [1, 2, 3] as scale (scale)}
								<button
									type="button"
									class="btn btn-sm {options.scale === scale
										? 'btn-secondary'
										: 'btn-outline-secondary'}"
									onclick={() => (options.scale = scale)}>{scale}×</button
								>
							{/each}
						</div>
						{#if canvas}
							<div class="form-text">{canvas.width} × {canvas.height} Pixel</div>
						{/if}
					</div>
				</div>
			</div>
			<div class="modal-footer">
				{#if error}
					<span class="text-danger me-auto">{error}</span>
				{:else if feedback}
					<span class="text-success me-auto" transition:fade={{ duration: 150 }}>✓ {feedback}</span>
				{/if}
				<button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Schließen</button>
				<button type="button" class="btn btn-primary" disabled={!canvas} onclick={copy}
					>Kopieren</button
				>
				<button type="button" class="btn btn-primary" disabled={!canvas} onclick={download}
					>Als PNG herunterladen</button
				>
			</div>
		</div>
	</div>
</div>

<style>
	.modal {
		background-color: rgba(0, 0, 0, 0.1);
		backdrop-filter: blur(3px);
	}

	.preview {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 0;
		height: 60vh;
		padding: 0.75rem;
		border-radius: 0.5rem;
		/* Schachbrett, damit der Bildrand auch bei gleicher Hintergrundfarbe erkennbar ist */
		background: repeating-conic-gradient(#8882 0 25%, transparent 0 50%) 0 0 / 20px 20px;
		border: 1px solid var(--bs-border-color);
	}

	.preview img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
		box-shadow: 0 2px 12px rgba(0, 0, 0, 0.35);
	}

	.options {
		width: 15rem;
		flex-shrink: 0;
	}
</style>
