<script lang="ts">
	import type { Host } from '$lib/engine/Host.svelte';
	import browserImg from '$lib/assets/browser.png';
	import { onOwnerWindow } from '../ownerWindow';
	import browser_error_dns from '$lib/assets/browser_error_dns.jpg';
	import browser_error_connection from '$lib/assets/browser_error_connection.jpg';
	import browser_error_400 from '$lib/assets/browser_error_400.jpg';
	import browser_error_403_405 from '$lib/assets/browser_error_403_405.jpg';
	import browser_error_404 from '$lib/assets/browser_error_404.jpg';
	import warningImg from '$lib/assets/triangle-exclamation.svg';
	import TlsInfo from './TlsInfo.svelte';

	let { host }: { host: Host } = $props();

	// svelte-ignore state_referenced_locally
	const browser = host.webBrowser;

	let frame = $state<HTMLIFrameElement | null>(null);
	// Wird bei jedem neuen Dokument im iframe true, sobald es geladen ist
	let frameReady = $state(false);
	// Bereits ins iframe übertragener Inhalt je Datei (nicht reaktiv)
	let sent: Record<string, string> = {};

	// Neues Dokument -> iframe lädt neu, bisher übertragene Dateien verfallen
	$effect.pre(() => {
		void browser.document;
		frameReady = false;
		sent = {};
	});

	// Fertig geladene Dateien nacheinander in die Seite einsetzen. Bilder auch schon teilweise,
	// solange sie noch übertragen werden (der Browser zeigt sie bis zur Abbruchstelle an).
	$effect(() => {
		if (!frameReady || !frame?.contentWindow) return;
		for (const resource of browser.resources) {
			const partialImage = resource.kind === 'image' && resource.status === 'loading';
			if (resource.status !== 'done' && !partialImage) continue;
			if (!resource.content || sent[resource.id] === resource.content) continue;
			sent[resource.id] = resource.content;
			frame.contentWindow.postMessage(
				{
					type: 'finn-resource',
					id: resource.id,
					kind: resource.kind,
					content: resource.content
				},
				'*'
			);
		}
	});

	// Schloss-Symbol: Infos zur Verbindung der angezeigten (bzw. abgelehnten) Seite
	let showTlsInfo = $state(false);
	let currentHostname = $derived.by(() => {
		const address = browser.pageUrl ?? browser.tlsWarning?.url;
		if (!address) return null;
		try {
			return new URL(address).hostname;
		} catch {
			return null;
		}
	});
	let tlsSession = $derived(currentHostname ? browser.tlsSessions[currentHostname] : undefined);
	let lockState = $derived<'secure' | 'insecure' | 'plain'>(
		browser.tlsWarning || tlsSession?.accepted ? 'insecure' : tlsSession ? 'secure' : 'plain'
	);

	function submit(event: SubmitEvent) {
		event.preventDefault();
		void browser.navigate(browser.url);
	}

	// Nachrichten der Seite: Klick auf einen Link, Strg+Mausrad
	function handleMessage(event: MessageEvent) {
		if (!frame || event.source !== frame.contentWindow) return;
		const data = event.data as {
			type?: string;
			href?: unknown;
			deltaY?: unknown;
			deltaMode?: unknown;
		};
		// Strg+Mausrad in der Seite: als Rad-Ereignis am iframe nachbilden -> zoomt das Fenster
		if (data?.type === 'finn-zoom' && typeof data.deltaY === 'number') {
			const view = frame.ownerDocument.defaultView ?? window;
			frame.dispatchEvent(
				new view.WheelEvent('wheel', {
					deltaY: data.deltaY,
					deltaMode: typeof data.deltaMode === 'number' ? data.deltaMode : 0,
					ctrlKey: true,
					bubbles: true,
					cancelable: true
				})
			);
			return;
		}
		if (data?.type !== 'finn-navigate' || typeof data.href !== 'string') return;
		void browser.navigate(data.href, browser.pageUrl ?? undefined);
	}

	// Klicks in das iframe erreichen die umgebende App nicht. Beim Klick verliert aber das Hauptfenster
	// den Fokus an das iframe -> dann den Klick nachbilden: pointerdown holt das Window nach vorne,
	// click schließt z. B. das geöffnete Startmenü.
	function handleWindowBlur() {
		setTimeout(() => {
			if (frame && frame.ownerDocument.activeElement === frame) {
				frame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
				frame.dispatchEvent(new MouseEvent('click', { bubbles: true }));
			}
		});
	}
</script>

<!-- Listener am Fenster, in dem der Browser liegt (auch bei herausgelösten Fenstern) -->
<div
	class="background flex-fill d-flex flex-column"
	{@attach onOwnerWindow('message', handleMessage)}
	{@attach onOwnerWindow('blur', handleWindowBlur)}
>
	<form class="d-flex flex-row gap-2 p-2" onsubmit={submit}>
		<button
			type="button"
			class="btn btn-sm lockBtn {lockState}"
			title={lockState === 'secure'
				? 'Verbindung ist sicher – Details anzeigen'
				: lockState === 'insecure'
					? 'Verbindung ist nicht sicher – Details anzeigen'
					: 'Keine verschlüsselte Verbindung – Details anzeigen'}
			aria-label="Verbindungsinformationen"
			aria-expanded={showTlsInfo}
			onclick={() => (showTlsInfo = !showTlsInfo)}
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
				<rect x="4" y="11" width="16" height="10" rx="2" />
				{#if lockState === 'secure'}
					<path d="M8 11V7a4 4 0 0 1 8 0v4" />
				{:else}
					<path d="M8 11V7a4 4 0 0 1 7.5-1.9" />
				{/if}
				{#if lockState === 'insecure'}
					<line x1="3" y1="3" x2="21" y2="21" />
				{/if}
			</svg>
		</button>
		<input
			type="text"
			class="form-control form-control-sm"
			bind:value={browser.url}
			placeholder="http://"
			aria-label="URL"
			spellcheck="false"
			autocomplete="off"
		/>
		{#if browser.loading}
			<!-- Enter im Adressfeld startet auch während des Ladens einen neuen Aufruf -->
			<button
				class="d-flex flex-row align-items-center btn btn-outline-danger btn-sm"
				type="button"
				title="Laden abbrechen"
				onclick={() => browser.stop()}
			>
				<div class="spinner-border spinner-border-sm me-2" aria-hidden="true"></div>
				Abbrechen
			</button>
		{:else}
			<button class="d-flex flex-row align-items-center btn btn-primary btn-sm" type="submit">
				Start
			</button>
		{/if}
	</form>

	<div class="page flex-fill">
		{#if browser.error}
			<div class="error h-100 d-flex flex-column align-items-center justify-content-center">
				<div class="fw-bold">{browser.error.title}</div>
				{#if browser.error.type !== 'tls'}
					<div class="small text-muted">{browser.error.detail}</div>
				{/if}
				{#if browser.error.type === 'tls'}
					<img src={warningImg} alt="Warnung" class="warningImg mb-2" draggable="false" />
					<ul class="problems small text-start mt-2">
						{#each browser.tlsWarning?.problems ?? [] as problem (problem)}
							<li>{problem}</li>
						{/each}
					</ul>
					<div class="d-flex flex-row gap-2">
						<button
							type="button"
							class="btn btn-sm btn-outline-secondary"
							onclick={() => (showTlsInfo = true)}>Details anzeigen</button
						>
						{#if browser.tlsWarning}
							<button
								type="button"
								class="btn btn-sm btn-outline-danger"
								onclick={() => browser.acceptRiskAndContinue()}
								>Risiko akzeptieren und fortfahren</button
							>
						{/if}
					</div>
				{:else if browser.error.type === 'dns'}
					<img src={browser_error_dns} alt="DNS-Fehler" class="errorImg mt-2" draggable="false" />
				{:else if browser.error.type === 'connection'}
					<img
						src={browser_error_connection}
						alt="Verbindungsfehler"
						class="errorImg mt-2"
						draggable="false"
					/>
				{:else if browser.error.type === '400'}
					<img
						src={browser_error_400}
						alt="400 Bad Request"
						class="errorImg mt-2"
						draggable="false"
					/>
				{:else if browser.error.type === '403' || browser.error.type === '405'}
					<img
						src={browser_error_403_405}
						alt="403 Forbidden"
						class="errorImg mt-2"
						draggable="false"
					/>
				{:else if browser.error.type === '404'}
					<img
						src={browser_error_404}
						alt="404 Not Found"
						class="errorImg mt-2"
						draggable="false"
					/>
				{/if}
			</div>
		{:else if browser.document !== null}
			<iframe
				bind:this={frame}
				title="Webseite"
				sandbox="allow-scripts"
				srcdoc={browser.document}
				onload={() => (frameReady = true)}
			></iframe>
		{:else}
			<div class="d-flex flex-column align-items-center justify-content-center pt-3">
				FireKitten - der Browser, der schnurrt!<br />
				<img src={browserImg} alt="Kätzchen mit Ball" class="browserImg mb-2" draggable="false" />
			</div>
		{/if}
	</div>

	{#if showTlsInfo}
		<TlsInfo
			{browser}
			session={tlsSession}
			hostId={host.uuid}
			onclose={() => (showTlsInfo = false)}
		/>
	{/if}

	{#if browser.loading && browser.currentRequest}
		<div class="statusBar small text-muted px-2">
			{#if browser.loading && browser.currentRequest}
				Lade {browser.currentRequest} …
			{/if}
		</div>
	{/if}
</div>

<style>
	.browserImg {
		width: 180px;
		object-fit: contain;
		user-select: none;
		-webkit-user-drag: none;
	}

	.errorImg {
		width: 250px;
		object-fit: contain;
		user-select: none;
		-webkit-user-drag: none;
	}

	.background {
		min-height: 0;
		background-color: var(--bs-body-bg);
		position: relative;
	}

	.lockBtn {
		display: flex;
		align-items: center;
		padding: 0 0.35rem;
		border: 1px solid transparent;
	}

	.lockBtn svg {
		width: 1.1rem;
		height: 1.1rem;
	}

	.lockBtn.secure {
		color: #2f9e44;
	}

	.lockBtn.insecure {
		color: #e03131;
	}

	.lockBtn.plain {
		color: var(--bs-secondary-color);
	}

	.lockBtn:hover {
		border-color: #45475a;
	}

	.warningImg {
		width: 3rem;
		height: 3rem;
	}

	.problems {
		max-width: 90%;
		color: #343a40;
	}

	.page {
		min-height: 0;
		background-color: #fff;
		color: #11111b;
		position: relative;
	}

	iframe {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border: none;
		background-color: #fff;
	}

	.error .text-muted {
		color: #6c757d !important;
	}

	.statusBar {
		min-height: 1.4rem;
		line-height: 1.4rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		border-top: 1px solid #45475a;
	}
</style>
