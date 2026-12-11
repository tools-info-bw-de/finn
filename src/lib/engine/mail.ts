/**
 * Gemeinsame Grundlagen für E-Mail: Nachrichtenformat (vereinfachtes RFC 5322), Adressen und
 * Hilfsfunktionen für SMTP (Versand) und IMAP (Abruf).
 */

export const SMTP_PORT = 25;
export const IMAP_PORT = 143;

/** Eine E-Mail, wie sie Client und Server speichern. */
export interface EmailMessage {
	id: string; // Message-ID (ohne spitze Klammern)
	from: string; // From-Header, z. B. "Anna" <anna@schule.de>
	to: string[]; // Empfängeradressen
	subject: string;
	date: string; // Date-Header
	body: string;
	inReplyTo?: string; // Message-ID der beantworteten Mail
}

const MAIL_DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
const LOCAL_PART = /^[a-z0-9._+-]+$/i;

export function isValidMailDomain(domain: string): boolean {
	return MAIL_DOMAIN.test(domain.trim());
}

export function isValidMailUsername(username: string): boolean {
	return LOCAL_PART.test(username.trim());
}

export function isValidEmail(address: string): boolean {
	const parts = address.trim().split('@');
	return parts.length === 2 && isValidMailUsername(parts[0]) && isValidMailDomain(parts[1]);
}

/** Domain-Teil einer Adresse (klein geschrieben). */
export function domainOf(address: string): string {
	return (address.split('@')[1] ?? '').trim().toLowerCase();
}

/** Lokaler Teil einer Adresse (vor dem @, klein geschrieben). */
export function localPartOf(address: string): string {
	return (address.split('@')[0] ?? '').trim().toLowerCase();
}

/** Zerlegt eine Empfängerliste ("a@x.de, b@y.de; c@z.de") in einzelne Adressen. */
export function splitRecipients(value: string): string[] {
	return value
		.split(/[,;]/)
		.map((part) => parseAddress(part).email)
		.filter((part) => part !== '');
}

/** "Anna" <anna@schule.de> */
export function formatAddress(name: string, email: string): string {
	const cleanName = name.replace(/["<>]/g, '').trim();
	return cleanName ? `"${cleanName}" <${email}>` : email;
}

/** Liest Name und Adresse aus "Anna" <anna@schule.de>, Anna <anna@schule.de> oder anna@schule.de. */
export function parseAddress(value: string): { name: string; email: string } {
	const match = /^\s*"?([^"<]*?)"?\s*<([^>]*)>\s*$/.exec(value);
	if (match) return { name: match[1].trim(), email: match[2].trim() };
	return { name: '', email: value.trim() };
}

/** Anzeigename einer Adresse (oder die Adresse selbst, wenn kein Name angegeben ist). */
export function displayName(value: string): string {
	const { name, email } = parseAddress(value);
	return name || email;
}

/** Adresse aus einem SMTP-Argument wie "FROM:<anna@schule.de>". */
export function extractAngleAddress(argument: string): string | undefined {
	const match = /<([^>]*)>/.exec(argument);
	if (match) return match[1].trim();
	const plain = argument.split(':').slice(1).join(':').trim();
	return plain || undefined;
}

export function mailDate(date = new Date()): string {
	return date.toUTCString().replace('GMT', '+0000');
}

export function newMessageId(domain: string): string {
	return `${crypto.randomUUID()}@${domain || 'localhost'}`;
}

function normalizeNewlines(text: string): string {
	return text.replace(/\r\n|\r|\n/g, '\r\n');
}

/** Wandelt eine Nachricht in den Text um, der per SMTP (DATA) bzw. IMAP übertragen wird. */
export function formatMessage(message: EmailMessage): string {
	const headers = [
		`From: ${message.from}`,
		`To: ${message.to.join(', ')}`,
		`Subject: ${message.subject}`,
		`Date: ${message.date}`,
		`Message-ID: <${message.id}>`
	];
	if (message.inReplyTo) headers.push(`In-Reply-To: <${message.inReplyTo}>`);
	headers.push('Content-Type: text/plain; charset=utf-8');
	return `${headers.join('\r\n')}\r\n\r\n${normalizeNewlines(message.body)}`;
}

/** Liest eine übertragene Nachricht (Kopfzeilen + Leerzeile + Text). */
export function parseMessage(raw: string): EmailMessage {
	const text = normalizeNewlines(raw);
	const split = text.indexOf('\r\n\r\n');
	const head = split === -1 ? text : text.slice(0, split);
	const body = split === -1 ? '' : text.slice(split + 4);

	const headers: Record<string, string> = {};
	let last = '';
	for (const line of head.split('\r\n')) {
		if (/^[ \t]/.test(line) && last) {
			headers[last] += ' ' + line.trim(); // gefaltete Kopfzeile
			continue;
		}
		const colon = line.indexOf(':');
		if (colon <= 0) continue;
		last = line.slice(0, colon).trim().toLowerCase();
		headers[last] = line.slice(colon + 1).trim();
	}

	const stripAngles = (value: string | undefined) => value?.replace(/^<|>$/g, '').trim();
	return {
		id: stripAngles(headers['message-id']) || crypto.randomUUID(),
		from: headers['from'] ?? '',
		to: headers['to'] ? splitRecipients(headers['to']) : [],
		subject: headers['subject'] ?? '',
		date: headers['date'] ?? '',
		body: body.replace(/\r\n/g, '\n'),
		inReplyTo: stripAngles(headers['in-reply-to']) || undefined
	};
}

/** SMTP DATA: Zeilen, die mit "." beginnen, bekommen einen zweiten Punkt; Ende mit <CRLF>.<CRLF> */
export function dotStuff(text: string): string {
	const stuffed = normalizeNewlines(text)
		.split('\r\n')
		.map((line) => (line.startsWith('.') ? '.' + line : line))
		.join('\r\n');
	return `${stuffed}\r\n.\r\n`;
}

/** Gegenstück zu dotStuff für eine einzelne empfangene Zeile. */
export function unstuffLine(line: string): string {
	return line.startsWith('..') ? line.slice(1) : line;
}

export function encodeBase64(text: string): string {
	let binary = '';
	for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
	return btoa(binary);
}

export function decodeBase64(value: string): string | undefined {
	try {
		const binary = atob(value.trim());
		return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
	} catch {
		return undefined;
	}
}

/** IMAP: Zeichenkette in Anführungszeichen (für Benutzername/Passwort mit Leerzeichen). */
export function imapQuote(value: string): string {
	return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** IMAP: zerlegt eine Befehlszeile in Wörter, Text in Anführungszeichen bleibt zusammen. */
export function imapTokens(line: string): string[] {
	const tokens: string[] = [];
	const pattern = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(line))) {
		tokens.push(match[1] !== undefined ? match[1].replace(/\\(.)/g, '$1') : match[2]);
	}
	return tokens;
}

/** Kurzer Text für den Sniffer/das Sequenzdiagramm: erste Zeile bzw. Betreff einer Nachricht. */
export function mailShortText(text: string): string {
	const subject = /(?:^|\r\n)Subject: ?([^\r\n]*)/.exec(text);
	if (subject && /\r\n\r\n/.test(text)) {
		const fetch = /^\* \d+ FETCH/.exec(text);
		return `${fetch ? 'E-Mail abgerufen' : 'E-Mail-Inhalt'}: "${subject[1]}"`;
	}
	if (/^AUTH PLAIN /i.test(text)) return 'AUTH PLAIN (Benutzername + Passwort, Base64)';
	const login = /^(\S+) LOGIN /i.exec(text);
	if (login) return `${login[1]} LOGIN (Benutzername + Passwort)`;
	return text.split(/\r?\n/)[0];
}
