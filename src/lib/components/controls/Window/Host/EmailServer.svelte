<script lang="ts">
	import type { Host } from '$lib/engine/Host.svelte';
	import type { MailAccount, StoredMail } from '$lib/engine/services/EmailServerService.svelte';
	import { displayName } from '$lib/engine/mail';
	import { tick } from 'svelte';
	import playImg from '$lib/assets/play.svg';
	import stopImg from '$lib/assets/stop.svg';
	import linkImg from '$lib/assets/link.svg';
	import unlinkImg from '$lib/assets/unlink.svg';
	import envelopeImg from '$lib/assets/envelope.svg';
	import triangleExclamation from '$lib/assets/triangle-exclamation.svg';
	import trash from '$lib/assets/trash.svg';
	import PasswordInput from './PasswordInput.svelte';

	let { host }: { host: Host } = $props();

	// svelte-ignore state_referenced_locally
	const server = host.emailServer;

	let view = $state<'accounts' | 'mailboxes' | 'log'>('accounts');

	// Konten anlegen
	let newUsername = $state('');
	let newPassword = $state('');
	let accountError = $state('');

	// Postfächer ansehen
	let selectedAccountUuid = $state<string | null>(null);
	let selectedAccount = $derived<MailAccount | undefined>(
		server.accounts.find((a) => a.uuid === selectedAccountUuid) ?? server.accounts[0]
	);
	let openMail = $state<StoredMail | null>(null);

	let startError = $state('');

	/** Startet den Server; liefert false (und zeigt den Grund), wenn das nicht geht. */
	function startServer(): boolean {
		startError = '';
		try {
			server.start();
			return true;
		} catch (error) {
			startError = error instanceof Error ? error.message : String(error);
			return false;
		}
	}

	function handleServerToggle(event: Event) {
		const toggle = event.currentTarget as HTMLInputElement;
		if (!toggle.checked) {
			startError = '';
			server.stop();
			return;
		}
		if (!startServer()) toggle.checked = false;
	}

	// Enter im Domain-Feld startet den Server
	function handleDomainSubmit(event: SubmitEvent) {
		event.preventDefault();
		if (!server.serverRunning) startServer();
	}

	function addAccount(event: SubmitEvent) {
		event.preventDefault();
		try {
			server.addAccount(newUsername, newPassword);
			newUsername = '';
			newPassword = '';
			accountError = '';
		} catch (error) {
			accountError = error instanceof Error ? error.message : String(error);
		}
	}

	function formatDate(value: string): string {
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return value;
		return date.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
	}

	const logIcons: Record<string, { src: string; alt: string }> = {
		serverStarted: { src: playImg, alt: 'Server gestartet' },
		serverStopped: { src: stopImg, alt: 'Server gestoppt' },
		connectionOpened: { src: linkImg, alt: 'Verbindung geöffnet' },
		connectionClosed: { src: unlinkImg, alt: 'Verbindung geschlossen' },
		received: { src: envelopeImg, alt: 'Nachricht angenommen' },
		relay: { src: envelopeImg, alt: 'Weiterleitung' },
		fetch: { src: envelopeImg, alt: 'Abruf' },
		auth: { src: linkImg, alt: 'Anmeldung' },
		error: { src: triangleExclamation, alt: 'Fehler' }
	};

	const logClasses: Record<string, string> = {
		serverStarted: 'text-success',
		serverStopped: 'text-warning',
		connectionOpened: 'text-success',
		connectionClosed: 'text-warning',
		received: 'text-info',
		relay: 'text-info',
		fetch: 'text-info',
		auth: 'text-success',
		error: 'text-danger'
	};

	let logContent = $state<HTMLDivElement | null>(null);

	// Bei neuen Log-Einträgen ans Ende scrollen
	$effect(() => {
		void server.log.length;
		const node = logContent;
		if (!node) return;
		void tick().then(() => {
			node.scrollTop = node.scrollHeight;
		});
	});
</script>

<div class="background p-2 flex-fill d-flex flex-column gap-2">
	<!-- Domain + Server starten -->
	<div class="d-flex flex-row align-items-center gap-2">
		<form class="input-group input-group-sm domainGroup" onsubmit={handleDomainSubmit}>
			<span class="input-group-text">Mail-Domain @</span>
			<input
				bind:value={server.domain}
				class="form-control"
				type="text"
				placeholder="z. B. schule.de"
				aria-label="Mail-Domain"
				spellcheck="false"
				autocomplete="off"
				disabled={server.serverRunning}
			/>
		</form>
		<div
			class="form-check form-switch runningSwitch d-flex flex-row"
			style:border-color={server.serverRunning ? '#57c569' : '#c55757'}
			style:background-color={server.serverRunning ? '#57c56940' : '#c5575740'}
		>
			<input
				class="form-check-input"
				checked={server.serverRunning}
				onchange={handleServerToggle}
				type="checkbox"
				role="switch"
				id="{host.uuid}-runningSwitchMail"
			/>
			<label class="form-check-label ms-2 nowrap" for="{host.uuid}-runningSwitchMail"
				>Server {server.serverRunning ? 'läuft' : 'gestoppt'}</label
			>
		</div>
	</div>
	{#if startError}
		<div class="small text-danger">{startError}</div>
	{/if}

	<ul class="nav nav-tabs nav-sm">
		<li class="nav-item">
			<button
				class="nav-link"
				class:active={view === 'accounts'}
				onclick={() => (view = 'accounts')}>Konten</button
			>
		</li>
		<li class="nav-item">
			<button
				class="nav-link"
				class:active={view === 'mailboxes'}
				onclick={() => {
					view = 'mailboxes';
					openMail = null;
				}}>Postfächer</button
			>
		</li>
		<li class="nav-item">
			<button class="nav-link" class:active={view === 'log'} onclick={() => (view = 'log')}
				>Log</button
			>
		</li>
	</ul>

	<div class="tabContent flex-fill d-flex flex-column">
		{#if view === 'accounts'}
			<form class="d-flex flex-row gap-2 align-items-start" onsubmit={addAccount}>
				<input
					bind:value={newUsername}
					class="form-control form-control-sm"
					type="search"
					placeholder="Benutzername"
					aria-label="Benutzername"
					spellcheck="false"
					autocomplete="off"
					data-1p-ignore
					data-lpignore="true"
					data-bwignore
					data-form-type="other"
				/>
				<PasswordInput bind:value={newPassword} placeholder="Passwort" />
				<button class="btn btn-sm btn-primary nowrap" type="submit">Konto anlegen</button>
			</form>
			{#if accountError}
				<div class="small text-danger mt-1">{accountError}</div>
			{/if}

			<div class="scrollArea mt-2">
				{#if server.accounts.length === 0}
					<div class="text-muted small p-2">Noch keine Konten angelegt.</div>
				{:else}
					<table class="table table-sm table-hover mb-0 align-middle">
						<thead>
							<tr>
								<th>E-Mail-Adresse</th>
								<th>Passwort</th>
								<th class="text-end">Mails</th>
								<th></th>
							</tr>
						</thead>
						<tbody>
							{#each server.accounts as account (account.uuid)}
								<tr>
									<td class="mono">{server.addressOf(account)}</td>
									<td class="mono" aria-label="Passwort (verborgen)">********</td>
									<td class="text-end">{account.mailbox.length}</td>
									<td class="text-end">
										<button
											class="btn btn-sm btn-outline-danger iconBtn"
											title="Konto löschen"
											aria-label="Konto löschen"
											onclick={() => server.removeAccount(account.uuid)}
											><img src={trash} alt="" /></button
										>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</div>
		{:else if view === 'mailboxes'}
			{#if server.accounts.length === 0}
				<div class="text-muted small p-2">Noch keine Konten angelegt.</div>
			{:else if openMail}
				<!-- Einzelne Mail -->
				<div class="d-flex flex-column gap-1 flex-fill mailView">
					<div>
						<button class="btn btn-sm btn-outline-secondary" onclick={() => (openMail = null)}
							>← Zurück</button
						>
					</div>
					<div class="mailHeader small">
						<div><span class="text-muted">Von:</span> {openMail.message.from}</div>
						<div><span class="text-muted">An:</span> {openMail.message.to.join(', ')}</div>
						<div>
							<span class="text-muted">Datum:</span>
							{formatDate(openMail.message.date)}
						</div>
						<div class="fw-bold">{openMail.message.subject || '(kein Betreff)'}</div>
					</div>
					<div class="mailBody flex-fill">{openMail.message.body}</div>
				</div>
			{:else}
				<div class="d-flex flex-row gap-2 align-items-center">
					<label class="small text-nowrap" for="{host.uuid}-mailboxSelect">Postfach</label>
					<select
						id="{host.uuid}-mailboxSelect"
						class="form-select form-select-sm"
						value={selectedAccount?.uuid}
						onchange={(e) => (selectedAccountUuid = e.currentTarget.value)}
					>
						{#each server.accounts as account (account.uuid)}
							<option value={account.uuid}
								>{server.addressOf(account)} ({account.mailbox.length})</option
							>
						{/each}
					</select>
				</div>
				<div class="scrollArea mt-2">
					{#if !selectedAccount || selectedAccount.mailbox.length === 0}
						<div class="text-muted small p-2">Das Postfach ist leer.</div>
					{:else}
						<table class="table table-sm table-hover mb-0">
							<thead>
								<tr>
									<th>Von</th>
									<th>Betreff</th>
									<th>Empfangen</th>
								</tr>
							</thead>
							<tbody>
								{#each selectedAccount.mailbox as mail (mail.uid)}
									<tr class="clickable" onclick={() => (openMail = mail)}>
										<td class="ellipsis">{displayName(mail.message.from)}</td>
										<td class="ellipsis">{mail.message.subject || '(kein Betreff)'}</td>
										<td class="nowrap">{formatDate(mail.receivedAt)}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					{/if}
				</div>
			{/if}
		{:else}
			<div bind:this={logContent} class="logArea flex-fill">
				{#if server.log.length === 0}
					<div class="text-muted small p-2">Noch keine Einträge.</div>
				{/if}
				{#each server.log as entry, index (index)}
					<div class="logEntry d-flex flex-row align-items-center gap-2">
						<img
							src={logIcons[entry.type]?.src ?? envelopeImg}
							alt={logIcons[entry.type]?.alt ?? ''}
							width="16"
							height="16"
						/>
						<span class="d-flex flex-column">
							<span class="text-muted meta">
								{entry.time}
								{#if entry.protocol}· {entry.protocol}{/if}
								{#if entry.ip}· {entry.ip}:{entry.port}{/if}
							</span>
							<span class={logClasses[entry.type] ?? ''}>{entry.message}</span>
						</span>
					</div>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	/* Suchfeld nur zur Tarnung vor Passwortmanagern: kein Löschen-Kreuz anzeigen */
	input[type='search']::-webkit-search-cancel-button {
		-webkit-appearance: none;
		appearance: none;
	}

	.background {
		min-height: 0;
	}

	.domainGroup {
		max-width: 22rem;
	}

	.nowrap {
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

	.nav-sm .nav-link {
		padding: 0.2rem 0.75rem;
		font-size: 0.85rem;
	}

	.tabContent {
		min-height: 0;
	}

	.scrollArea {
		flex: 1 1 0;
		min-height: 0;
		overflow-y: auto;
		font-size: 0.85rem;
	}

	thead {
		position: sticky;
		top: 0;
	}

	.mono {
		font-family: monospace;
	}

	.iconBtn {
		padding: 0.1rem 0.35rem;
	}

	.iconBtn img {
		width: 0.9rem;
		height: 0.9rem;
	}

	.clickable {
		cursor: pointer;
	}

	.ellipsis {
		max-width: 10rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.mailView {
		min-height: 0;
	}

	.mailHeader {
		border-bottom: 1px solid #45475a;
		padding-bottom: 0.25rem;
		user-select: text;
	}

	.mailBody {
		white-space: pre-wrap;
		overflow-y: auto;
		min-height: 0;
		font-size: 0.9rem;
		user-select: text;
	}

	.logArea {
		flex: 1 1 0;
		min-height: 0;
		overflow-y: auto;
		border: 1px solid #45475a;
		border-radius: 0.5rem;
		padding: 0.25rem 0.5rem;
	}

	:global([data-bs-theme='light']) .logArea {
		border-color: #c6c9cf;
	}

	.logEntry {
		font-size: 0.85rem;
		padding: 0.25rem 0;
		border-bottom: 1px solid #45475a;
	}

	.logEntry .meta {
		font-size: 0.75rem;
	}
</style>
