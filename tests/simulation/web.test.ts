import { afterEach, describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import type { TCPConnection } from '$lib/engine/services/TCPService';
import type { DNSRecord } from '$lib/engine/types';
import { NetworkBuilder, host, stopAll, waitFor } from './network';

afterEach(stopAll);

// Der Browser zerlegt HTML mit DOMParser. Nur diesen aus jsdom übernehmen: Eine komplette
// jsdom-Umgebung hätte eigene Uint8Array-Klassen, an denen die instanceof-Prüfungen scheitern.
globalThis.DOMParser ??= new JSDOM().window.DOMParser;

const records: DNSRecord[] = [
	{ uuid: '1', type: 'A', domain: 'www.schule.de', ip: '192.168.1.80' },
	{ uuid: '2', type: 'A', domain: 'blog.schule.de', ip: '192.168.1.80' },
	{ uuid: '3', type: 'A', domain: 'falsch.schule.de', ip: '192.168.1.80' },
	{ uuid: '4', type: 'A', domain: 'tot.schule.de', ip: '192.168.1.99' }
];

function lan(webServer: Record<string, unknown> = { serverRunning: true }) {
	return new NetworkBuilder()
		.host({
			name: 'Client',
			ip: '192.168.1.1',
			dns: '192.168.1.53',
			apps: [{ type: 'web-browser', content: {} }]
		})
		.host({ name: 'Web', ip: '192.168.1.80', apps: [{ type: 'web-server', content: webServer }] })
		.host({
			name: 'DNS',
			ip: '192.168.1.53',
			apps: [{ type: 'dns', content: { serverRunning: true, recursiveResolution: false, records } }]
		})
		.switch('S1')
		.cable('Client', 'S1')
		.cable('Web', 'S1')
		.cable('DNS', 'S1');
}

const browser = () => host('Client').webBrowser;

async function open(url: string) {
	await browser().navigate(url);
	return browser();
}

/** Schickt eine beliebige Anfrage direkt an Port 80 und liefert die rohe Antwort. */
async function rawRequest(text: string): Promise<string> {
	const connection = await new Promise<TCPConnection>((resolve, reject) =>
		host('Client').tcp.connect('192.168.1.80', 80, resolve, reject)
	);
	let bytes = new Uint8Array(0);
	connection.onData((chunk) => {
		const joined = new Uint8Array(bytes.length + chunk.length);
		joined.set(bytes);
		joined.set(chunk, bytes.length);
		bytes = joined;
	});
	connection.send(new TextEncoder().encode(text));
	const complete = () => {
		const response = new TextDecoder().decode(bytes);
		const headerEnd = response.indexOf('\r\n\r\n');
		if (headerEnd < 0) return false;
		const length = /content-length:\s*(\d+)/i.exec(response.slice(0, headerEnd));
		const headerBytes = new TextEncoder().encode(response.slice(0, headerEnd + 4)).length;
		return !length || text.startsWith('HEAD ') || bytes.length - headerBytes >= Number(length[1]);
	};
	await waitFor(complete, 10000, `keine vollständige Antwort auf ${JSON.stringify(text)}`);
	return new TextDecoder().decode(bytes);
}

describe('Webserver und Browser (HTTP)', () => {
	it('zeigt die Standard-Website samt CSS und Bild', async () => {
		lan().start();
		const b = await open('www.schule.de');
		expect(b.error).toBeNull();
		expect(b.url).toBe('http://www.schule.de/');
		expect(b.document).toContain('<!DOCTYPE html>');
		expect(b.resources.map((r) => [r.kind, r.status])).toEqual([
			['stylesheet', 'done'],
			['image', 'done']
		]);
		expect(b.resources[1].content).toMatch(/^data:image\/jpeg;base64,/);
		const log = host('Web')
			.webServer.log.map((l) => l.line)
			.join('\n');
		expect(log).toContain('"GET / HTTP/1.1" 200');
		expect(log).toContain('"GET /style.css HTTP/1.1" 200');
	});

	it('funktioniert auch mit IP-Adresse statt Namen', async () => {
		lan().start();
		const b = await open('http://192.168.1.80/');
		expect(b.error).toBeNull();
		expect(b.document).toContain('<html');
	});

	it('zeigt 404 für fehlende Dateien', async () => {
		lan().start();
		const b = await open('www.schule.de/gibtsnicht.html');
		expect(b.error).toMatchObject({ type: '404', title: '404 Not Found' });
		expect(host('Web').webServer.log.some((l) => l.line.includes('Datei nicht gefunden'))).toBe(
			true
		);
	});

	it('zeigt Textdateien als Text an und liefert Unterverzeichnisse mit index.html aus', async () => {
		lan().start();
		const fs = host('Web').fileSystem;
		fs.writeFile('/var/www/html/info.txt', '<b>kein HTML</b>');
		fs.writeFile('/var/www/html/sub/index.html', '<h1>Unterseite</h1>');
		let b = await open('www.schule.de/info.txt');
		expect(b.document).toContain('&lt;b&gt;kein HTML&lt;/b&gt;');
		b = await open('www.schule.de/sub/');
		expect(b.document).toContain('Unterseite');
	});

	it('dekodiert Umlaute und Leerzeichen in Pfaden', async () => {
		lan().start();
		host('Web').fileSystem.writeFile('/var/www/html/über uns.html', '<p>Über uns</p>');
		const b = await open('www.schule.de/über uns.html');
		expect(b.error).toBeNull();
		expect(b.document).toContain('Über uns');
	});

	it('meldet „Server nicht gefunden“ bei unbekannter Domain', async () => {
		lan().start();
		const b = await open('unbekannt.schule.de');
		expect(b.error).toMatchObject({ type: 'dns', title: 'Server nicht gefunden' });
	});

	it('meldet Verbindungsfehler, wenn der Webserver gestoppt ist', async () => {
		lan({ serverRunning: false }).start();
		const b = await open('www.schule.de');
		expect(b.error?.type).toBe('connection');
	});

	it('meldet Verbindungsfehler, wenn unter der IP kein Rechner antwortet', async () => {
		lan().start();
		const b = await open('tot.schule.de');
		expect(b.error?.type).toBe('connection');
	});

	it('lehnt ungültige Adressen, fremde Protokolle und Ports ab', async () => {
		lan().start();
		expect((await open('   ')).error).toMatchObject({ type: '400', title: 'Ungültige URL' });
		expect((await open('ftp://www.schule.de')).error?.title).toMatch(/Protokoll/);
		expect((await open('http://www.schule.de:8080/')).error?.title).toBe('Nicht unterstützt');
		expect((await open('http://')).error?.type).toBe('400');
	});

	it('wählt per Host-Header den passenden VHost', async () => {
		lan({ serverRunning: true, useVHosts: true }).start();
		const web = host('Web').webServer;
		web.addVHost('blog.schule.de', 'blog');
		expect(() => web.addVHost('BLOG.schule.de', 'blog2')).toThrow(/existiert bereits/);
		expect(() => web.addVHost('', 'x')).toThrow(/Hostnamen/);
		expect(() => web.addVHost('x.de', '../../etc')).toThrow(/Unterverzeichnis/);

		const blog = await open('blog.schule.de');
		expect(blog.document).toContain('blog.schule.de');
		expect(blog.document).toContain('/var/www/blog');
		// unbekannter Host -> Standard-Verzeichnis
		const other = await open('www.schule.de');
		expect(other.document).not.toContain('/var/www/blog');
	});

	it('beantwortet fehlerhafte Anfragen mit passenden Statuscodes', async () => {
		lan().start();
		host('Web').fileSystem.writeFile('/var/www/geheim.txt', 'geheim');
		expect(await rawRequest('POST / HTTP/1.1\r\nHost: x\r\n\r\n')).toMatch(
			/^HTTP\/1\.1 405 .*\r\n[\s\S]*Allow: GET, HEAD/
		);
		expect(await rawRequest('GET / HTTP/2.0\r\n\r\n')).toMatch(/^HTTP\/1\.1 505/);
		expect(await rawRequest('GET index.html HTTP/1.1\r\n\r\n')).toMatch(/^HTTP\/1\.1 400/);
		expect(await rawRequest('GET /%E0%A4%A HTTP/1.1\r\n\r\n')).toMatch(/^HTTP\/1\.1 400/);
		expect(await rawRequest('Quatsch\r\n\r\n')).toMatch(/^HTTP\/1\.1 400/);
		// Verzeichnis-Traversal aus dem Webverzeichnis heraus
		expect(await rawRequest('GET /../geheim.txt HTTP/1.1\r\n\r\n')).toMatch(/^HTTP\/1\.1 403/);
		expect(await rawRequest('GET /%2e%2e/geheim.txt HTTP/1.1\r\n\r\n')).toMatch(/^HTTP\/1\.1 403/);
		// HEAD liefert nur den Kopf
		const head = await rawRequest('HEAD / HTTP/1.0\r\n\r\n');
		expect(head).toMatch(/^HTTP\/1\.1 200/);
		expect(head.split('\r\n\r\n')[1]).toBe('');
		// absolute Form
		expect(await rawRequest('GET http://www.schule.de/style.css HTTP/1.1\r\n\r\n')).toMatch(
			/^HTTP\/1\.1 200[\s\S]*text\/css/
		);
	});

	it('verwirft beim Schließen der App das Webverzeichnis', async () => {
		lan().start();
		const web = host('Web');
		web.currentApp = 'web-server';
		web.closeCurrentApp();
		expect(web.fileSystem.isDirectory('/var/www')).toBe(false);
		expect(web.webServer.serverRunning).toBe(false);
		// Neu öffnen bringt die Standard-Website wieder mit
		web.openApp('web-server');
		expect(web.fileSystem.isFile('/var/www/html/index.html')).toBe(true);
	});

	it('bricht das Laden ab und behält die schon geladene Seite', async () => {
		lan().start();
		const b = browser();
		const loading = b.navigate('www.schule.de');
		await waitFor(() => b.document !== null && b.resources.some((r) => r.status === 'loading'));
		const page = b.document;
		b.stop();
		expect(b.loading).toBe(false);
		expect(b.currentRequest).toBeNull();
		expect(b.error).toBeNull();
		expect(b.document).toBe(page);
		expect(b.resources.some((r) => r.status === 'loading' || r.status === 'pending')).toBe(false);
		await loading; // der abgebrochene Aufruf endet, ohne etwas zu überschreiben
		expect(b.document).toBe(page);
		expect(b.error).toBeNull();
	});

	it('zeigt „Laden abgebrochen“, wenn noch nichts angezeigt wurde', async () => {
		lan().start();
		const b = browser();
		const loading = b.navigate('www.schule.de');
		b.stop();
		await loading;
		expect(b.error).toMatchObject({ type: 'aborted', title: 'Laden abgebrochen' });
		expect(b.loading).toBe(false);
		b.stop(); // nochmal: nichts passiert
		expect(b.error?.type).toBe('aborted');
	});

	it('kann während des Ladens direkt eine andere Seite aufrufen', async () => {
		lan().start();
		const b = browser();
		void b.navigate('www.schule.de');
		await waitFor(() => b.document !== null && b.resources.some((r) => r.status === 'loading'));
		await b.navigate('gibtsnicht.schule.de');
		expect(b.error?.type).toBe('dns');
		expect(b.loading).toBe(false);
		// danach funktioniert der Browser normal weiter
		await b.navigate('www.schule.de');
		expect(b.error).toBeNull();
		expect(b.resources.every((r) => r.status === 'done')).toBe(true);
	});

	it('verhindert doppelten Start', () => {
		lan().start();
		expect(() => host('Web').webServer.start()).toThrow(/läuft bereits/);
	});
});

describe('HTTPS', () => {
	function https(names = 'www.schule.de, blog.schule.de, 192.168.1.80') {
		lan().start();
		host('Web').webServer.enableHttps(names);
	}

	it('leitet http:// auf https:// um und baut eine TLS-Verbindung auf', async () => {
		https();
		const b = await open('www.schule.de');
		expect(b.error).toBeNull();
		expect(b.tlsWarning).toBeNull();
		expect(b.url).toBe('https://www.schule.de/');
		expect(b.tlsSessions['www.schule.de']).toBeDefined();
		expect(b.resources.every((r) => r.status === 'done')).toBe(true);
	});

	it('funktioniert über die IP-Adresse, wenn sie im Zertifikat steht', async () => {
		https();
		const b = await open('https://192.168.1.80/');
		expect(b.error).toBeNull();
		expect(b.tlsWarning).toBeNull();
	});

	it('warnt bei falschem Namen und lädt nach Bestätigung trotzdem', async () => {
		https();
		const b = await open('https://falsch.schule.de/');
		expect(b.tlsWarning?.problems.join(' ')).toMatch(/nicht für falsch\.schule\.de/);
		expect(b.document).toBeNull();
		b.acceptRiskAndContinue();
		await waitFor(() => !b.loading && b.document !== null, 10000);
		expect(b.tlsWarning).toBeNull();
		expect(b.error).toBeNull();
	});

	it('warnt, wenn das Gerät der Root-CA nicht vertraut', async () => {
		https();
		browser().trustRootCA = false;
		const b = await open('https://www.schule.de/');
		expect(b.tlsWarning?.problems.join(' ')).toMatch(/nicht als vertrauenswürdig/);
	});

	it('warnt erneut, nachdem die App geschlossen wurde', async () => {
		https();
		let b = await open('https://falsch.schule.de/');
		b.acceptRiskAndContinue();
		await waitFor(() => !b.loading && b.document !== null, 10000);
		host('Client').currentApp = 'web-browser';
		host('Client').closeCurrentApp();
		host('Client').openApp('web-browser');
		b = await open('https://falsch.schule.de/');
		expect(b.tlsWarning).not.toBeNull();
	});

	it('antwortet auf eine unverschlüsselte Anfrage an Port 443 mit einem TLS-Alert', async () => {
		https();
		const connection = await new Promise<TCPConnection>((resolve, reject) =>
			host('Client').tcp.connect('192.168.1.80', 443, resolve, reject)
		);
		const received: Uint8Array[] = [];
		let closed = false;
		connection.onData((chunk) => received.push(chunk));
		connection.onClose(() => (closed = true));
		connection.onError(() => (closed = true));
		connection.send(new TextEncoder().encode('GET / HTTP/1.1\r\n\r\n'));
		await waitFor(() => received.length > 0 || closed, 10000);
		expect(received[0]?.[0]).toBe(21); // Record-Typ Alert
	});

	it('lehnt ungültige Zertifikatsnamen ab', () => {
		lan().start();
		const web = host('Web').webServer;
		expect(() => web.enableHttps('')).toThrow(/mindestens einen Namen/);
		expect(() => web.enableHttps(' , ; ')).toThrow(/mindestens einen Namen/);
		expect(() => web.enableHttps('www.schule.de, -kaputt-.de')).toThrow(/kein gültiger Hostname/);
		expect(() => web.enableHttps('ä.de')).toThrow(/kein gültiger Hostname/);
		expect(web.httpsEnabled).toBe(false);
	});

	it('ist nach dem Deaktivieren wieder per HTTP erreichbar', async () => {
		https();
		host('Web').webServer.disableHttps();
		const b = await open('www.schule.de');
		expect(b.url).toBe('http://www.schule.de/');
		expect(b.error).toBeNull();
		expect((await open('https://www.schule.de/')).error?.type).toBe('connection');
	});
});
