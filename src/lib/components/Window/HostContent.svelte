<script lang="ts">
	import type { Host } from '$lib/engine/Host.svelte';
	import Terminal from './Host/Terminal.svelte';
	import terminal from '$lib/assets/terminal.png';
	import SimpleClient from './Host/SimpleClient.svelte';
	import dns from '$lib/assets/dns.png';
	import echo from '$lib/assets/echo.png';
	import simpleClient from '$lib/assets/simple-client.png';
	import browser from '$lib/assets/browser.png';
	import webserverImg from '$lib/assets/webserver.png';
	import editor from '$lib/assets/editor.png';
	import emailServerImg from '$lib/assets/email-server.png';
	import emailClientImg from '$lib/assets/email-client.png';
	import { fade, fly, scale } from 'svelte/transition';
	import type { AppType } from '$lib/engine/types';
	import HostAppDock from './Host/HostAppDock.svelte';
	import { onOwnerWindow } from './ownerWindow';
	import DNS from './Host/DNS.svelte';
	import EchoServer from './Host/EchoServer.svelte';
	import WebServer from './Host/WebServer.svelte';
	import WebBrowser from './Host/WebBrowser.svelte';
	import Editor from './Host/Editor.svelte';
	import EmailServer from './Host/EmailServer.svelte';
	import EmailClient from './Host/EmailClient.svelte';

	let { host }: { host: Host } = $props();

	let subMenuOpen = $state(0);
	let startMenuOpen = $state(false);

	function windowClick(event: MouseEvent) {
		if (startMenuOpen) {
			const target = event.target as HTMLElement;
			if (!target.closest('.dropup')) {
				closeMenus();
			}
		}
	}

	// true while one app replaces another, so the old window disappears without animation
	let switchingApp = $state(false);

	function openApp(appType: AppType) {
		closeMenus();

		if (host.currentApp === appType) return;

		switchingApp = true;
		host.openApp(appType);
	}

	function closeMenus() {
		subMenuOpen = 0;
		startMenuOpen = false;
	}

	// Rückfrage vor dem Löschen: was mit der App verloren geht
	const APP_NAMES: Record<AppType, string> = {
		terminal: 'Terminal',
		dns: 'DNS',
		'echo-server': 'Echo-Server',
		'simple-client': 'Simple Client',
		'web-server': 'Webserver',
		'web-browser': 'Webbrowser',
		editor: 'Editor',
		'email-server': 'E-Mail-Server',
		'email-client': 'E-Mail'
	};
	const CLOSE_CONSEQUENCES: Record<AppType, string> = {
		terminal:
			'Bildschirminhalt und Befehlsverlauf gehen verloren, ein laufender Befehl wird abgebrochen.',
		dns: 'Alle DNS-Einträge werden gelöscht. Der DNS-Server beantwortet danach keine Anfragen mehr.',
		'echo-server':
			'Der Server wird beendet, offene Verbindungen werden getrennt und das Log wird gelöscht.',
		'simple-client': 'Die Verbindung wird getrennt und das Log wird gelöscht.',
		'web-server':
			'Der Server wird beendet. Virtuelle Hosts, das HTTPS-Zertifikat und das Verzeichnis /var/www/html mit allen Webseiten werden gelöscht.',
		'web-browser':
			'Die angezeigte Seite, akzeptierte Zertifikatswarnungen und zwischengespeicherte Daten werden gelöscht.',
		editor: 'Nicht gespeicherte Änderungen gehen verloren. Gespeicherte Dateien bleiben erhalten.',
		'email-server':
			'Der Server wird beendet. Die Domain und alle Konten mit ihren Postfächern werden gelöscht.',
		'email-client': 'Das Konto sowie Posteingang und gesendete E-Mails werden gelöscht.'
	};

	let confirmClose = $state(false);

	// Rückfrage gehört zur gerade offenen App
	$effect(() => {
		void host.currentApp;
		confirmClose = false;
	});

	function focusOnMount(element: HTMLElement) {
		element.focus();
	}

	// Call to close the current app; its window plays the out animation
	export function closeApp() {
		if (host.currentApp === '') return;

		switchingApp = false;
		host.closeCurrentApp();
	}
</script>

{#snippet appTitle(title: string, imgSrc: string)}
	<div class="appTitle d-flex flex-row justify-content-between align-items-center">
		<div>
			<img src={imgSrc} alt={title} />
			{title}
		</div>
		<button
			class="close-btn"
			aria-label="Close"
			title="App löschen"
			onclick={(e) => {
				e.stopPropagation();
				confirmClose = true;
			}}><div class="trash-img"></div></button
		>
	</div>
{/snippet}

<div
	class="d-flex flex-column h-100 window-background"
	{@attach onOwnerWindow('click', windowClick)}
>
	<div class="windowArea">
		{#key host.currentApp}
			<div
				class="window"
				in:scale={{ start: 0.9, duration: 300 }}
				out:scale={{ start: 0.9, duration: switchingApp ? 0 : 400 }}
			>
				{#if host.currentApp === 'terminal'}
					{@render appTitle('Terminal', terminal)}
					<Terminal {host} />
				{:else if host.currentApp === 'dns'}
					{@render appTitle('DNS', dns)}
					<DNS {host} />
				{:else if host.currentApp === 'echo-server'}
					{@render appTitle('Echo-Server', echo)}
					<EchoServer {host} />
				{:else if host.currentApp === 'simple-client'}
					{@render appTitle('Simple Client', simpleClient)}
					<SimpleClient {host} />
				{:else if host.currentApp === 'web-server'}
					{@render appTitle('Webserver', webserverImg)}
					<WebServer {host} />
				{:else if host.currentApp === 'web-browser'}
					{@render appTitle('Webbrowser', browser)}
					<WebBrowser {host} />
				{:else if host.currentApp === 'editor'}
					{@render appTitle('Editor', editor)}
					<Editor {host} />
				{:else if host.currentApp === 'email-server'}
					{@render appTitle('E-Mail-Server', emailServerImg)}
					<EmailServer {host} />
				{:else if host.currentApp === 'email-client'}
					{@render appTitle('E-Mail', emailClientImg)}
					<EmailClient {host} />
				{/if}

				{#if confirmClose && host.currentApp !== ''}
					{@const app = host.currentApp}
					<div
						class="confirm-overlay"
						role="alertdialog"
						tabindex="-1"
						aria-modal="true"
						aria-labelledby="{host.uuid}-confirmCloseTitle"
						transition:fade={{ duration: 120 }}
						onkeydown={(e) => e.key === 'Escape' && (confirmClose = false)}
					>
						<div class="card shadow confirm-card">
							<div class="card-body">
								<h6 class="card-title" id="{host.uuid}-confirmCloseTitle">
									„{APP_NAMES[app]}“ löschen?
								</h6>
								<p class="card-text mb-3">{CLOSE_CONSEQUENCES[app]}</p>
								<div class="d-flex justify-content-end gap-2">
									<button
										type="button"
										class="btn btn-secondary btn-sm"
										onclick={() => (confirmClose = false)}
										{@attach focusOnMount}>Abbrechen</button
									>
									<button type="button" class="btn btn-danger btn-sm" onclick={closeApp}
										>Löschen</button
									>
								</div>
							</div>
						</div>
					</div>
				{/if}
			</div>
		{/key}
	</div>

	<div class="footer d-flex flex-row">
		<div class="dropup">
			<button
				class="startMenuButton dropdown-toggle d-flex flex-row align-items-center"
				data-bs-auto-close="outside"
				onclick={() => {
					if (startMenuOpen) {
						closeMenus();
					} else {
						startMenuOpen = true;
					}
				}}
			>
				<div
					class="startMenuIcon me-1 d-flex flex-row align-items-center justify-content-center miniGap"
				>
					<div class="d-flex flex-column h-100 miniGap">
						<div class="block block60"></div>
						<div class="block block40"></div>
					</div>
					<div class="d-flex flex-column h-100 miniGap">
						<div class="block block40"></div>
						<div class="block block60"></div>
					</div>
				</div>

				Start</button
			>

			{#if startMenuOpen}
				<!-- svelte-ignore a11y_invalid_attribute -->
				<ul class="startMenuContent dropdown-menu show" transition:fly={{ y: 10, duration: 150 }}>
					<li>
						<a
							class="dropdown-item"
							href="#"
							onclick={() => {
								openApp('terminal');
							}}
						>
							<img src={terminal} alt="Terminal" />
							Terminal</a
						>
					</li>
					<li>
						<a
							class="dropdown-item"
							href="#"
							onclick={() => {
								openApp('dns');
							}}
						>
							<img src={dns} alt="DNS" />
							DNS-Server</a
						>
					</li>
					<li class="dropend">
						<a
							class="dropdown-item dropdown-toggle"
							data-bs-auto-close="outside"
							href="#"
							onclick={() => {
								if (subMenuOpen === 1) {
									subMenuOpen = 0;
								} else {
									subMenuOpen = 1;
								}
							}}>Echo-Server</a
						>
						{#if subMenuOpen === 1}
							<ul class="subMenu dropdown-menu show" transition:fly={{ x: -10, duration: 150 }}>
								<li>
									<a
										class="dropdown-item"
										href="#"
										onclick={() => {
											openApp('echo-server');
										}}
									>
										<img src={echo} alt="Echo-Server" />
										Echo-Server
									</a>
								</li>
								<li>
									<a
										class="dropdown-item"
										href="#"
										onclick={() => {
											openApp('simple-client');
										}}
									>
										<img src={simpleClient} alt="Simple Client" />
										Einfacher Client</a
									>
								</li>
							</ul>
						{/if}
					</li>
					<li class="dropend">
						<a
							class="dropdown-item dropdown-toggle"
							data-bs-auto-close="outside"
							href="#"
							onclick={() => {
								if (subMenuOpen === 2) {
									subMenuOpen = 0;
								} else {
									subMenuOpen = 2;
								}
							}}>WWW</a
						>
						{#if subMenuOpen === 2}
							<ul class="subMenu dropdown-menu show" transition:fly={{ x: -10, duration: 150 }}>
								<li>
									<a
										class="dropdown-item"
										href="#"
										onclick={() => {
											openApp('web-server');
										}}
									>
										<img src={webserverImg} alt="Webserver" />
										Webserver</a
									>
								</li>
								<li>
									<a
										class="dropdown-item"
										href="#"
										onclick={() => {
											openApp('web-browser');
										}}
									>
										<img src={browser} alt="Webbrowser" />
										Webbrowser</a
									>
								</li>
								<li>
									<a
										class="dropdown-item"
										href="#"
										onclick={() => {
											openApp('editor');
										}}
									>
										<img src={editor} alt="Editor" />
										Editor</a
									>
								</li>
							</ul>
						{/if}
					</li>
					<li class="dropend">
						<a
							class="dropdown-item dropdown-toggle"
							data-bs-auto-close="outside"
							href="#"
							onclick={() => {
								if (subMenuOpen === 3) {
									subMenuOpen = 0;
								} else {
									subMenuOpen = 3;
								}
							}}>E-Mail</a
						>
						{#if subMenuOpen === 3}
							<ul class="subMenu dropdown-menu show" transition:fly={{ x: -10, duration: 150 }}>
								<li>
									<a
										class="dropdown-item"
										href="#"
										onclick={() => {
											openApp('email-server');
										}}
									>
										<img src={emailServerImg} alt="E-Mail-Server" />
										E-Mail-Server</a
									>
								</li>
								<li>
									<a
										class="dropdown-item"
										href="#"
										onclick={() => {
											openApp('email-client');
										}}
									>
										<img src={emailClientImg} alt="E-Mail-Client" />
										E-Mail-Client</a
									>
								</li>
							</ul>
						{/if}
					</li>
				</ul>
			{/if}
		</div>
		<HostAppDock apps={host.apps} {openApp} />
	</div>
</div>

<style>
	.close-btn {
		background: transparent;
		border: 1px solid #ff2424;

		cursor: pointer;
		font-size: 14px;
		line-height: 1;
		padding: 0;
		border-radius: 50%;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		transition: 0.2s;
	}

	.trash-img {
		background-color: #ff2424;
		mask: url($lib/assets/trash.svg) no-repeat center;
		-webkit-mask: url($lib/assets/trash.svg) no-repeat center;
		width: 1rem !important;
		height: 1rem !important;
	}

	.close-btn:hover {
		background: #ff2424;
		color: #11111b;
	}

	.close-btn:hover > .trash-img {
		background-color: #000;
	}

	.startMenuIcon {
		width: 20px;
		height: 20px;
	}

	.miniGap {
		gap: 2px;
	}

	.block {
		background-color: #fe5d3a;
		width: 10px;
		border-radius: 2px;
	}

	.block60 {
		height: 60%;
	}

	.block40 {
		height: 40%;
	}

	.appTitle img {
		width: 24px;
		height: 24px;
	}

	li a img {
		width: 24px;
		height: 24px;
	}

	.startMenuContent,
	.subMenu {
		background-color: transparent;
	}

	.startMenuContent {
		bottom: 100%;
		top: auto;
	}

	/* Blur on a pseudo-element: a nested backdrop-filter would otherwise not see the window behind */
	.startMenuContent::before,
	.subMenu::before {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -1;
		border-radius: inherit;
		backdrop-filter: blur(5px);
		background-color: #f0f0f094;
	}

	.dropdown-item {
		color: black !important;
	}

	.dropdown-item::after {
		margin-left: 0.5rem;
	}

	.subMenu {
		top: auto;
		bottom: calc(-1 * var(--bs-dropdown-padding-y));
		left: 100%;
		right: auto;
	}

	.windowArea {
		flex: 1;
		overflow: hidden;
	}

	.window-background {
		background-image: url($lib/assets/bliss.jpg);
		background-repeat: no-repeat;
		background-position: center;
		background-size: cover;
		overflow: hidden;
	}

	.window {
		height: 100%;
		display: flex;
		flex-direction: column;
		position: relative; /* für die Rückfrage beim Löschen */
	}

	.confirm-overlay {
		position: absolute;
		inset: 0;
		z-index: 20;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
		background-color: rgba(0, 0, 0, 0.35);
		backdrop-filter: blur(2px);
	}

	.confirm-card {
		max-width: 22rem;
		font-size: 0.9rem;
	}

	.appTitle {
		background-color: #4d4d4d;
		padding: 2px 8px;
		font-size: 0.9rem;
		font-weight: bold;
	}

	:global([data-bs-theme='light'] .appTitle) {
		background-color: #b4b4b4;
		color: #11111b;
	}

	.footer {
		position: sticky;
		bottom: 0;
		width: 100%;
		height: 32px;
	}

	.startMenuButton {
		height: 32px;
		border: none;
		border-top-right-radius: 5px;
		background-color: #f1f4f2a0;
		backdrop-filter: blur(5px) saturate(0.7);
		color: #11111b;
	}

	.startMenuButton::after {
		display: none !important;
	}
</style>
