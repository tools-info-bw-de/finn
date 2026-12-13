import { describe, expect, it } from 'vitest';
import {
	BrowserError,
	buildGetRequest,
	errorTypeForStatus,
	escapeHtml,
	isResponseComplete,
	mimeType,
	normalizeHostname,
	parseBrowserUrl,
	parseHttpResponse,
	parseRequest,
	toDataUri,
	vhostDocumentRoot
} from '$lib/engine/http';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('URL-Eingabe im Browser', () => {
	it('ergänzt http:// und entfernt Anker', () => {
		expect(parseBrowserUrl('www.schule.de').href).toBe('http://www.schule.de/');
		expect(parseBrowserUrl('  WWW.Schule.de/a b#x ').href).toBe('http://www.schule.de/a%20b');
		expect(parseBrowserUrl('https://10.0.0.1/?q=1').href).toBe('https://10.0.0.1/?q=1');
	});

	it('löst relative Links gegen die Seite auf', () => {
		expect(parseBrowserUrl('bild.png', 'http://a.de/dir/seite.html').href).toBe(
			'http://a.de/dir/bild.png'
		);
		expect(parseBrowserUrl('../x.css', 'http://a.de/dir/seite.html').href).toBe(
			'http://a.de/x.css'
		);
		expect(parseBrowserUrl('//b.de/y', 'https://a.de/').href).toBe('https://b.de/y');
	});

	it('lässt Standard-Ports zu, andere nicht', () => {
		expect(parseBrowserUrl('http://a.de:80/').href).toBe('http://a.de/');
		expect(parseBrowserUrl('https://a.de:443/').href).toBe('https://a.de/');
		expect(() => parseBrowserUrl('http://a.de:443/')).toThrow(BrowserError);
		expect(() => parseBrowserUrl('a.de:8080')).toThrow(/Standard-Ports/);
	});

	it.each(['', '   ', 'http://', 'http://a b.de/'])('lehnt "%s" ab', (input) => {
		expect(() => parseBrowserUrl(input)).toThrow(BrowserError);
	});

	it.each(['ftp://a.de', 'file:///etc/passwd', 'javascript://alert(1)', 'javascript:alert(1)'])(
		'lehnt das Protokoll von %s ab',
		(input) => {
			expect(() => parseBrowserUrl(input)).toThrow(BrowserError);
		}
	);

	it('nennt bei fremden Protokollen den Grund', () => {
		const error = (() => {
			try {
				parseBrowserUrl('ftp://a.de');
			} catch (e) {
				return e as BrowserError;
			}
		})();
		expect(error?.title).toBe('Protokoll "ftp:" nicht unterstützt');
		expect(error?.message).toBe('Nur http:// und https:// werden unterstützt.');
	});

	it('baut eine minimale GET-Anfrage mit Host-Header', () => {
		expect(new TextDecoder().decode(buildGetRequest(new URL('http://a.de/x?y=1')))).toBe(
			'GET /x?y=1 HTTP/1.1\r\nHost: a.de\r\n\r\n'
		);
	});
});

describe('HTTP-Anfragen (Server)', () => {
	it('liest Anfragezeile und Kopfzeilen (Namen klein)', () => {
		expect(parseRequest('GET /index.html HTTP/1.1\r\nHost: A.de\r\nX-Test:  1 ')).toEqual({
			method: 'GET',
			target: '/index.html',
			version: 'HTTP/1.1',
			headers: { host: 'A.de', 'x-test': '1' },
			requestLine: 'GET /index.html HTTP/1.1'
		});
	});

	it.each([
		'',
		'GET /',
		'GET / HTTP/1.1 extra',
		'get / HTTP/1.1',
		'GET / HTTX/1.1',
		'GET  HTTP/1.1',
		'GET / HTTP/1.1\r\nKaputteZeile',
		'GET / HTTP/1.1\r\n: leer'
	])('lehnt "%s" ab', (head) => expect(parseRequest(head)).toBeUndefined());

	it('normalisiert Hostnamen', () => {
		expect(normalizeHostname(' WWW.Schule.DE.:8080 ')).toBe('www.schule.de');
		expect(normalizeHostname('')).toBe('');
	});

	it('bleibt mit VHost-Verzeichnissen unterhalb von /var/www', () => {
		expect(vhostDocumentRoot('blog')).toBe('/var/www/blog');
		expect(vhostDocumentRoot('/blog/')).toBe('/var/www/blog');
		expect(vhostDocumentRoot('../../etc')).toBe('/etc');
	});

	it('maskiert HTML', () => {
		expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
	});
});

describe('HTTP-Antworten (Browser)', () => {
	it('liest Status, Kopf und Inhalt und kürzt auf Content-Length', () => {
		const response = parseHttpResponse(
			bytes(
				'HTTP/1.1 200 OK\r\nContent-Type: Text/HTML; charset=utf-8\r\nContent-Length: 5\r\n\r\nHallo Welt'
			)
		);
		expect(response.status).toBe(200);
		expect(response.statusText).toBe('OK');
		expect(mimeType(response)).toBe('text/html');
		expect(new TextDecoder().decode(response.body)).toBe('Hallo');
	});

	it('akzeptiert Antworten ohne Statustext', () => {
		expect(parseHttpResponse(bytes('HTTP/1.0 404\r\n\r\n'))).toMatchObject({
			status: 404,
			statusText: ''
		});
	});

	it.each(['', 'Hallo', 'HTTP/1.1 200 OK\r\n', 'FOO 200 OK\r\n\r\n', 'HTTP/1.1 20 OK\r\n\r\n'])(
		'lehnt ungültige Antwort %j ab',
		(text) => expect(() => parseHttpResponse(bytes(text))).toThrow(/Ungültige Antwort|gültige HTTP/)
	);

	it('erkennt, ob eine Antwort vollständig ist', () => {
		expect(isResponseComplete(bytes('HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nab'))).toBe(false);
		expect(isResponseComplete(bytes('HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabc'))).toBe(true);
		expect(isResponseComplete(bytes('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n'))).toBe(true);
		expect(isResponseComplete(bytes('HTTP/1.1 200 OK\r\n\r\nabc'))).toBe(false); // ohne Länge
		expect(isResponseComplete(bytes('HTTP/1.1 200 OK\r\nContent-Length: 3'))).toBe(false);
	});

	it('baut data:-URIs für Bilder', () => {
		const response = parseHttpResponse(
			new Uint8Array([...bytes('HTTP/1.1 200 OK\r\nContent-Type: image/png\r\n\r\n'), 0, 255])
		);
		expect(toDataUri(response)).toBe('data:image/png;base64,AP8=');
		expect(toDataUri({ ...response, headers: {} })).toBe(
			'data:application/octet-stream;base64,AP8='
		);
	});

	it('ordnet Statuscodes Fehlerseiten zu', () => {
		expect(errorTypeForStatus(404)).toBe('404');
		expect(errorTypeForStatus(403)).toBe('403');
		expect(errorTypeForStatus(405)).toBe('405');
		expect(errorTypeForStatus(500)).toBe('400');
		expect(errorTypeForStatus(431)).toBe('400');
	});
});
