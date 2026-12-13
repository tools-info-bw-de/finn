import { describe, expect, it } from 'vitest';
import {
	decodeBase64,
	displayName,
	domainOf,
	dotStuff,
	encodeBase64,
	extractAngleAddress,
	formatAddress,
	formatMessage,
	imapQuote,
	imapTokens,
	isValidEmail,
	isValidMailDomain,
	localPartOf,
	parseAddress,
	parseMessage,
	splitRecipients,
	unstuffLine,
	type EmailMessage
} from '$lib/engine/mail';

describe('Adressen', () => {
	it.each(['anna@schule.de', 'a.b+c_d-e@x-y.de', ' anna@schule.de ', 'A@B'])('%s ist gültig', (a) =>
		expect(isValidEmail(a)).toBe(true)
	);

	it.each([
		'',
		'anna',
		'anna@',
		'@schule.de',
		'a@@b.de',
		'a b@c.de',
		'anna@schule..de',
		'anna@-x.de',
		'ä@x.de'
	])('"%s" ist ungültig', (a) => expect(isValidEmail(a)).toBe(false));

	it('prüft Mail-Domains', () => {
		expect(isValidMailDomain('schule.de')).toBe(true);
		expect(isValidMailDomain('localhost')).toBe(true);
		expect(isValidMailDomain('schule.de.')).toBe(false);
		expect(isValidMailDomain('kein domain')).toBe(false);
	});

	it('zerlegt Adressen', () => {
		expect(domainOf('Anna@Schule.DE')).toBe('schule.de');
		expect(localPartOf('Anna@Schule.DE')).toBe('anna');
		expect(domainOf('ohne-at')).toBe('');
		expect(parseAddress('"Anna A." <anna@schule.de>')).toEqual({
			name: 'Anna A.',
			email: 'anna@schule.de'
		});
		expect(parseAddress('Anna <anna@schule.de>')).toEqual({
			name: 'Anna',
			email: 'anna@schule.de'
		});
		expect(parseAddress(' anna@schule.de ')).toEqual({ name: '', email: 'anna@schule.de' });
		expect(displayName('"Anna" <anna@schule.de>')).toBe('Anna');
		expect(displayName('anna@schule.de')).toBe('anna@schule.de');
	});

	it('entfernt problematische Zeichen aus Anzeigenamen', () => {
		expect(formatAddress('Anna "die <Große>"', 'a@b.de')).toBe('"Anna die Große" <a@b.de>');
		expect(formatAddress('  ', 'a@b.de')).toBe('a@b.de');
	});

	it('trennt Empfängerlisten an Komma und Semikolon', () => {
		expect(splitRecipients('a@x.de, "B" <b@y.de>; c@z.de,, ')).toEqual([
			'a@x.de',
			'b@y.de',
			'c@z.de'
		]);
		expect(splitRecipients('')).toEqual([]);
	});

	it('liest Adressen aus SMTP-Argumenten', () => {
		expect(extractAngleAddress('FROM:<anna@schule.de>')).toBe('anna@schule.de');
		expect(extractAngleAddress('TO: bob@firma.de')).toBe('bob@firma.de');
		expect(extractAngleAddress('FROM:<>')).toBe('');
		expect(extractAngleAddress('FROM:')).toBeUndefined();
	});
});

describe('Nachrichten', () => {
	const message: EmailMessage = {
		id: 'abc@schule.de',
		from: '"Anna" <anna@schule.de>',
		to: ['bob@firma.de', 'carl@schule.de'],
		subject: 'Grüße – äöü',
		date: 'Sun, 13 Dec 2026 10:00:00 +0000',
		body: 'Hallo\n.\n..zwei Punkte\r\nEnde',
		inReplyTo: 'vorher@firma.de'
	};

	it('übersteht Formatieren und Einlesen unverändert', () => {
		const parsed = parseMessage(formatMessage(message));
		expect(parsed).toEqual({ ...message, body: 'Hallo\n.\n..zwei Punkte\nEnde' });
	});

	it('liest gefaltete Kopfzeilen und fehlende Felder', () => {
		const parsed = parseMessage('Subject: Teil 1\r\n  Teil 2\r\nX: y\r\n\r\nText');
		expect(parsed.subject).toBe('Teil 1 Teil 2');
		expect(parsed.from).toBe('');
		expect(parsed.to).toEqual([]);
		expect(parsed.id).toMatch(/^[0-9a-f-]{36}$/);
		expect(parsed.inReplyTo).toBeUndefined();
		expect(parseMessage('Subject: nur Kopf').body).toBe('');
	});

	it('maskiert Punkte am Zeilenanfang für SMTP (Dot-Stuffing) und macht es rückgängig', () => {
		const stuffed = dotStuff('.\n..a\nb');
		expect(stuffed).toBe('..\r\n...a\r\nb\r\n.\r\n');
		const lines = stuffed.split('\r\n').slice(0, -2).map(unstuffLine);
		expect(lines).toEqual(['.', '..a', 'b']);
	});

	it('kodiert Base64 mit Umlauten und erkennt kaputtes Base64', () => {
		expect(decodeBase64(encodeBase64('\0anna\0pässwört 🙂'))).toBe('\0anna\0pässwört 🙂');
		expect(decodeBase64('%%%')).toBeUndefined();
	});

	it('quotet IMAP-Werte und zerlegt Befehle', () => {
		const password = 'a "b" \\ c';
		expect(imapTokens(`A1 LOGIN ${imapQuote('anna')} ${imapQuote(password)}`)).toEqual([
			'A1',
			'LOGIN',
			'anna',
			password
		]);
		expect(imapTokens('  A2   SELECT INBOX ')).toEqual(['A2', 'SELECT', 'INBOX']);
		expect(imapTokens('A3 LOGIN "" x')).toEqual(['A3', 'LOGIN', '', 'x']);
	});
});
