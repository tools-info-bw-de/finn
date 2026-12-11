import {
	IMAP_PORT,
	SMTP_PORT,
	domainOf,
	formatAddress,
	formatMessage,
	imapQuote,
	isValidEmail,
	mailDate,
	newMessageId,
	parseMessage,
	splitRecipients,
	type EmailMessage
} from '../mail';
import type { EmailAccount, EmailClientState } from '../types';
import type { DNSService } from './DNSService.svelte';
import { SmtpError, deliverViaSmtp } from './SmtpClient';
import type { TCPService } from './TCPService';
import { openTextConnection, type TextConnection } from './TextConnection';

export interface InboxMail {
	uid: number;
	message: EmailMessage;
	read: boolean;
}

export type EmailDraft = {
	to: string;
	subject: string;
	body: string;
	inReplyTo?: string;
};

export type EmailStatus = { type: 'info' | 'success' | 'error'; text: string };

const decoder = new TextDecoder();

export function emptyAccount(): EmailAccount {
	return { name: '', email: '', server: '', username: '', password: '' };
}

export class EmailClientService implements EmailClientState {
	public account = $state<EmailAccount | null>(null);
	public inbox = $state<InboxMail[]>([]);
	public sent = $state<EmailMessage[]>([]);
	public busy = $state<'login' | 'fetch' | 'send' | null>(null);
	public status = $state<EmailStatus | null>(null);
	// Eingaben im Formular "Konto einrichten/bearbeiten" (bleiben auch ungespeichert erhalten)
	public accountForm = $state<EmailAccount>(emptyAccount());
	public editingAccount = $state(false);

	// IMAP: nur neue Mails abrufen (UIDs oberhalb von lastUid); UIDVALIDITY erkennt neue Postfächer
	private uidValidity: number | undefined;
	private lastUid = 0;
	// Erhöht sich bei reset/dispose -> Ergebnisse laufender Vorgänge werden verworfen
	private generation = 0;
	private connection: TextConnection | undefined;

	constructor(
		private readonly tcp: TCPService,
		private readonly dns: DNSService,
		private readonly hostName: () => string
	) {}

	public get unreadCount(): number {
		return this.inbox.filter((mail) => !mail.read).length;
	}

	/** Konto einrichten oder ändern. Bei anderem Server/Benutzer beginnt der Posteingang neu. */
	public configure(account: EmailAccount): void {
		const cleaned = EmailClientService.clean(account);
		const error = EmailClientService.validate(cleaned);
		if (error) throw new Error(error);

		const previous = this.account;
		if (!previous || previous.server !== cleaned.server || previous.username !== cleaned.username) {
			this.inbox = [];
			this.uidValidity = undefined;
			this.lastUid = 0;
		}
		this.account = cleaned;
		this.status = null;
	}

	public static clean(account: EmailAccount): EmailAccount {
		return {
			name: account.name.trim(),
			email: account.email.trim().toLowerCase(),
			server: account.server.trim(),
			username: account.username.trim(),
			password: account.password
		};
	}

	/**
	 * Prüft die Zugangsdaten beim Server (IMAP: nur LOGIN und LOGOUT, das Postfach wird dabei
	 * nicht abgerufen). Wirft einen Fehler mit verständlicher Meldung, wenn es nicht klappt.
	 */
	public async verify(account: EmailAccount): Promise<void> {
		const cleaned = EmailClientService.clean(account);
		const invalid = EmailClientService.validate(cleaned);
		if (invalid) throw new Error(invalid);
		if (this.busy) throw new Error('Bitte warten, bis der laufende Vorgang beendet ist.');

		const generation = this.generation;
		this.busy = 'login';
		this.status = { type: 'info', text: `Teste Anmeldung bei ${cleaned.server} …` };
		let connection: TextConnection | undefined;
		try {
			connection = await this.connect(cleaned.server, IMAP_PORT, 'IMAP');
			const greeting = await connection.readLine();
			if (!greeting.startsWith('* OK')) throw new Error(`Server nicht bereit: ${greeting}`);
			const login = await this.imapCommand(
				connection,
				'A1',
				`LOGIN ${imapQuote(cleaned.username)} ${imapQuote(cleaned.password)}`
			);
			if (!login.ok) throw new Error(`Anmeldung fehlgeschlagen: ${login.text}`);
			await this.imapCommand(connection, 'A2', 'LOGOUT').catch(() => undefined);
			await connection.close();
		} catch (error) {
			connection?.abort();
			throw new Error(this.describe(error), { cause: error });
		} finally {
			if (generation === this.generation) {
				this.busy = null;
				this.status = null;
				this.connection = undefined;
			}
		}
	}

	public static validate(account: EmailAccount): string | undefined {
		if (!account.name.trim()) return 'Bitte einen Namen angeben.';
		if (!isValidEmail(account.email)) return 'Bitte eine gültige E-Mail-Adresse angeben.';
		if (!account.server.trim()) return 'Bitte die Adresse des SMTP-Servers angeben.';
		if (!account.username.trim()) return 'Bitte einen Benutzernamen angeben.';
		if (!account.password) return 'Bitte ein Passwort angeben.';
		return undefined;
	}

	public markRead(mail: InboxMail): void {
		mail.read = true;
	}

	// ---------------------------------------------------------------------------------------------
	// Senden (SMTP)
	// ---------------------------------------------------------------------------------------------

	/** Sendet eine Mail über den eigenen SMTP-Server. Liefert true, wenn sie angenommen wurde. */
	public async send(draft: EmailDraft): Promise<boolean> {
		const account = this.account;
		if (!account || this.busy) return false;

		const recipients = splitRecipients(draft.to);
		const invalid = recipients.filter((address) => !isValidEmail(address));
		if (recipients.length === 0) {
			this.status = { type: 'error', text: 'Bitte mindestens einen Empfänger angeben.' };
			return false;
		}
		if (invalid.length > 0) {
			this.status = { type: 'error', text: `Ungültige Adresse: ${invalid.join(', ')}` };
			return false;
		}

		const message: EmailMessage = {
			id: newMessageId(domainOf(account.email)),
			from: formatAddress(account.name, account.email),
			to: recipients,
			subject: draft.subject.trim(),
			date: mailDate(),
			body: draft.body,
			inReplyTo: draft.inReplyTo
		};

		const generation = this.generation;
		this.busy = 'send';
		this.status = { type: 'info', text: `Verbinde mit ${account.server} (SMTP) …` };
		try {
			const connection = await this.connect(account.server, SMTP_PORT, 'SMTP');
			this.status = { type: 'info', text: 'Sende E-Mail …' };
			const result = await deliverViaSmtp(connection, {
				helo: this.heloName(),
				auth: { username: account.username, password: account.password },
				from: account.email,
				recipients,
				data: formatMessage(message)
			});
			if (generation !== this.generation) return false;

			if (result.accepted.length === 0) {
				const reasons = result.rejected.map((r) => `${r.address}: ${r.reply.text}`).join('; ');
				this.status = { type: 'error', text: `Nicht gesendet. ${reasons}` };
				return false;
			}
			this.sent.push(message);
			this.status =
				result.rejected.length === 0
					? { type: 'success', text: 'E-Mail wurde gesendet.' }
					: {
							type: 'error',
							text:
								`Gesendet, aber abgelehnt für: ` +
								result.rejected.map((r) => `${r.address} (${r.reply.text})`).join(', ')
						};
			return true;
		} catch (error) {
			if (generation === this.generation)
				this.status = { type: 'error', text: this.describe(error) };
			return false;
		} finally {
			if (generation === this.generation) {
				this.busy = null;
				this.connection = undefined;
			}
		}
	}

	// ---------------------------------------------------------------------------------------------
	// Abrufen (vereinfachtes IMAP)
	// ---------------------------------------------------------------------------------------------

	public async fetch(): Promise<void> {
		const account = this.account;
		if (!account || this.busy) return;

		const generation = this.generation;
		this.busy = 'fetch';
		this.status = { type: 'info', text: `Verbinde mit ${account.server} (IMAP) …` };
		let connection: TextConnection | undefined;
		try {
			connection = await this.connect(account.server, IMAP_PORT, 'IMAP');
			const greeting = await connection.readLine();
			if (!greeting.startsWith('* OK')) throw new Error(`Server nicht bereit: ${greeting}`);

			const login = await this.imapCommand(
				connection,
				'A1',
				`LOGIN ${imapQuote(account.username)} ${imapQuote(account.password)}`
			);
			if (!login.ok) throw new Error(`Anmeldung fehlgeschlagen: ${login.text}`);

			const select = await this.imapCommand(connection, 'A2', 'SELECT INBOX');
			if (!select.ok) throw new Error(`Posteingang nicht verfügbar: ${select.text}`);
			const validity = select.untagged
				.map((line) => /UIDVALIDITY (\d+)/.exec(line)?.[1])
				.find((value) => value !== undefined);
			const uidValidity = validity ? Number(validity) : undefined;
			if (uidValidity !== this.uidValidity) {
				// Neues Postfach (z. B. Konto auf dem Server neu angelegt): alle Mails holen
				this.uidValidity = uidValidity;
				this.lastUid = 0;
			}

			const fetched = await this.imapCommand(
				connection,
				'A3',
				`UID FETCH ${this.lastUid + 1}:* (BODY[])`
			);
			if (!fetched.ok) throw new Error(`Abruf fehlgeschlagen: ${fetched.text}`);

			await this.imapCommand(connection, 'A4', 'LOGOUT').catch(() => undefined);
			await connection.close();
			if (generation !== this.generation) return;

			const known = this.inbox.map((mail) => mail.message.id);
			let added = 0;
			for (const { uid, raw } of fetched.literals) {
				this.lastUid = Math.max(this.lastUid, uid);
				const message = parseMessage(raw);
				if (known.includes(message.id)) continue;
				this.inbox.push({ uid, message, read: false });
				added++;
			}
			this.status = {
				type: 'success',
				text:
					added === 0
						? 'Keine neuen E-Mails.'
						: `${added} neue ${added === 1 ? 'E-Mail' : 'E-Mails'} abgerufen.`
			};
		} catch (error) {
			connection?.abort();
			if (generation === this.generation)
				this.status = { type: 'error', text: this.describe(error) };
		} finally {
			if (generation === this.generation) {
				this.busy = null;
				this.connection = undefined;
			}
		}
	}

	/**
	 * Sendet einen IMAP-Befehl und liest bis zur Antwort mit demselben Tag. Nachrichten kommen als
	 * "Literal": "* 1 FETCH (UID 3 BODY[] {123}" gefolgt von genau 123 Bytes und ")".
	 */
	private async imapCommand(
		connection: TextConnection,
		tag: string,
		command: string
	): Promise<{
		ok: boolean;
		text: string;
		untagged: string[];
		literals: { uid: number; raw: string }[];
	}> {
		await connection.send(`${tag} ${command}\r\n`);
		const untagged: string[] = [];
		const literals: { uid: number; raw: string }[] = [];
		for (;;) {
			const line = await connection.readLine();
			if (line.startsWith(`${tag} `)) {
				const [, status = '', ...rest] = line.split(' ');
				return { ok: status.toUpperCase() === 'OK', text: rest.join(' '), untagged, literals };
			}
			const literal = /\{(\d+)\}$/.exec(line);
			if (literal) {
				const bytes = await connection.readBytes(Number(literal[1]));
				await connection.readLine(); // schließende Klammer ")"
				const uid = Number(/UID (\d+)/.exec(line)?.[1] ?? 0);
				literals.push({ uid, raw: decoder.decode(bytes) });
			} else {
				untagged.push(line);
			}
		}
	}

	// ---------------------------------------------------------------------------------------------

	/** Gespeichert wird nur das Konto; Posteingang und Gesendet starten jedes Mal leer. */
	public toJSON() {
		// Formular nur speichern, solange es offen ist (Ersteinrichtung oder Bearbeiten)
		const formOpen = !this.account || this.editingAccount;
		return {
			account: this.account,
			accountForm: formOpen ? this.accountForm : undefined,
			editingAccount: this.editingAccount || undefined
		};
	}

	public restore(data: Partial<ReturnType<EmailClientService['toJSON']>>): void {
		if (data.account) this.account = { ...data.account };
		if (data.accountForm) this.accountForm = { ...emptyAccount(), ...data.accountForm };
		this.editingAccount = !!data.editingAccount && !!this.account;
	}

	/** App wurde geschlossen: Konto und Mails verwerfen. */
	public reset(): void {
		this.dispose();
		this.account = null;
		this.accountForm = emptyAccount();
		this.editingAccount = false;
		this.inbox = [];
		this.sent = [];
		this.status = null;
		this.uidValidity = undefined;
		this.lastUid = 0;
	}

	public dispose(): void {
		this.generation++;
		this.connection?.abort();
		this.connection = undefined;
		this.busy = null;
	}

	private async connect(
		server: string,
		port: number,
		protocol: 'SMTP' | 'IMAP'
	): Promise<TextConnection> {
		const ip = await this.dns.resolveAddress(server);
		const connection = await openTextConnection(this.tcp, ip, port, protocol);
		this.connection = connection;
		return connection;
	}

	private heloName(): string {
		return (
			this.hostName()
				.replace(/[^a-z0-9-]/gi, '-')
				.toLowerCase() || 'client'
		);
	}

	private describe(error: unknown): string {
		if (error instanceof SmtpError && error.reply?.code === 535) {
			return 'Anmeldung fehlgeschlagen: Benutzername oder Passwort falsch.';
		}
		return error instanceof Error ? error.message : String(error);
	}
}
