<script lang="ts">
	import hammer from '$lib/assets/hammer.svg';
	import play from '$lib/assets/play.svg';
	import light from '$lib/assets/light.svg';
	import dark from '$lib/assets/dark.svg';
	import darklight from '$lib/assets/darklight.svg';
	import { settings } from '$lib/states/settings.svelte';
	import { nodes, editNode } from '$lib/states/nodes.svelte';
	import { onMount, untrack } from 'svelte';
	import type { Host } from '$lib/engine/Host.svelte';
	import type { Router } from '$lib/engine/Router.svelte';
	import {
		downloadState,
		handleSaveShortcut,
		loadState,
		loadError,
		resetProject,
		showLoadError,
		stopSimulation
	} from '$lib/engine/saveLoadState.svelte';
	import { newCable } from '$lib/states/cables.svelte';
	import { checkNetForLoops } from '$lib/engine/helpers';
	import { closeAllPopouts } from './Window/popout';
	import { Modal } from 'bootstrap';
	import ScreenshotDialog from './Screenshot/ScreenshotDialog.svelte';
	import AboutSources from './AboutSources.svelte';
	import AboutTips from './AboutTips.svelte';

	let screenshotOpen = $state(false);

	$effect(() => {
		if (settings.mode === 'play') {
			// Nur der Moduswechsel soll diesen Effekt auslösen. Alles Weitere ohne Abhängigkeits-
			// verfolgung: ARP-Tabellen und DHCP ändern sich während der Simulation ständig und
			// würden den Start sonst immer wieder neu anstoßen (Endlosschleife bei DHCP).
			untrack(() => {
				newCable.adding = false;
				newCable.uuids = [];

				emptyARPTables();
				clearCaptureBuffers(); // vor DHCP, damit dessen Pakete im neuen Mitschnitt stehen
				editNode.uuid = '';
				startDhcp();
			});
		}
	});

	/** Beim Start der Simulation: erst alle DHCP-Server zurücksetzen, dann die Clients starten. */
	function startDhcp() {
		const hosts = nodes.filter((n) => n.type === 'notebook' || n.type === 'desktop') as Host[];
		hosts.forEach((h) => h.resetDhcpServer());
		hosts.forEach((h) => h.startDhcpClient());
	}

	function emptyARPTables() {
		for (const node of nodes) {
			if (node.type === 'notebook' || node.type === 'desktop') {
				(node as Host).networkLayer.arpService.emptyTable();
			} else if (node.type === 'router') {
				(node as Router).interfaces.forEach((iface) => {
					iface.networkLayer.arpService.emptyTable();
				});
			}
		}
	}

	/** Mitschnitte (Sniffer) aller Geräte leeren; die Nummerierung beginnt wieder bei 1. */
	function clearCaptureBuffers() {
		for (const node of nodes) {
			if (node.type === 'notebook' || node.type === 'desktop') {
				(node as Host).dataLinkLayer.clearCaptureBuffer();
			} else if (node.type === 'router') {
				(node as Router).interfaces.forEach((iface) => iface.dataLinkLayer.clearCaptureBuffer());
			}
		}
	}

	function clickOpen() {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = '.finn';
		input.onchange = (event) => {
			const file = (event.target as HTMLInputElement).files?.[0];
			if (!file) return;

			const title = `„${file.name}“ konnte nicht geöffnet werden`;
			const reader = new FileReader();
			reader.onload = (e) => {
				try {
					loadState(e.target?.result as string);
				} catch (error) {
					showLoadError(title, error);
				}
			};
			reader.onerror = () =>
				showLoadError(title, new Error(reader.error?.message ?? 'Datei nicht lesbar'));
			reader.readAsText(file);
		};
		input.click();
	}

	// Fehler beim Laden (Datei öffnen, automatische Sicherung) als Dialog anzeigen
	$effect(() => {
		if (!loadError.message) return;
		const element = document.getElementById('loadErrorModal');
		if (!element) return;
		element.addEventListener('hidden.bs.modal', () => (loadError.message = ''), { once: true });
		Modal.getOrCreateInstance(element).show();
	});

	function newProject() {
		resetProject();
	}

	function clickPlay() {
		const loops = checkNetForLoops();
		if (loops === 'loop') {
			Modal.getOrCreateInstance(document.getElementById('loopDetectedModal')!).show();
			return;
		} else if (loops === 'sameRouterTwice') {
			Modal.getOrCreateInstance(document.getElementById('RouterTwiceDetectedModal')!).show();
			return;
		}

		settings.mode = 'play';
	}

	/** Zurück in den Editor: Simulation komplett anhalten und Netz in den Ausgangszustand bringen. */
	function clickEdit() {
		if (settings.mode !== 'play') return;
		closeAllPopouts(); // herausgelöste Fenster gehören zur laufenden Simulation
		stopSimulation(); // setzt settings.mode = 'edit'
	}

	onMount(() => {
		const savedLightMode: 'auto' | 'light' | 'dark' = localStorage.getItem('lightMode') as
			'auto' | 'light' | 'dark';
		if (savedLightMode) {
			settings.lightMode = savedLightMode;
		}
	});

	$effect(() => {
		if (settings.lightMode === 'auto') {
			const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
			settings.theme = prefersDark ? 'dark' : 'light';
		} else {
			settings.theme = settings.lightMode;
		}
		document.documentElement.setAttribute('data-bs-theme', settings.theme);
		localStorage.setItem('lightMode', settings.lightMode);
	});
</script>

<svelte:window onkeydown={handleSaveShortcut} />

{#snippet newIcon()}
	<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" fill="currentColor"
		><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.--><path
			d="M192 64C156.7 64 128 92.7 128 128L128 512C128 547.3 156.7 576 192 576L448 576C483.3 576 512 547.3 512 512L512 234.5C512 217.5 505.3 201.2 493.3 189.2L386.7 82.7C374.7 70.7 358.5 64 341.5 64L192 64zM453.5 240L360 240C346.7 240 336 229.3 336 216L336 122.5L453.5 240z"
		/></svg
	>
{/snippet}

{#snippet openIcon()}
	<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" fill="currentColor"
		><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.--><path
			d="M88 289.6L64.4 360.2L64.4 160C64.4 124.7 93.1 96 128.4 96L267.1 96C280.9 96 294.4 100.5 305.5 108.8L343.9 137.6C349.4 141.8 356.2 144 363.1 144L480.4 144C515.7 144 544.4 172.7 544.4 208L544.4 224L179 224C137.7 224 101 250.4 87.9 289.6zM509.8 512L131 512C98.2 512 75.1 479.9 85.5 448.8L133.5 304.8C140 285.2 158.4 272 179 272L557.8 272C590.6 272 613.7 304.1 603.3 335.2L555.3 479.2C548.8 498.8 530.4 512 509.8 512z"
		/>
	</svg>
{/snippet}

{#snippet saveIcon()}
	<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" fill="currentColor"
		><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.--><path
			d="M160 96C124.7 96 96 124.7 96 160L96 480C96 515.3 124.7 544 160 544L480 544C515.3 544 544 515.3 544 480L544 237.3C544 220.3 537.3 204 525.3 192L448 114.7C436 102.7 419.7 96 402.7 96L160 96zM192 192C192 174.3 206.3 160 224 160L384 160C401.7 160 416 174.3 416 192L416 256C416 273.7 401.7 288 384 288L224 288C206.3 288 192 273.7 192 256L192 192zM320 352C355.3 352 384 380.7 384 416C384 451.3 355.3 480 320 480C284.7 480 256 451.3 256 416C256 380.7 284.7 352 320 352z"
		/>
	</svg>
{/snippet}

{#snippet speedControl(id: string)}
	<label for={id} class="form-label"
		>Geschwindigkeit:
		<code>{settings.speed} %</code>
	</label>
	<input
		type="range"
		class="form-range"
		min="5"
		max="100"
		step="5"
		bind:value={settings.speed}
		{id}
	/>
{/snippet}

{#snippet themeItems()}
	<li>
		<button
			type="button"
			class="btn btn-warning dropdown-item"
			class:active={settings.lightMode === 'light'}
			onclick={() => (settings.lightMode = 'light')}
			><span class="light-icon" style:--light-icon={`url("${light}")`}></span> Light</button
		>
	</li>

	<li>
		<button
			type="button"
			class="btn btn-warning dropdown-item"
			class:active={settings.lightMode === 'dark'}
			onclick={() => (settings.lightMode = 'dark')}
			><span class="dark-icon" style:--dark-icon={`url("${dark}")`}></span> Dark</button
		>
	</li>
	<li>
		<button
			type="button"
			class="btn btn-warning dropdown-item"
			class:active={settings.lightMode === 'auto'}
			onclick={() => (settings.lightMode = 'auto')}
			><span class="darklight-icon" style:--darklight-icon={`url("${darklight}")`}></span> Auto</button
		>
	</li>
{/snippet}

{#snippet cameraIcon()}
	<svg
		viewBox="0 0 24 24"
		aria-hidden="true"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
	>
		<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z" />
		<circle cx="12" cy="13" r="4" />
	</svg>
{/snippet}

{#snippet infoIcon()}
	<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" fill="currentColor"
		><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.--><path
			d="M320 576C461.4 576 576 461.4 576 320C576 178.6 461.4 64 320 64C178.6 64 64 178.6 64 320C64 461.4 178.6 576 320 576zM288 224C288 206.3 302.3 192 320 192C337.7 192 352 206.3 352 224C352 241.7 337.7 256 320 256C302.3 256 288 241.7 288 224zM280 288L328 288C341.3 288 352 298.7 352 312L352 400L360 400C373.3 400 384 410.7 384 424C384 437.3 373.3 448 360 448L280 448C266.7 448 256 437.3 256 424C256 410.7 266.7 400 280 400L304 400L304 336L280 336C266.7 336 256 325.3 256 312C256 298.7 266.7 288 280 288z"
		/></svg
	>
{/snippet}

<nav class="navbar navbar-expand-lg navbar-layout">
	<div class="navbar-controls">
		<!-- ab 750px Breite: einzelne Buttons, darunter im Dropdown „Datei“ -->
		<div class="file-wide btn-group mx-4">
			<button
				type="button"
				class="btn btn-warning"
				data-bs-toggle="modal"
				data-bs-target="#newProjectModal"
			>
				{@render newIcon()}
				Neu
			</button>

			<button onclick={clickOpen} type="button" class="btn btn-warning ms-0 openBtn">
				{@render openIcon()}
				Öffnen
			</button>

			<button
				onclick={downloadState}
				type="button"
				class="btn btn-warning ms-0"
				title="Netz als Datei speichern (Strg+S)"
			>
				{@render saveIcon()}
				Speichern
			</button>
		</div>

		<div class="file-compact dropdown mx-4">
			<button class="btn btn-warning" type="button" data-bs-toggle="dropdown" aria-expanded="false">
				{@render newIcon()}
				Datei
			</button>
			<ul class="dropdown-menu">
				<li>
					<button
						type="button"
						class="btn btn-warning dropdown-item"
						data-bs-toggle="modal"
						data-bs-target="#newProjectModal"
					>
						{@render newIcon()}
						Neu
					</button>
				</li>
				<li>
					<button type="button" class="btn btn-warning dropdown-item" onclick={clickOpen}>
						{@render openIcon()}
						Öffnen
					</button>
				</li>
				<li>
					<button
						type="button"
						class="btn btn-warning dropdown-item"
						title="Netz als Datei speichern (Strg+S)"
						onclick={downloadState}
					>
						{@render saveIcon()}
						Speichern
					</button>
				</li>
			</ul>
		</div>

		<div class="d-flex flex-row btn-group mx-4">
			<button
				onclick={clickEdit}
				class="btn editBtn {settings.mode === 'edit' ? 'btn-secondary' : 'btn-outline-secondary'}"
			>
				<span class="edit-icon" style:--edit-icon={`url("${hammer}")`}></span>Entwurf
			</button>

			<button
				onclick={clickPlay}
				class="btn playBtn {settings.mode === 'play' ? 'btn-primary' : 'btn-outline-primary'}"
			>
				<span class="play-icon" style:--play-icon={`url("${play}")`}></span>Ausführen
			</button>
		</div>

		<!-- ab 850px Breite: Regler direkt, darunter als Button mit Dropdown -->
		<div class="speed-wide d-flex flex-column align-items-center">
			{@render speedControl('rangeSpeed')}
		</div>

		<div class="speed-compact dropdown">
			<button
				class="btn btn-warning"
				type="button"
				data-bs-toggle="dropdown"
				data-bs-auto-close="outside"
				aria-expanded="false"
				aria-label="Geschwindigkeit {settings.speed} %"
				title="Geschwindigkeit"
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
					<path d="M3.5 17a8.5 8.5 0 1 1 17 0" />
					<line x1="12" y1="17" x2="16.5" y2="10.5" />
					<circle cx="12" cy="17" r="1" fill="currentColor" />
				</svg>
				{settings.speed} %
			</button>
			<div class="dropdown-menu speed-menu p-3">
				{@render speedControl('rangeSpeedCompact')}
			</div>
		</div>
	</div>

	<div class="finn mx-5">
		<span class="finnColor">Finn</span>
	</div>

	<!-- ab 1250px Breite: einzelne Buttons, darunter im Menü (navbar-end-compact) -->
	<div class="navbar-end navbar-end-wide me-4 d-flex flex-row gap-2">
		<div class="dropdown">
			<button
				class="btn btn-warning dropdown-toggle py-2"
				type="button"
				data-bs-toggle="dropdown"
				aria-expanded="false"
			>
				<img src={light} alt="Light" /> / <img src={dark} alt="Dark" />
			</button>
			<ul class="dropdown-menu">
				{@render themeItems()}
			</ul>
		</div>

		<button
			type="button"
			class="btn btn-warning"
			title="Bild des Netzwerks erstellen"
			disabled={nodes.length === 0}
			onclick={() => (screenshotOpen = true)}
		>
			{@render cameraIcon()}
			Bild
		</button>

		<button
			data-bs-toggle="modal"
			data-bs-target="#aboutModal"
			type="button"
			class="btn btn-warning"
		>
			{@render infoIcon()}
			Über
		</button>
	</div>

	<div class="navbar-end navbar-end-compact me-4">
		<div class="dropdown">
			<button
				class="btn btn-warning"
				type="button"
				data-bs-toggle="dropdown"
				aria-expanded="false"
				title="Design, Bild und Über"
			>
				<svg
					viewBox="0 0 24 24"
					aria-hidden="true"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
				>
					<line x1="4" y1="6" x2="20" y2="6" />
					<line x1="4" y1="12" x2="20" y2="12" />
					<line x1="4" y1="18" x2="20" y2="18" />
				</svg>
				Menü
			</button>
			<ul class="dropdown-menu dropdown-menu-end">
				<li><h6 class="dropdown-header">Design</h6></li>
				{@render themeItems()}
				<li><hr class="dropdown-divider" /></li>
				<div class="d-flex flex-column align-items-center">
					<button
						type="button"
						class="btn btn-warning d-flex flex-row align-items-center gap-2 m-2"
						title="Bild des Netzwerks erstellen"
						disabled={nodes.length === 0}
						onclick={() => (screenshotOpen = true)}
					>
						{@render cameraIcon()}
						Bild
					</button>

					<button
						type="button"
						class="btn btn-warning d-flex flex-row align-items-center gap-2 m-2"
						data-bs-toggle="modal"
						data-bs-target="#aboutModal"
					>
						{@render infoIcon()}
						Über
					</button>
				</div>
			</ul>
		</div>
	</div>
</nav>

<ScreenshotDialog bind:open={screenshotOpen} />

<div
	class="modal fade"
	id="newProjectModal"
	tabindex="-1"
	aria-labelledby="newProjectModalLabel"
	aria-hidden="true"
>
	<div class="modal-dialog modal-dialog-centered">
		<div class="modal-content">
			<div class="modal-header">
				<h1 class="modal-title fs-5">Aktuelles Projekt löschen?</h1>
				<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
			</div>
			<div class="modal-body">Möchtest du den aktuellen Zustand komplett löschen?</div>
			<div class="modal-footer">
				<button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Abbrechen</button>
				<button type="button" class="btn btn-primary" onclick={newProject} data-bs-dismiss="modal"
					>Ja, neues Projekt starten</button
				>
			</div>
		</div>
	</div>
</div>

<div
	class="modal modal-lg fade"
	id="aboutModal"
	tabindex="-1"
	aria-labelledby="aboutModalLabel"
	aria-hidden="true"
>
	<div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
		<div class="modal-content">
			<div class="modal-header">
				<h1 class="modal-title fs-5">Über <span class="finnColor"><b>Finn</b></span></h1>
				<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
			</div>
			<div class="modal-body">
				<div class="text-center mb-3">
					<!-- <span class="finnColor"><b>Finn</b></span> steht für -->
					<span class="finnColor"><b>F</b></span>REIER
					<span class="finnColor"><b>IN</b></span>TERAKTIVER
					<span class="finnColor"><b>N</b></span>ETZWERKSIMULATOR <br />
				</div>

				<hr />

				Das Tool versucht, die realen Protokolle einerseits
				<u> bestmöglich zu simulieren</u>, macht gleichzeitig aber
				<u>gezielte Vereinfachungen</u>, um das Verständnis zu erleichtern.<br /><br />

				Wenn du einen Fehler gefunden hast oder eine dringend benötigte Funktion vermisst, dann
				melde dich gerne bei mir (entweder per GitHub Issue oder per Mail).

				<hr />

				<h2 class="fs-6 fw-bold mb-2">Bedienung &amp; Tipps</h2>
				<AboutTips />

				<hr />

				<h2 class="fs-6 fw-bold mb-2">Quellen</h2>
				<AboutSources />

				<hr />

				<div class="d-flex flex-row justify-content-evenly">
					<div>
						<span>Quellcode:</span>
						<a href="https://github.com/tools-info-bw-de/finn" target="_blank">GitHub</a>
					</div>

					<div>
						<span>Lizenz:</span>
						<a href="https://github.com/tools-info-bw-de/finn/blob/main/LICENSE" target="_blank"
							>GNU GPL v3.0</a
						>
					</div>
				</div>

				<span class="d-flex justify-content-center mt-3">
					<a href="https://github.com/PhiTux" target="_blank">Marco Kümmel </a>
					&nbsp;(<a
						href="&#x6d;&#x61;&#105;&#108;&#x74;&#x6f;&#58;&#x6d;&#x61;&#114;&#x63;&#x6f;&#46;&#107;&#117;&#101;&#x6d;&#109;&#x65;&#108;&#64;&#98;&#x73;&#x2d;&#x67;&#121;&#109;&#45;&#119;&#103;&#116;&#46;&#x73;&#101;&#109;&#105;&#110;&#97;&#114;&#45;&#x62;&#x77;&#46;&#x64;&#101;"
						>Mail</a
					>)</span
				>
			</div>
			<div class="modal-footer">
				<button type="button" class="btn btn-primary" data-bs-dismiss="modal">Schließen</button>
			</div>
		</div>
	</div>
</div>

<div
	class="modal fade"
	id="loadErrorModal"
	tabindex="-1"
	aria-labelledby="loadErrorModalLabel"
	aria-hidden="true"
>
	<div class="modal-dialog modal-dialog-centered">
		<div class="modal-content">
			<div class="modal-header">
				<h1 class="modal-title fs-5" id="loadErrorModalLabel">{loadError.title}</h1>
				<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
			</div>
			<div class="modal-body">{loadError.message}</div>
			<div class="modal-footer">
				<button type="button" class="btn btn-primary" data-bs-dismiss="modal">Verstanden</button>
			</div>
		</div>
	</div>
</div>

<div
	class="modal fade"
	id="loopDetectedModal"
	tabindex="-1"
	aria-labelledby="loopDetectedModalLabel"
	aria-hidden="true"
>
	<div class="modal-dialog modal-dialog-centered">
		<div class="modal-content">
			<div class="modal-header">
				<h1 class="modal-title fs-5">Loop in Netzwerk erkannt</h1>
				<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
			</div>
			<div class="modal-body">
				Dein Netzwerk enthält einen <b>Loop (Kreis) aus Switches</b>. Das wird von dieser Simulation
				nicht unterstützt! <br /> Korrigiere den Fehler, um die Simulation zu starten.
			</div>
			<div class="modal-footer">
				<button type="button" class="btn btn-primary" data-bs-dismiss="modal">Verstanden</button>
			</div>
		</div>
	</div>
</div>

<div
	class="modal fade"
	id="RouterTwiceDetectedModal"
	tabindex="-1"
	aria-labelledby="RouterTwiceDetectedModalLabel"
	aria-hidden="true"
>
	<div class="modal-dialog modal-dialog-centered">
		<div class="modal-content">
			<div class="modal-header">
				<h1 class="modal-title fs-5">Router zweimal im selben LAN erkannt</h1>
				<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
			</div>
			<div class="modal-body">
				Ein Router wurde zweimal im selben LAN erkannt. Das wird von dieser Simulation nicht
				unterstützt! <br /> Korrigiere den Fehler, um die Simulation zu starten.
			</div>
			<div class="modal-footer">
				<button type="button" class="btn btn-primary" data-bs-dismiss="modal">Verstanden</button>
			</div>
		</div>
	</div>
</div>

<style>
	.modal {
		background-color: rgba(0, 0, 0, 0.1);
		backdrop-filter: blur(3px);
	}

	:global([data-bs-theme='dark'] .editBtn.btn-outline-secondary) {
		color: --var(--bs-secondary);
		filter: brightness(1.5);
	}

	:global([data-bs-theme='dark'] .editBtn.btn-outline-secondary:hover) {
		color: --var(--bs-secondary);
		filter: inherit !important;
	}

	.editBtn.btn-outline-secondary:hover > .edit-icon {
		background-color: white;
	}

	.edit-icon {
		width: 2rem;
		height: 2rem;
		background-color: var(--bs-secondary);
		mask: var(--edit-icon) center / contain no-repeat;
		-webkit-mask: var(--edit-icon) center / contain no-repeat;
	}

	.editBtn.btn-secondary > .edit-icon {
		background-color: white;
	}

	.play-icon {
		width: 2rem;
		height: 2rem;
		mask: var(--play-icon) center / contain no-repeat;
		-webkit-mask: var(--play-icon) center / contain no-repeat;
	}

	.play-icon {
		background-color: #fe5d3a;
	}

	.playBtn {
		border-color: #fe5d3a !important;
		color: #fe5d3a !important;
	}

	.playBtn.btn-primary {
		background-color: #fe5d3a !important;
		color: black !important;
	}

	.playBtn.btn-outline-primary:hover {
		background-color: #fe5d3a;
		color: black !important;
	}

	.playBtn.btn-outline-primary:hover > .play-icon {
		background-color: black !important;
	}

	.playBtn.btn-primary > .play-icon {
		background-color: black;
	}

	:global([data-bs-theme='light'] .playBtn) {
		color: black;
	}

	.openBtn {
		border-right: 1px solid black;
		border-left: 1px solid black;
	}

	.dropdown-menu {
		min-width: 0;
	}

	.dropdown > button {
		display: flex;
		height: inherit !important;
		flex-direction: row !important;
		align-items: center;
		gap: 0.2rem;
	}

	.dropdown-item {
		min-height: 0;
		height: inherit !important;
		display: flex;
		flex-direction: row !important;
		align-items: center;
		gap: 0.5rem;
	}

	:global(.light-icon) {
		background-color: var(--bs-warning);
		mask: var(--light-icon) center / contain no-repeat;
		-webkit-mask: var(--light-icon) center / contain no-repeat;
	}

	:global(.dark-icon) {
		background-color: var(--bs-warning);
		mask: var(--dark-icon) center / contain no-repeat;
		-webkit-mask: var(--dark-icon) center / contain no-repeat;
	}

	:global(.darklight-icon) {
		background-color: var(--bs-warning);
		mask: var(--darklight-icon) center / contain no-repeat;
		-webkit-mask: var(--darklight-icon) center / contain no-repeat;
	}

	:global(.dropdown-item.active > span) {
		background-color: black;
	}

	.dropdown-item.active {
		background-color: var(--bs-warning);
		color: var(--bs-dark);
	}

	.dropdown > button > img,
	.dropdown-item > span {
		width: 1.5rem;
		height: 1.5rem;
	}

	.navbar-layout {
		display: grid;
		grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
		align-items: center;
	}

	.navbar-controls {
		display: flex;
		flex-direction: row;
		justify-content: start;
		min-width: max-content;
	}

	.finn {
		grid-column: 2;
		display: flex;
		align-items: center;
		line-height: 0.8;
		font-size: 3.8rem;
		font-weight: bold;
		color: #3c709e;
		pointer-events: none;
		user-select: none;
	}

	.navbar-end {
		grid-column: 3;
		justify-self: end;
		align-items: center;
	}

	.navbar-end-compact {
		display: none;
	}

	@media (max-width: 1249.98px) {
		.navbar-end-wide {
			display: none !important;
		}

		.navbar-end-compact {
			display: flex;
		}
	}

	.speed-compact,
	.file-compact {
		display: none;
	}

	/* unter 750px: Neu/Öffnen/Speichern im Dropdown „Datei“ */
	@media (max-width: 749.98px) {
		.file-wide {
			display: none !important;
		}

		.file-compact {
			display: block;
		}
	}

	.file-compact .dropdown-item > :global(svg) {
		width: 1.5rem;
		height: 1.5rem;
	}

	/* unter 850px: Geschwindigkeit als Button mit Dropdown */
	@media (max-width: 849.98px) {
		.speed-wide {
			display: none !important;
		}

		.speed-compact {
			display: block;
		}
	}

	.dropdown.speed-compact > button,
	.dropdown.file-compact > button {
		flex-direction: column !important;
		justify-content: center;
		height: 4rem !important;
		min-width: 5rem;
		padding: 0.2rem;
		white-space: nowrap;
	}

	.speed-compact > button > svg,
	.file-compact > button > :global(svg) {
		width: 2rem;
		height: 2rem;
	}

	.speed-menu {
		min-width: 15rem;
		text-align: center;
	}

	/* unter 1050px ist kein Platz mehr für den Schriftzug */
	@media (max-width: 1049.98px) {
		.finn {
			display: none;
		}
	}

	/* Menü-Button so groß wie die übrigen Buttons (Icon über dem Text) */
	.navbar-end-compact .dropdown > button {
		flex-direction: column !important;
		height: 4rem !important;
	}

	.navbar-end-compact .dropdown-item {
		padding-right: 1rem;
	}

	.navbar-end .dropdown-item > :global(svg) {
		width: 1.5rem;
		height: 1.5rem;
	}

	.finn > span {
		margin-left: -0.3rem;
		align-self: flex-end;
		padding: 0;
	}

	.finnColor {
		background: linear-gradient(to bottom, #feb160, #fe171b);
		background-clip: text;
		-webkit-text-fill-color: transparent;
	}

	code {
		padding: 0.2rem 0.4rem;
		box-shadow: inset 0 0 2px 3px rgba(0, 0, 0, 0.05);
		border-radius: 0.4rem;
		font-size: 1rem;
		font-weight: bold;
		background-color: #d6d6d6;
	}

	:global([data-bs-theme='dark'] code) {
		background-color: #363e49;
		color: #f3564b;
	}

	.btn-group button,
	.navbar-end button {
		display: flex;
		flex-direction: column;
		justify-content: center;
		align-items: center;
		min-width: 5rem;
		height: 4rem;
		padding: 0.2rem;
	}

	.btn-group button > svg,
	.navbar-end button > svg {
		width: 2rem;
		height: 2rem;
	}
</style>
