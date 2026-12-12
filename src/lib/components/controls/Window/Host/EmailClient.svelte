<script lang="ts">
	import type { Host } from '$lib/engine/Host.svelte';
	import {
		EmailClientService,
		emptyAccount,
		type InboxMail
	} from '$lib/engine/services/EmailClientService.svelte';
	import { displayName, parseAddress, type EmailMessage } from '$lib/engine/mail';
	import PasswordInput from './PasswordInput.svelte';

	let { host }: { host: Host } = $props();

	// svelte-ignore state_referenced_locally
	const client = host.emailClient;

	type Folder = 'inbox' | 'sent';
	let folder = $state<Folder>('inbox');
	let view = $state<'list' | 'read' | 'compose'>('list');
	let openMessage = $state<EmailMessage | null>(null);

	// Konto einrichten / bearbeiten
	let accountError = $state('');

	// Neue E-Mail / Antwort
	let draft = $state({ to: '', subject: '', body: '', inReplyTo: undefined as string | undefined });

	function editAccount() {
		client.accountForm = client.account ? { ...client.account } : emptyAccount();
		accountError = '';
		canSaveAnyway = false;
		client.editingAccount = true;
	}

	/** Anmeldung schlug fehl, die Eingaben sind aber vollständig -> "Trotzdem speichern" anbieten */
	let canSaveAnyway = $state(false);

	/** Konto speichern: vorher die Anmeldung beim Server testen (ohne Postfach abzurufen). */
	async function saveAccount(event: SubmitEvent) {
		event.preventDefault();
		canSaveAnyway = false;
		const invalid = EmailClientService.validate(EmailClientService.clean(client.accountForm));
		if (invalid) {
			accountError = invalid;
			return;
		}
		accountError = '';
		try {
			await client.verify(client.accountForm);
		} catch (error) {
			accountError = error instanceof Error ? error.message : String(error);
			canSaveAnyway = true;
			return;
		}
		storeAccount();
		client.status = { type: 'success', text: 'Anmeldung erfolgreich, Konto gespeichert.' };
	}

	function storeAccount() {
		try {
			client.configure(client.accountForm);
			accountError = '';
			canSaveAnyway = false;
			client.editingAccount = false;
			view = 'list';
		} catch (error) {
			accountError = error instanceof Error ? error.message : String(error);
		}
	}

	function showFolder(target: Folder) {
		folder = target;
		view = 'list';
		openMessage = null;
	}

	function openInbox(mail: InboxMail) {
		client.markRead(mail);
		openMessage = mail.message;
		view = 'read';
	}

	function openSent(message: EmailMessage) {
		openMessage = message;
		view = 'read';
	}

	function compose() {
		draft = { to: '', subject: '', body: '', inReplyTo: undefined };
		client.status = null;
		view = 'compose';
	}

	function reply(message: EmailMessage) {
		const quoted = message.body
			.split('\n')
			.map((line) => `> ${line}`)
			.join('\n');
		draft = {
			to: parseAddress(message.from).email,
			subject: /^re:/i.test(message.subject) ? message.subject : `Re: ${message.subject}`,
			body: `\n\n${displayName(message.from)} schrieb:\n${quoted}`,
			inReplyTo: message.id
		};
		client.status = null;
		view = 'compose';
	}

	async function send(event: SubmitEvent) {
		event.preventDefault();
		const ok = await client.send(draft);
		if (ok) showFolder('sent');
	}

	function formatDate(value: string): string {
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return value;
		return date.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
	}

	let inboxSorted = $derived([...client.inbox].reverse());
	let sentSorted = $derived([...client.sent].reverse());
</script>

<div class="background flex-fill d-flex flex-column">
	{#if !client.account || client.editingAccount}
		<!-- Konto einrichten -->
		<form
			class="accountForm p-3 d-flex flex-column gap-2"
			autocomplete="off"
			data-1p-ignore
			data-lpignore="true"
			data-bwignore
			data-form-type="other"
			onsubmit={saveAccount}
		>
			<div class="fw-bold">{client.account ? 'Konto bearbeiten' : 'E-Mail-Konto einrichten'}</div>
			<div class="formGrid">
				<label for="{host.uuid}-mailName">Ihr Name</label>
				<input
					id="{host.uuid}-mailName"
					bind:value={client.accountForm.name}
					class="form-control form-control-sm"
					type="search"
					placeholder="Anna Muster"
					autocomplete="off"
					data-1p-ignore
					data-lpignore="true"
					data-bwignore
					data-form-type="other"
				/>
				<label for="{host.uuid}-mailAddress">E-Mail-Adresse</label>
				<input
					id="{host.uuid}-mailAddress"
					bind:value={client.accountForm.email}
					class="form-control form-control-sm"
					type="search"
					placeholder="anna@schule.de"
					spellcheck="false"
					autocomplete="off"
					data-1p-ignore
					data-lpignore="true"
					data-bwignore
					data-form-type="other"
				/>
				<label for="{host.uuid}-mailServer">SMTP-Server</label>
				<input
					id="{host.uuid}-mailServer"
					bind:value={client.accountForm.server}
					class="form-control form-control-sm"
					type="search"
					placeholder="IP-Adresse oder mail.schule.de"
					spellcheck="false"
					autocomplete="off"
					data-1p-ignore
					data-lpignore="true"
					data-bwignore
					data-form-type="other"
				/>
				<label for="{host.uuid}-mailUser">Benutzername</label>
				<input
					id="{host.uuid}-mailUser"
					bind:value={client.accountForm.username}
					class="form-control form-control-sm"
					type="search"
					placeholder="anna"
					spellcheck="false"
					autocomplete="off"
					data-1p-ignore
					data-lpignore="true"
					data-bwignore
					data-form-type="other"
				/>
				<label for="{host.uuid}-mailPassword">Passwort</label>
				<PasswordInput id="{host.uuid}-mailPassword" bind:value={client.accountForm.password} />
			</div>
			<div class="small text-muted">
				Über diesen Server werden E-Mails gesendet (SMTP, Port 25) und abgerufen (IMAP, Port 143).
			</div>
			{#if accountError}
				<div class="small text-danger">{accountError}</div>
			{/if}
			<div class="d-flex flex-row gap-2">
				<button class="btn btn-sm btn-primary" type="submit" disabled={client.busy !== null}>
					{#if client.busy === 'login'}
						<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>
						Teste Anmeldung …
					{:else}
						Anmelden & speichern
					{/if}
				</button>
				{#if canSaveAnyway}
					<button
						class="btn btn-sm btn-outline-warning"
						type="button"
						title="Ohne erfolgreiche Anmeldung speichern (z. B. wenn der Server gerade nicht läuft)"
						onclick={storeAccount}>Trotzdem speichern</button
					>
				{/if}
				{#if client.account}
					<button
						class="btn btn-sm btn-outline-secondary"
						type="button"
						onclick={() => (client.editingAccount = false)}>Abbrechen</button
					>
				{/if}
			</div>
		</form>
	{:else}
		<!-- Werkzeugleiste -->
		<div class="toolbar d-flex flex-row align-items-center gap-2 p-2">
			<button
				class="btn btn-sm btn-primary"
				disabled={client.busy !== null}
				onclick={() => client.fetch()}>Abrufen</button
			>
			<button class="btn btn-sm btn-outline-primary" onclick={compose}>Neue E-Mail</button>
			<div class="flex-fill text-end small text-truncate accountLabel" title={client.account.email}>
				{client.account.email}
			</div>
			<button
				class="btn btn-sm btn-outline-secondary"
				title="Konto bearbeiten"
				disabled={client.busy !== null}
				onclick={editAccount}>Konto</button
			>
		</div>

		<div class="main d-flex flex-row flex-fill">
			<!-- Ordner -->
			<div class="folders d-flex flex-column">
				<button
					class="folder d-flex flex-row justify-content-between"
					class:active={folder === 'inbox' && view !== 'compose'}
					onclick={() => showFolder('inbox')}
				>
					<span>Posteingang</span>
					{#if client.unreadCount > 0}
						<span class="badge bg-primary">{client.unreadCount}</span>
					{/if}
				</button>
				<button
					class="folder"
					class:active={folder === 'sent' && view !== 'compose'}
					onclick={() => showFolder('sent')}>Gesendet</button
				>
			</div>

			<!-- Inhalt -->
			<div class="content flex-fill d-flex flex-column">
				{#if view === 'compose'}
					<form class="d-flex flex-column gap-2 p-2 flex-fill composeForm" onsubmit={send}>
						<div class="input-group input-group-sm">
							<span class="input-group-text">An</span>
							<input
								bind:value={draft.to}
								class="form-control"
								type="text"
								placeholder="ben@beispiel.de, …"
								spellcheck="false"
								autocomplete="off"
								aria-label="Empfänger"
							/>
						</div>
						<div class="input-group input-group-sm">
							<span class="input-group-text">Betreff</span>
							<input
								bind:value={draft.subject}
								class="form-control"
								type="text"
								autocomplete="off"
								aria-label="Betreff"
							/>
						</div>
						<textarea
							bind:value={draft.body}
							class="form-control form-control-sm flex-fill"
							aria-label="Nachricht"></textarea>
						<div class="d-flex flex-row gap-2">
							<button class="btn btn-sm btn-primary" type="submit" disabled={client.busy !== null}
								>Senden</button
							>
							<button
								class="btn btn-sm btn-outline-secondary"
								type="button"
								onclick={() => showFolder(folder)}>Verwerfen</button
							>
						</div>
					</form>
				{:else if view === 'read' && openMessage}
					<div class="d-flex flex-column gap-1 p-2 flex-fill readView">
						<div class="d-flex flex-row gap-2">
							<button class="btn btn-sm btn-outline-secondary" onclick={() => showFolder(folder)}
								>← Zurück</button
							>
							{#if folder === 'inbox'}
								{@const message = openMessage}
								<button class="btn btn-sm btn-outline-primary" onclick={() => reply(message)}
									>Antworten</button
								>
							{/if}
						</div>
						<div class="mailHeader small">
							<div><span class="text-muted">Von:</span> {openMessage.from}</div>
							<div><span class="text-muted">An:</span> {openMessage.to.join(', ')}</div>
							<div><span class="text-muted">Datum:</span> {formatDate(openMessage.date)}</div>
							<div class="fw-bold">{openMessage.subject || '(kein Betreff)'}</div>
						</div>
						<div class="mailBody flex-fill">{openMessage.body}</div>
					</div>
				{:else if folder === 'inbox'}
					<div class="list">
						{#if inboxSorted.length === 0}
							<div class="text-muted small p-2">
								Keine E-Mails. Mit „Abrufen“ nach neuen suchen.
							</div>
						{/if}
						{#each inboxSorted as mail (mail.message.id)}
							<button class="listItem" class:unread={!mail.read} onclick={() => openInbox(mail)}>
								<span class="d-flex flex-row justify-content-between gap-2">
									<span class="text-truncate">{displayName(mail.message.from)}</span>
									<span class="text-muted nowrap">{formatDate(mail.message.date)}</span>
								</span>
								<span class="text-truncate subject">{mail.message.subject || '(kein Betreff)'}</span
								>
							</button>
						{/each}
					</div>
				{:else}
					<div class="list">
						{#if sentSorted.length === 0}
							<div class="text-muted small p-2">Noch keine E-Mails gesendet.</div>
						{/if}
						{#each sentSorted as message (message.id)}
							<button class="listItem" onclick={() => openSent(message)}>
								<span class="d-flex flex-row justify-content-between gap-2">
									<span class="text-truncate">An: {message.to.join(', ')}</span>
									<span class="text-muted nowrap">{formatDate(message.date)}</span>
								</span>
								<span class="text-truncate subject">{message.subject || '(kein Betreff)'}</span>
							</button>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	{/if}

	<!-- Statuszeile -->
	{#if client.busy || client.status}
		<div
			class="statusBar small d-flex flex-row align-items-center gap-2 px-2"
			class:text-danger={client.status?.type === 'error'}
			class:text-success={client.status?.type === 'success'}
		>
			{#if client.busy}
				<div class="spinner-border spinner-border-sm" role="status">
					<span class="visually-hidden">Lädt …</span>
				</div>
			{/if}
			<span class="text-truncate" title={client.status?.text}>{client.status?.text}</span>
		</div>
	{/if}
</div>

<style>
	/* Suchfeld nur zur Tarnung vor Passwortmanagern: kein Löschen-Kreuz anzeigen */
	input[type='search']::-webkit-search-cancel-button {
		-webkit-appearance: none;
		appearance: none;
	}

	.background {
		min-height: 0;
		font-size: 0.9rem;
	}

	.formGrid {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 0.4rem 0.75rem;
		align-items: center;
	}

	.formGrid label {
		font-size: 0.85rem;
	}

	.accountForm {
		overflow-y: auto;
	}

	.toolbar {
		border-bottom: 1px solid #45475a;
	}

	.accountLabel {
		min-width: 0;
	}

	.main {
		min-height: 0;
	}

	.folders {
		width: 8.5rem;
		flex-shrink: 0;
		border-right: 1px solid #45475a;
		padding: 0.25rem;
		gap: 0.15rem;
	}

	.folder {
		background: transparent;
		border: none;
		border-radius: 0.35rem;
		padding: 0.3rem 0.5rem;
		text-align: left;
		color: inherit;
		font-size: 0.85rem;
	}

	.folder:hover {
		background-color: #8882;
	}

	.folder.active {
		background-color: #0d6efd33;
		font-weight: bold;
	}

	.content {
		min-width: 0;
		min-height: 0;
	}

	.list {
		flex: 1 1 0;
		min-height: 0;
		overflow-y: auto;
	}

	.listItem {
		display: flex;
		flex-direction: column;
		width: 100%;
		background: transparent;
		border: none;
		border-bottom: 1px solid #45475a55;
		padding: 0.35rem 0.5rem;
		text-align: left;
		color: inherit;
		font-size: 0.85rem;
	}

	.listItem:hover {
		background-color: #8882;
	}

	.listItem.unread {
		font-weight: bold;
	}

	.listItem .subject {
		opacity: 0.85;
	}

	.nowrap {
		white-space: nowrap;
	}

	.readView,
	.composeForm {
		min-height: 0;
	}

	.composeForm textarea {
		resize: none;
		min-height: 4rem;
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
		user-select: text;
	}

	.statusBar {
		min-height: 1.6rem;
		border-top: 1px solid #45475a;
	}

	:global([data-bs-theme='light']) .toolbar,
	:global([data-bs-theme='light']) .folders,
	:global([data-bs-theme='light']) .statusBar {
		border-color: #c6c9cf;
	}
</style>
