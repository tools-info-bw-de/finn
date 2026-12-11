import {
	IMAP_PORT,
	SMTP_PORT,
	decodeBase64,
	domainOf,
	extractAngleAddress,
	formatMessage,
	imapTokens,
	isValidEmail,
	isValidMailDomain,
	isValidMailUsername,
	localPartOf,
	mailDate,
	newMessageId,
	parseMessage,
	unstuffLine,
	type EmailMessage
} from '../mail';
import type { EmailServerState } from '../types';
import type { DNSService } from './DNSService.svelte';
import { deliverViaSmtp } from './SmtpClient';
import type { TCPService } from './TCPService';
import { TextConnection, openTextConnection } from './TextConnection';

export type MailLogType =
	| 'serverStarted'
	| 'serverStopped'
	| 'connectionOpened'
	| 'connectionClosed'
	| 'auth'
	| 'received'
	| 'relay'
	| 'fetch'
	| 'info'
	| 'error';

export type MailLogEntry = {
	type: MailLogType;
	time: string;
	message: string;
	ip?: string;
	port?: number;
	protocol?: 'SMTP' | 'IMAP';
};

/** Eine im Postfach gespeicherte Mail; die UID nutzt IMAP, um nur neue Mails abzurufen. */
export interface StoredMail {
	uid: number;
	message: EmailMessage;
	receivedAt: string;
}

export interface MailAccount {
	uuid: string;
	username: string;
	password: string;
	uidValidity: number; // ändert sich, wenn das Postfach neu angelegt wird
	nextUid: number;
	mailbox: StoredMail[];
}

const MAILER_DAEMON = 'mailer-daemon';

function now(): string {
	return new Date().toLocaleTimeString('de-DE');
}

export class EmailServerService implements EmailServerState {
	public serverRunning = $state(false);
	public domain = $state('');
	public accounts = $state<MailAccount[]>([]);
	public log = $state<MailLogEntry[]>([]);

	private releaseListeners: (() => void)[] = [];
	private sessions: TextConnection[] = [];

	constructor(
		private readonly tcp: TCPService,
		private readonly dns: DNSService
	) {}

	// ---------------------------------------------------------------------------------------------
	// Verwaltung
	// ---------------------------------------------------------------------------------------------

	public start(): void {
		if (this.serverRunning) throw new Error('E-Mail-Server läuft bereits.');
		const domain = this.domain.trim().toLowerCase();
		if (!domain) throw new Error('Bitte zuerst eine Mail-Domain angeben.');
		if (!isValidMailDomain(domain)) throw new Error(`"${domain}" ist keine gültige Mail-Domain.`);
		this.domain = domain;

		const releaseSmtp = this.tcp.listen(
			SMTP_PORT,
			(connection) => this.accept(new TextConnection(connection), 'SMTP'),
			'SMTP'
		);
		try {
			const releaseImap = this.tcp.listen(
				IMAP_PORT,
				(connection) => this.accept(new TextConnection(connection), 'IMAP'),
				'IMAP'
			);
			this.releaseListeners = [releaseSmtp, releaseImap];
		} catch (error) {
			releaseSmtp();
			throw error;
		}

		this.serverRunning = true;
		this.addLog(
			'serverStarted',
			`Server für @${domain} gestartet (SMTP: ${SMTP_PORT}, IMAP: ${IMAP_PORT})`
		);
	}

	public stop(): void {
		if (!this.serverRunning) return;
		this.closeAll();
		this.serverRunning = false;
		this.addLog('serverStopped', 'Server gestoppt');
	}

	public addAccount(username: string, password: string): void {
		const name = username.trim().toLowerCase();
		if (!isValidMailUsername(name)) {
			throw new Error('Benutzername: nur Buchstaben, Ziffern sowie . _ + - erlaubt.');
		}
		if (name === MAILER_DAEMON) throw new Error(`"${MAILER_DAEMON}" ist reserviert.`);
		if (!password) throw new Error('Bitte ein Passwort angeben.');
		if (this.findAccount(name)) throw new Error(`Das Konto "${name}" gibt es bereits.`);
		this.accounts.push({
			uuid: crypto.randomUUID(),
			username: name,
			password,
			uidValidity: Math.floor(Math.random() * 1_000_000_000) + 1,
			nextUid: 1,
			mailbox: []
		});
	}

	public removeAccount(uuid: string): void {
		this.accounts = this.accounts.filter((account) => account.uuid !== uuid);
	}

	public addressOf(account: MailAccount): string {
		return `${account.username}@${this.domain || '…'}`;
	}

	/** Gespeicherter Zustand: Domain und Konten; die Postfächer starten jedes Mal leer. */
	public toJSON() {
		return {
			domain: this.domain,
			serverRunning: this.serverRunning,
			accounts: this.accounts.map(({ uuid, username, password }) => ({ uuid, username, password }))
		};
	}

	public restore(data: Partial<ReturnType<EmailServerService['toJSON']>>): void {
		if (typeof data.domain === 'string') this.domain = data.domain;
		if (Array.isArray(data.accounts)) {
			this.accounts = data.accounts.map((account) => ({
				uuid: account.uuid ?? crypto.randomUUID(),
				username: account.username,
				password: account.password,
				uidValidity: Math.floor(Math.random() * 1_000_000_000) + 1,
				nextUid: 1,
				mailbox: []
			}));
		}
		if (!data.serverRunning) return;
		try {
			this.start();
		} catch (error) {
			this.addLog('error', error instanceof Error ? error.message : String(error));
		}
	}

	public dispose(): void {
		this.closeAll();
		this.serverRunning = false;
	}

	/** App wurde geschlossen: Server stoppen und alles zurücksetzen. */
	public shutdown(): void {
		this.dispose();
		this.domain = '';
		this.accounts = [];
		this.log = [];
	}

	private closeAll(): void {
		for (const release of this.releaseListeners.splice(0)) release();
		for (const session of this.sessions.splice(0)) session.abort();
	}

	private findAccount(username: string): MailAccount | undefined {
		const name = username.toLowerCase();
		return this.accounts.find((account) => account.username === name);
	}

	private isLocal(address: string): boolean {
		return domainOf(address) === this.domain;
	}

	private addLog(
		type: MailLogType,
		message: string,
		session?: TextConnection,
		protocol?: 'SMTP' | 'IMAP'
	): void {
		this.log.push({
			type,
			time: now(),
			message,
			ip: session?.remoteIp,
			port: session?.remotePort,
			protocol
		});
	}

	private accept(session: TextConnection, protocol: 'SMTP' | 'IMAP'): void {
		this.sessions.push(session);
		this.addLog('connectionOpened', 'Verbindung geöffnet', session, protocol);
		const run = protocol === 'SMTP' ? this.smtpSession(session) : this.imapSession(session);
		void run
			.catch(() => {
				// Verbindung abgebrochen oder vom Client beendet
			})
			.finally(() => {
				this.sessions = this.sessions.filter((s) => s !== session);
				if (this.serverRunning) {
					this.addLog('connectionClosed', 'Verbindung geschlossen', session, protocol);
				}
				session.abort();
			});
	}

	// ---------------------------------------------------------------------------------------------
	// SMTP (Port 25): Mails von Clients (mit Anmeldung) und anderen Servern annehmen
	// ---------------------------------------------------------------------------------------------

	private async smtpSession(session: TextConnection): Promise<void> {
		const reply = (line: string) => session.send(`${line}\r\n`);
		await reply(`220 ${this.domain} ESMTP Finn-Mail bereit`);

		let user: MailAccount | undefined;
		let from: string | undefined;
		let recipients: string[] = [];

		for (;;) {
			const line = await session.readLine();
			const [verb = '', ...rest] = line.split(' ');
			const argument = rest.join(' ');

			switch (verb.toUpperCase()) {
				case 'HELO':
					await reply(`250 ${this.domain}`);
					break;
				case 'EHLO':
					await reply(`250-${this.domain} grüßt ${argument || 'Unbekannt'}\r\n250 AUTH PLAIN`);
					break;
				case 'AUTH': {
					const [mechanism = '', token = ''] = argument.split(' ');
					const decoded = mechanism.toUpperCase() === 'PLAIN' ? decodeBase64(token) : undefined;
					const [, username = '', password = ''] = decoded?.split('\0') ?? [];
					const account = this.findAccount(username);
					if (account && account.password === password) {
						user = account;
						this.addLog('auth', `Anmeldung als "${account.username}"`, session, 'SMTP');
						await reply('235 2.7.0 Anmeldung erfolgreich');
					} else {
						this.addLog(
							'error',
							`Anmeldung fehlgeschlagen (Benutzer "${username}")`,
							session,
							'SMTP'
						);
						await reply('535 5.7.8 Benutzername oder Passwort falsch');
					}
					break;
				}
				case 'MAIL': {
					const address = extractAngleAddress(argument);
					if (address === undefined) {
						await reply('501 Syntax: MAIL FROM:<adresse>');
						break;
					}
					from = address;
					recipients = [];
					await reply('250 2.1.0 OK');
					break;
				}
				case 'RCPT': {
					const address = extractAngleAddress(argument);
					if (from === undefined) {
						await reply('503 Zuerst MAIL FROM senden');
					} else if (!address || !isValidEmail(address)) {
						await reply('501 Syntax: RCPT TO:<adresse>');
					} else if (this.isLocal(address)) {
						if (this.findAccount(localPartOf(address))) {
							recipients.push(address);
							await reply('250 2.1.5 OK');
						} else {
							this.addLog('error', `Postfach ${address} existiert nicht`, session, 'SMTP');
							await reply(`550 5.1.1 Postfach ${address} existiert nicht`);
						}
					} else if (user) {
						// Angemeldete Benutzer dürfen an fremde Domains senden (Weiterleitung/Relay)
						recipients.push(address);
						await reply('250 2.1.5 OK, wird weitergeleitet');
					} else {
						this.addLog(
							'error',
							`Weiterleitung an ${address} abgelehnt (nicht angemeldet)`,
							session,
							'SMTP'
						);
						await reply('554 5.7.1 Weiterleitung nicht erlaubt (nicht angemeldet)');
					}
					break;
				}
				case 'DATA': {
					if (from === undefined || recipients.length === 0) {
						await reply('503 Zuerst MAIL FROM und RCPT TO senden');
						break;
					}
					await reply('354 Nachricht eingeben, Ende mit <CRLF>.<CRLF>');
					const lines: string[] = [];
					for (;;) {
						const dataLine = await session.readLine();
						if (dataLine === '.') break;
						lines.push(unstuffLine(dataLine));
					}
					const message = parseMessage(lines.join('\r\n'));
					await reply('250 2.0.0 OK, Nachricht angenommen');
					this.addLog(
						'received',
						`Nachricht von ${from} an ${recipients.join(', ')}: "${message.subject}"`,
						session,
						'SMTP'
					);
					this.dispatch(from, recipients, message);
					from = undefined;
					recipients = [];
					break;
				}
				case 'RSET':
					from = undefined;
					recipients = [];
					await reply('250 OK');
					break;
				case 'NOOP':
					await reply('250 OK');
					break;
				case 'QUIT':
					await reply(`221 ${this.domain} beendet die Verbindung`);
					await session.close();
					return;
				default:
					await reply('502 5.5.2 Befehl unbekannt');
			}
		}
	}

	/** Verteilt eine angenommene Nachricht: eigene Postfächer direkt, fremde Domains per Relay. */
	private dispatch(from: string, recipients: string[], message: EmailMessage): void {
		const remote: Record<string, string[]> = {};
		for (const address of recipients) {
			if (this.isLocal(address)) {
				const account = this.findAccount(localPartOf(address));
				if (account) this.store(account, message);
			} else {
				(remote[domainOf(address)] ??= []).push(address);
			}
		}
		for (const [domain, addresses] of Object.entries(remote)) {
			void this.relay(domain, addresses, from, message);
		}
	}

	private store(account: MailAccount, message: EmailMessage): void {
		account.mailbox.push({ uid: account.nextUid++, message, receivedAt: mailDate() });
	}

	/** Server-zu-Server: Mailserver der Ziel-Domain per DNS (MX) suchen und per SMTP zustellen. */
	private async relay(
		domain: string,
		recipients: string[],
		from: string,
		message: EmailMessage
	): Promise<void> {
		try {
			this.addLog('relay', `Suche Mailserver für ${domain} (DNS, MX-Eintrag) …`);
			const mx = await this.dns.resolveMX(domain);
			const ip = mx.address ?? (await this.dns.resolveA(mx.mxDomain));
			if (!this.serverRunning) return;
			this.addLog('relay', `Leite an ${mx.mxDomain} (${ip}) weiter: ${recipients.join(', ')}`);

			const connection = await openTextConnection(this.tcp, ip, SMTP_PORT, 'SMTP');
			const result = await deliverViaSmtp(connection, {
				helo: this.domain,
				from,
				recipients,
				data: formatMessage(message)
			});
			if (result.accepted.length > 0) {
				this.addLog('relay', `Zugestellt an ${mx.mxDomain}: ${result.accepted.join(', ')}`);
			}
			for (const { address, reply } of result.rejected) {
				this.addLog('error', `${address} abgelehnt: ${reply.code} ${reply.text}`);
				this.bounce(from, [address], message, `${reply.code} ${reply.text}`);
			}
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			this.addLog('error', `Weiterleitung an ${domain} fehlgeschlagen: ${reason}`);
			this.bounce(from, recipients, message, reason);
		}
	}

	/** Unzustellbar: der (eigene) Absender bekommt eine Fehlermeldung ins Postfach. */
	private bounce(from: string, recipients: string[], original: EmailMessage, reason: string): void {
		if (!this.isLocal(from) || localPartOf(from) === MAILER_DAEMON) return;
		const account = this.findAccount(localPartOf(from));
		if (!account) return;
		this.store(account, {
			id: newMessageId(this.domain),
			from: `"Mail Delivery System" <${MAILER_DAEMON}@${this.domain}>`,
			to: [from],
			subject: `Unzustellbar: ${original.subject}`,
			date: mailDate(),
			body:
				`Ihre Nachricht konnte nicht zugestellt werden an:\n\n` +
				recipients.map((address) => `    ${address}`).join('\n') +
				`\n\nGrund: ${reason}\n\n` +
				`----- Ursprüngliche Nachricht -----\n` +
				`Betreff: ${original.subject}\nDatum: ${original.date}`
		});
	}

	// ---------------------------------------------------------------------------------------------
	// IMAP (Port 143, stark vereinfacht): Mails aus dem Postfach abrufen
	// ---------------------------------------------------------------------------------------------

	private async imapSession(session: TextConnection): Promise<void> {
		const send = (text: string) => session.send(text);
		await send(`* OK ${this.domain} IMAP4 bereit\r\n`);

		let user: MailAccount | undefined;
		let selected = false;

		for (;;) {
			const line = await session.readLine();
			const [tag = '*', verb = '', ...args] = imapTokens(line);

			switch (verb.toUpperCase()) {
				case 'CAPABILITY':
					await send(`* CAPABILITY IMAP4rev1\r\n${tag} OK CAPABILITY abgeschlossen\r\n`);
					break;
				case 'LOGIN': {
					const [username = '', password = ''] = args;
					const account = this.findAccount(username);
					if (account && account.password === password) {
						user = account;
						selected = false;
						this.addLog('auth', `Anmeldung als "${account.username}"`, session, 'IMAP');
						await send(`${tag} OK LOGIN erfolgreich\r\n`);
					} else {
						this.addLog(
							'error',
							`Anmeldung fehlgeschlagen (Benutzer "${username}")`,
							session,
							'IMAP'
						);
						await send(`${tag} NO [AUTHENTICATIONFAILED] Benutzername oder Passwort falsch\r\n`);
					}
					break;
				}
				case 'SELECT': {
					if (!user || !this.accounts.includes(user)) {
						await send(`${tag} NO Bitte zuerst anmelden\r\n`);
						break;
					}
					if ((args[0] ?? '').toUpperCase() !== 'INBOX') {
						await send(`${tag} NO Postfach unbekannt (nur INBOX)\r\n`);
						break;
					}
					selected = true;
					await send(
						`* ${user.mailbox.length} EXISTS\r\n` +
							`* OK [UIDVALIDITY ${user.uidValidity}] UIDs gültig\r\n` +
							`* OK [UIDNEXT ${user.nextUid}] Nächste UID\r\n` +
							`${tag} OK [READ-ONLY] SELECT abgeschlossen\r\n`
					);
					break;
				}
				case 'UID': {
					if (!user || !selected) {
						await send(`${tag} NO Zuerst anmelden und INBOX auswählen\r\n`);
						break;
					}
					if ((args[0] ?? '').toUpperCase() !== 'FETCH') {
						await send(`${tag} BAD Nur UID FETCH wird unterstützt\r\n`);
						break;
					}
					const [low, high] = this.parseUidRange(args[1] ?? '');
					const mails = user.mailbox.filter((mail) => mail.uid >= low && mail.uid <= high);
					for (const mail of mails) {
						const raw = formatMessage(mail.message);
						const length = new TextEncoder().encode(raw).length;
						const sequence = user.mailbox.indexOf(mail) + 1;
						await send(`* ${sequence} FETCH (UID ${mail.uid} BODY[] {${length}}\r\n${raw})\r\n`);
					}
					this.addLog(
						'fetch',
						`${mails.length} ${mails.length === 1 ? 'Nachricht' : 'Nachrichten'} an "${user.username}" übertragen`,
						session,
						'IMAP'
					);
					await send(`${tag} OK UID FETCH abgeschlossen\r\n`);
					break;
				}
				case 'NOOP':
					await send(`${tag} OK NOOP\r\n`);
					break;
				case 'LOGOUT':
					await send(`* BYE ${this.domain} beendet die Verbindung\r\n${tag} OK LOGOUT\r\n`);
					await session.close();
					return;
				default:
					await send(`${tag} BAD Befehl unbekannt\r\n`);
			}
		}
	}

	/** "5:*" -> [5, ∞], "3:7" -> [3, 7], "4" -> [4, 4] */
	private parseUidRange(range: string): [number, number] {
		const [start, end = start] = range.split(':');
		const low = Number.parseInt(start, 10);
		const high = end === '*' ? Number.POSITIVE_INFINITY : Number.parseInt(end, 10);
		if (Number.isNaN(low) || Number.isNaN(high)) return [1, 0];
		return [low, high];
	}
}
