<script lang="ts">
	import type { Host } from '$lib/engine/Host.svelte';
	import {
		DEFAULT_DOCUMENT_ROOT,
		WEB_ROOT,
		WEB_SERVER_PORT
	} from '$lib/engine/services/WebServerService.svelte';
	import { tick } from 'svelte';
	import { TLS_PORT } from '$lib/engine/tls';
	import trash from '$lib/assets/trash.svg';
	import { slide } from 'svelte/transition';

	let { host }: { host: Host } = $props();

	// svelte-ignore state_referenced_locally
	const session = host.webServer;

	let newHostname = $state('');
	let newDirectory = $state('');
	let vhostError = $state('');

	let logContent = $state<HTMLDivElement | null>(null);

	// HTTPS: Namen/IPs für das Zertifikat (Eingabe bleibt beim Aus- und wieder Einschalten erhalten)
	let certificateNamesInput = $state(session.certificateNames.join(', '));
	let httpsError = $state('');
	let showPrivateKey = $state(false);

	function enableHttps(): boolean {
		try {
			session.enableHttps(certificateNamesInput);
			certificateNamesInput = session.certificateNames.join(', ');
			httpsError = '';
			return true;
		} catch (error) {
			httpsError = error instanceof Error ? error.message : 'HTTPS konnte nicht aktiviert werden.';
			return false;
		}
	}

	function handleHttpsToggle(event: Event) {
		const toggle = event.currentTarget as HTMLInputElement;
		if (toggle.checked) {
			if (!enableHttps()) toggle.checked = false;
		} else {
			session.disableHttps();
			showPrivateKey = false;
		}
	}

	function handleNamesKeydown(event: KeyboardEvent) {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		enableHttps();
	}

	// Bei neuen Log-Einträgen ans Ende scrollen
	$effect(() => {
		void session.log.length;
		const node = logContent;
		if (!node) return;
		void tick().then(() => {
			node.scrollTop = node.scrollHeight;
		});
	});

	function handleServerToggle(event: Event) {
		const toggle = event.currentTarget as HTMLInputElement;
		if (!toggle.checked) {
			session.stop();
			return;
		}
		try {
			session.start();
		} catch (error) {
			toggle.checked = false;
			session.logStartError(error);
		}
	}

	function addVHost(event: SubmitEvent) {
		event.preventDefault();
		try {
			session.addVHost(newHostname, newDirectory.trim() || newHostname.trim());
			newHostname = '';
			newDirectory = '';
			vhostError = '';
		} catch (error) {
			vhostError = error instanceof Error ? error.message : 'VHost konnte nicht angelegt werden.';
		}
	}
</script>

<div class="background p-2 flex-fill d-flex flex-column">
	<div class="d-flex flex-row justify-content-between align-items-center gap-2 flex-wrap">
		<div
			class="form-check form-switch runningSwitch d-flex flex-row"
			style:border-color={session.serverRunning ? '#57c569' : '#c55757'}
			style:background-color={session.serverRunning ? '#57c56940' : '#c5575740'}
		>
			<input
				class="form-check-input"
				checked={session.serverRunning}
				onchange={handleServerToggle}
				type="checkbox"
				role="switch"
				id="{host.uuid}-runningSwitchWeb"
			/>
			<label class="form-check-label ms-2 nowrap" for="{host.uuid}-runningSwitchWeb"
				>Server {session.serverRunning ? 'läuft' : 'gestoppt'} (Port {WEB_SERVER_PORT}{session.httpsEnabled
					? ` + ${TLS_PORT}`
					: ''})</label
			>
		</div>

		<div class="text-muted small mt-1">
			Standard-Verzeichnis: <code>{DEFAULT_DOCUMENT_ROOT}</code>
		</div>
	</div>

	<div
		class="httpsBox borderBox mt-2 d-flex {session.httpsEnabled
			? 'flex-column'
			: 'flex-row align-items-center'}"
	>
		<div class="form-check d-flex flex-row mb-0">
			<input
				class="form-check-input"
				checked={session.httpsEnabled}
				onchange={handleHttpsToggle}
				type="checkbox"
				id="{host.uuid}-useHttps"
			/>
			<label class="form-check-label ms-2 nowrap" for="{host.uuid}-useHttps"
				>HTTPS aktivieren (Port {TLS_PORT})</label
			>
		</div>
		{#if session.httpsEnabled && session.certificate && session.serverKey}
			<div class="small mt-1">
				Zertifikat für <strong>{session.certificate.names.join(', ')}</strong>, ausgestellt von
				{session.certificate.issuer}. Anfragen über HTTP werden mit <code>301</code> auf https:// umgeleitet.
			</div>
			<div class="small mt-1 keyLine">
				Schlüsselpaar des Servers: öffentlich
				<code>e = {session.serverKey.e}, n = {session.serverKey.n}</code>, privat
				{#if showPrivateKey}
					<code
						>d = {session.serverKey.d} (p = {session.serverKey.p}, q = {session.serverKey.q})</code
					>
				{:else}
					<code>d = •••</code>
				{/if}
				<button
					type="button"
					class="btn btn-link btn-sm p-0 align-baseline"
					onclick={() => (showPrivateKey = !showPrivateKey)}
					>{showPrivateKey ? 'verbergen' : 'anzeigen'}</button
				>
			</div>
		{:else}
			<input
				type="text"
				class="form-control form-control-sm ms-2"
				bind:value={certificateNamesInput}
				onkeydown={handleNamesKeydown}
				placeholder="Namen/IPs für das Zertifikat, z. B. www.schule.de, {host.config.ipAddress}"
				aria-label="Namen und IP-Adressen für das Zertifikat"
				spellcheck="false"
				autocomplete="off"
			/>
		{/if}
		{#if httpsError}
			<div class="text-danger small mt-1">{httpsError}</div>
		{/if}
	</div>

	<div class="borderBox mt-2">
		<div class="form-check d-flex flex-row">
			<input
				class="form-check-input"
				bind:checked={session.useVHosts}
				type="checkbox"
				id="{host.uuid}-useVHosts"
			/>
			<label class="form-check-label ms-2 nowrap" for="{host.uuid}-useVHosts"
				>Virtuelle Hosts nutzen</label
			>
		</div>

		{#if session.useVHosts}
			<!-- slide animiert nur die Höhe des äußeren div. Der innere Container hält alle Abstände
			     (flow-root: keine Margins der Kinder nach außen), sonst springt die Höhe beim Wechsel
			     von overflow: hidden zu visible bzw. am Ende der Animation. -->
			<div transition:slide={{ duration: 250 }}>
				<div class="vhostsInner">
					<form onsubmit={addVHost}>
						<div class="d-flex flex-row align-items-center gap-2">
							<input
								type="text"
								bind:value={newHostname}
								class="form-control form-control-sm"
								id="{host.uuid}-vhostName"
								placeholder="Hostname"
							/>
							<div class="input-group flex-fill">
								<span class="input-group-text">{WEB_ROOT}/</span>
								<input
									type="text"
									bind:value={newDirectory}
									class="form-control form-control-sm"
									id="{host.uuid}-vhostDir"
									placeholder={newHostname.trim() || 'Verzeichnis'}
								/>
							</div>
							<button class="btn btn-primary btn-sm nowrap" type="submit">Hinzufügen</button>
						</div>
						{#if vhostError}
							<div class="text-danger small mt-1">{vhostError}</div>
						{/if}
					</form>

					{#if session.vhosts.length > 0}
						<div class="vhosts-scroll mt-2">
							<table class="table table-sm table-hover mb-0 table-bordered">
								<thead>
									<tr>
										<th scope="col">Hostname</th>
										<th scope="col">Verzeichnis</th>
										<th></th>
									</tr>
								</thead>
								<tbody>
									{#each session.vhosts as vhost (vhost.uuid)}
										<tr>
											<td>{vhost.hostname}</td>
											<td><code>{WEB_ROOT}/{vhost.directory}</code></td>
											<td class="text-center">
												<button
													class="btn btn-danger btn-sm"
													aria-label="VHost löschen"
													onclick={() => session.removeVHost(vhost.uuid)}
												>
													<img src={trash} alt="Löschen" />
												</button>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}
				</div>
			</div>
		{/if}
	</div>

	<div class="logArea borderBox flex-fill d-flex flex-column mt-2">
		<div bind:this={logContent} class="logContent flex-fill overflow-auto">
			{#each session.log as entry, index (index)}
				<div
					class="logLine"
					class:text-danger={entry.level === 'error'}
					class:text-info={entry.level === 'notice'}
				>
					{entry.line}
				</div>
			{/each}
		</div>
	</div>
</div>

<style>
	.borderBox {
		border: 1px solid #45475a;
		border-radius: 0.5rem;
		padding: 0.5rem;
	}

	.input-group-text {
		font-family: monospace;
		font-size: 0.85rem;
	}

	button > img {
		width: 1rem;
		height: 1rem;
	}

	.background {
		min-height: 0;
		overflow: auto;
	}

	.vhostsInner {
		display: flow-root;
		padding-top: 0.25rem;
	}

	.vhosts-scroll {
		max-height: 100px;
		overflow-y: auto;
		flex-shrink: 0;
	}

	/* Getrennte Rahmen statt border-collapse: Mit border-collapse zeichnen Browser (v. a. Firefox)
	   die Rahmen der mitscrollenden Kopfzeile (sticky) nicht. So gehört jede Linie zu ihrer Zelle:
	   rechts und unten, dazu links an der ersten Spalte und oben an der Kopfzeile. */
	.vhosts-scroll table {
		border-collapse: separate;
		border-spacing: 0;
	}

	.vhosts-scroll th,
	.vhosts-scroll td {
		border-width: 0 1px 1px 0;
	}

	.vhosts-scroll th:first-child,
	.vhosts-scroll td:first-child {
		border-left-width: 1px;
	}

	.vhosts-scroll th {
		border-top-width: 1px;
	}

	thead {
		position: sticky;
		top: 0;
	}

	.logArea {
		padding: 0.25rem 0.5rem;
		min-height: 100px;
		overflow: auto;
	}

	.logContent {
		min-height: 0;
		flex: 1 1 0;
		overflow-y: auto;
		user-select: text;
	}

	.logLine {
		font-family: monospace;
		font-size: 0.75rem;
		white-space: pre-wrap;
		word-break: break-all;
	}

	:global([data-bs-theme='light'] .logArea) {
		border-color: #c6c9cf;
	}

	.nowrap {
		white-space: nowrap;
	}

	.httpsBox {
		padding: 0.35rem 0.5rem;
		flex-shrink: 0;
	}

	:global([data-bs-theme='light'] .httpsBox) {
		border-color: #c6c9cf;
	}

	.keyLine code {
		white-space: nowrap;
	}

	.runningSwitch input[type='checkbox'] {
		margin-left: 0 !important;
	}

	.runningSwitch {
		padding: 0.2rem 0.5rem;
		border: 1px solid;
		border-radius: 0.5rem;
		transition: all 0.2s ease;
	}
</style>
