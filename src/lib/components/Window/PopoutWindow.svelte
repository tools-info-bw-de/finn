<script lang="ts">
	/** Inhalt eines herausgelösten Fensters (eigenes Browserfenster), siehe popout.ts */
	import type { WindowData } from '$lib/engine/types';
	import WindowTitle from './WindowTitle.svelte';
	import WindowContent from './WindowContent.svelte';
	import { returnPopout } from './popout';
	import { windowTitle } from './windowTitle';
	import ZoomResetButton from './ZoomResetButton.svelte';
	import { ctrlWheelZoom } from './windowZoom';
	import { handleSaveShortcut } from '$lib/engine/saveLoadState.svelte';

	let { win }: { win: WindowData } = $props();

	let root = $state<HTMLDivElement | null>(null);

	// Titel des Browserfensters aktuell halten (z. B. wenn sich die IP ändert)
	$effect(() => {
		const title = windowTitle(win);
		if (root) root.ownerDocument.title = `${title} – finn`;
	});

	// Strg+S speichert auch im eigenen Browserfenster das Netz (statt „Seite speichern“)
	$effect(() => {
		const popoutWindow = root?.ownerDocument.defaultView;
		if (!popoutWindow) return;
		popoutWindow.addEventListener('keydown', handleSaveShortcut);
		return () => popoutWindow.removeEventListener('keydown', handleSaveShortcut);
	});
</script>

<!-- Strg+Mausrad zoomt nur den Inhalt (der Browser-Zoom gälte sonst für die ganze finn-Seite) -->
<div
	class="popout d-flex flex-column"
	bind:this={root}
	{@attach ctrlWheelZoom(
		() => win.zoom ?? 1,
		(value) => (win.zoom = value)
	)}
>
	<div class="popout-header">
		<WindowTitle
			nodeUuid={win.nodeUuid}
			isSniffer={win.isSniffer}
			sniffedNode={win.sniffedNode}
			bind:snifferView={win.snifferView}
		/>
		<div class="d-flex flex-row align-items-center gap-1">
			<ZoomResetButton zoom={win.zoom ?? 1} onreset={() => (win.zoom = 1)} />
			<button
				type="button"
				class="return-btn"
				title="Zurück ins Hauptfenster"
				aria-label="Zurück ins Hauptfenster"
				onclick={() => returnPopout(win.nodeUuid)}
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
					<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
					<line x1="21" y1="3" x2="10" y2="14" />
					<polyline points="10 8 10 14 16 14" />
				</svg>
			</button>
		</div>
	</div>
	<div class="popout-content" style:zoom={win.zoom ?? 1}>
		<WindowContent
			nodeUuid={win.nodeUuid}
			isSniffer={win.isSniffer}
			sniffedNode={win.sniffedNode}
			snifferView={win.snifferView}
		/>
	</div>
</div>

<style>
	.popout {
		height: 100%;
		color: var(--bs-body-color);
		background-color: var(--bs-body-bg);
	}

	.popout-header {
		padding: 4px 12px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		border-bottom: 1px solid #45475a;
		flex-shrink: 0;
	}

	:global([data-bs-theme='dark']) .popout-header {
		background: #313244;
		color: #cdd6f4;
	}

	:global([data-bs-theme='light']) .popout-header {
		background: #d2d3d4;
	}

	/* wie .window-content im normalen Fenster */
	.popout-content {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}

	.return-btn {
		background: transparent;
		border: none;
		color: inherit;
		cursor: pointer;
		padding: 0;
		border-radius: 4px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
	}

	.return-btn:hover {
		background: #89b4fa55;
	}

	.return-btn svg {
		width: 16px;
		height: 16px;
	}
</style>
