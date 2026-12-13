import { afterEach, describe, expect, it } from 'vitest';
import type { DNSRecord, EmailAccount } from '$lib/engine/types';
import { NetworkBuilder, host, stopAll, waitFor } from './network';

afterEach(stopAll);

const records: DNSRecord[] = [
	{ uuid: '1', type: 'MX', domain: 'schule.de', mxDomain: 'mail.schule.de' },
	{ uuid: '2', type: 'A', domain: 'mail.schule.de', ip: '192.168.1.25' },
	{ uuid: '3', type: 'MX', domain: 'firma.de', mxDomain: 'mx.firma.de' },
	{ uuid: '4', type: 'A', domain: 'mx.firma.de', ip: '192.168.1.26' },
	{ uuid: '5', type: 'MX', domain: 'tot.de', mxDomain: 'mx.tot.de' },
	{ uuid: '6', type: 'A', domain: 'mx.tot.de', ip: '192.168.1.99' }
];

const anna: EmailAccount = {
	name: 'Anna',
	email: 'anna@schule.de',
	server: 'mail.schule.de',
	username: 'anna',
	password: 'geheim'
};
const bob: EmailAccount = {
	name: 'Bob',
	email: 'bob@firma.de',
	server: '192.168.1.26',
	username: 'bob',
	password: 'pw'
};

function mailNet() {
	const mailServer = (domain: string, accounts: [string, string][]) => ({
		type: 'email-server' as const,
		content: {
			domain,
			serverRunning: true,
			accounts: accounts.map(([username, password]) => ({ uuid: username, username, password }))
		}
	});
	return new NetworkBuilder()
		.host({
			name: 'Anna',
			ip: '192.168.1.1',
			dns: '192.168.1.53',
			apps: [{ type: 'email-client', content: { account: anna } }]
		})
		.host({
			name: 'Bob',
			ip: '192.168.1.2',
			dns: '192.168.1.53',
			apps: [{ type: 'email-client', content: { account: bob } }]
		})
		.host({
			name: 'MailSchule',
			ip: '192.168.1.25',
			dns: '192.168.1.53',
			apps: [
				mailServer('schule.de', [
					['anna', 'geheim'],
					['carl', 'x']
				])
			]
		})
		.host({
			name: 'MailFirma',
			ip: '192.168.1.26',
			dns: '192.168.1.53',
			apps: [mailServer('firma.de', [['bob', 'pw']])]
		})
		.host({
			name: 'DNS',
			ip: '192.168.1.53',
			apps: [{ type: 'dns', content: { serverRunning: true, recursiveResolution: false, records } }]
		})
		.switch('S1')
		.cable('Anna', 'S1')
		.cable('Bob', 'S1')
		.cable('MailSchule', 'S1')
		.cable('MailFirma', 'S1')
		.cable('DNS', 'S1');
}

const client = (name: string) => host(name).emailClient;
const mailbox = (server: string, user: string) =>
	host(server).emailServer.accounts.find((a) => a.username === user)!.mailbox;

describe('E-Mail', () => {
	it('stellt innerhalb derselben Domain zu und ruft per IMAP ab', async () => {
		mailNet().start();
		const sent = await client('Anna').send({
			to: 'carl@schule.de',
			subject: ' Hallo ',
			body: 'Zeile 1\n.\nZeile 3'
		});
		expect(client('Anna').status).toEqual({ type: 'success', text: 'E-Mail wurde gesendet.' });
		expect(sent).toBe(true);
		const stored = mailbox('MailSchule', 'carl');
		expect(stored).toHaveLength(1);
		expect(stored[0].message.subject).toBe('Hallo');
		// Punkt allein auf einer Zeile übersteht das SMTP-Dot-Stuffing
		expect(stored[0].message.body).toBe('Zeile 1\n.\nZeile 3');
		expect(stored[0].message.from).toContain('anna@schule.de');
		expect(client('Anna').sent).toHaveLength(1);
	});

	it('leitet an fremde Domains per MX-Eintrag weiter (Server zu Server)', async () => {
		mailNet().start();
		await client('Anna').send({ to: 'bob@firma.de', subject: 'Projekt', body: 'Hi Bob' });
		await waitFor(() => mailbox('MailFirma', 'bob').length === 1, 10000, 'nicht zugestellt');
		await client('Bob').fetch();
		expect(client('Bob').status).toEqual({ type: 'success', text: '1 neue E-Mail abgerufen.' });
		expect(client('Bob').inbox[0].message).toMatchObject({ subject: 'Projekt', body: 'Hi Bob' });
		expect(client('Bob').unreadCount).toBe(1);
		client('Bob').markRead(client('Bob').inbox[0]);
		expect(client('Bob').unreadCount).toBe(0);
		// erneuter Abruf holt nichts doppelt
		await client('Bob').fetch();
		expect(client('Bob').status?.text).toBe('Keine neuen E-Mails.');
		expect(client('Bob').inbox).toHaveLength(1);
		const relayLog = host('MailSchule')
			.emailServer.log.map((l) => l.message)
			.join('\n');
		expect(relayLog).toMatch(/Suche Mailserver für firma\.de/);
		expect(relayLog).toMatch(/Zugestellt an mx\.firma\.de/);
	});

	it('sendet an mehrere Empfänger und meldet teilweise Ablehnung', async () => {
		mailNet().start();
		const ok = await client('Anna').send({
			to: 'carl@schule.de, niemand@schule.de',
			subject: 'Rundmail',
			body: '-'
		});
		expect(ok).toBe(true);
		expect(client('Anna').status?.type).toBe('error');
		expect(client('Anna').status?.text).toMatch(/abgelehnt für: niemand@schule\.de/);
		expect(mailbox('MailSchule', 'carl')).toHaveLength(1);
	});

	it('lehnt unbekannte lokale Empfänger ab', async () => {
		mailNet().start();
		const ok = await client('Anna').send({ to: 'niemand@schule.de', subject: 'x', body: 'y' });
		expect(ok).toBe(false);
		expect(client('Anna').status?.text).toMatch(/Postfach niemand@schule\.de existiert nicht/);
	});

	it('schickt eine Unzustellbarkeitsmeldung, wenn das Postfach der fremden Domain fehlt', async () => {
		mailNet().start();
		await client('Anna').send({ to: 'niemand@firma.de', subject: 'Test', body: '-' });
		await waitFor(() => mailbox('MailSchule', 'anna').length === 1, 10000, 'kein Bounce');
		const bounce = mailbox('MailSchule', 'anna')[0].message;
		expect(bounce.subject).toBe('Unzustellbar: Test');
		expect(bounce.from).toContain('mailer-daemon@schule.de');
		expect(bounce.body).toMatch(/niemand@firma\.de/);
	});

	it('schickt eine Unzustellbarkeitsmeldung, wenn die Domain keinen MX-Eintrag hat', async () => {
		mailNet().start();
		await client('Anna').send({ to: 'x@gibtsnicht.de', subject: 'Test', body: '-' });
		await waitFor(() => mailbox('MailSchule', 'anna').length === 1, 10000, 'kein Bounce');
		expect(mailbox('MailSchule', 'anna')[0].message.body).toMatch(/NXDOMAIN/);
	});

	it('schickt eine Unzustellbarkeitsmeldung, wenn der Ziel-Mailserver nicht antwortet', async () => {
		mailNet().start();
		await client('Anna').send({ to: 'x@tot.de', subject: 'Test', body: '-' });
		await waitFor(() => mailbox('MailSchule', 'anna').length === 1, 20000, 'kein Bounce');
		expect(mailbox('MailSchule', 'anna')[0].message.subject).toBe('Unzustellbar: Test');
	});

	it('meldet falsches Passwort beim Senden, Abrufen und Prüfen', async () => {
		mailNet().start();
		const c = client('Anna');
		c.configure({ ...anna, password: 'falsch' });
		expect(await c.send({ to: 'carl@schule.de', subject: 'x', body: 'y' })).toBe(false);
		expect(c.status?.text).toMatch(/Benutzername oder Passwort falsch/);
		await c.fetch();
		expect(c.status?.text).toMatch(/Anmeldung fehlgeschlagen/);
		await expect(c.verify({ ...anna, password: 'falsch' })).rejects.toThrow(
			/Anmeldung fehlgeschlagen/
		);
		await expect(c.verify(anna)).resolves.toBeUndefined();
	});

	it('validiert Konto und Empfänger', async () => {
		mailNet().start();
		const c = client('Anna');
		expect(() => c.configure({ ...anna, name: ' ' })).toThrow(/Namen/);
		expect(() => c.configure({ ...anna, email: 'anna' })).toThrow(/E-Mail-Adresse/);
		expect(() => c.configure({ ...anna, server: '' })).toThrow(/SMTP-Servers/);
		expect(() => c.configure({ ...anna, username: '' })).toThrow(/Benutzernamen/);
		expect(() => c.configure({ ...anna, password: '' })).toThrow(/Passwort/);
		expect(await c.send({ to: '', subject: 'x', body: 'y' })).toBe(false);
		expect(c.status?.text).toMatch(/mindestens einen Empfänger/);
		expect(await c.send({ to: 'kaputt, carl@schule.de', subject: 'x', body: 'y' })).toBe(false);
		expect(c.status?.text).toBe('Ungültige Adresse: kaputt');
	});

	it('meldet einen Fehler, wenn der eigene Mailserver gestoppt ist', async () => {
		mailNet().start();
		host('MailSchule').emailServer.stop();
		expect(await client('Anna').send({ to: 'carl@schule.de', subject: 'x', body: 'y' })).toBe(
			false
		);
		expect(client('Anna').status?.type).toBe('error');
	});

	it('meldet einen Fehler, wenn der Servername nicht aufgelöst werden kann', async () => {
		mailNet().start();
		client('Anna').configure({ ...anna, server: 'mail.gibtsnicht.de' });
		await client('Anna').fetch();
		expect(client('Anna').status?.type).toBe('error');
	});

	it('beginnt den Posteingang neu, wenn ein anderes Konto eingerichtet wird', async () => {
		mailNet().start();
		await client('Anna').send({ to: 'bob@firma.de', subject: 'x', body: 'y' });
		await waitFor(() => mailbox('MailFirma', 'bob').length === 1, 10000);
		await client('Bob').fetch();
		expect(client('Bob').inbox).toHaveLength(1);
		client('Bob').configure({ ...bob, name: 'Bob B.' }); // gleiches Konto -> bleibt
		expect(client('Bob').inbox).toHaveLength(1);
		client('Bob').configure({ ...bob, username: 'robert' });
		expect(client('Bob').inbox).toHaveLength(0);
	});

	it('prüft Server-Einstellungen und Konten', () => {
		mailNet().start();
		const server = host('MailSchule').emailServer;
		expect(() => server.start()).toThrow(/läuft bereits/);
		expect(() => server.addAccount('anna', 'x')).toThrow(/gibt es bereits/);
		expect(() => server.addAccount('ANNA', 'x')).toThrow(/gibt es bereits/);
		expect(() => server.addAccount('mailer-daemon', 'x')).toThrow(/reserviert/);
		expect(() => server.addAccount('a b', 'x')).toThrow(/Benutzername/);
		expect(() => server.addAccount('neu', '')).toThrow(/Passwort/);
		server.stop();
		server.domain = '';
		expect(() => server.start()).toThrow(/Mail-Domain angeben/);
		server.domain = 'kein domain';
		expect(() => server.start()).toThrow(/keine gültige Mail-Domain/);
		server.domain = ' Schule.DE ';
		server.start();
		expect(server.domain).toBe('schule.de');
	});

	it('setzt beim Schließen der Apps alles zurück', () => {
		mailNet().start();
		const server = host('MailSchule');
		server.currentApp = 'email-server';
		server.closeCurrentApp();
		expect(server.emailServer.serverRunning).toBe(false);
		expect(server.emailServer.accounts).toEqual([]);
		const c = host('Anna');
		c.currentApp = 'email-client';
		c.closeCurrentApp();
		expect(c.emailClient.account).toBeNull();
	});
});
