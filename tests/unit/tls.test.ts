import { afterEach, describe, expect, it } from 'vitest';
import {
	CA_NAME,
	DH_G,
	DH_P,
	alertReason,
	certificateFromMessage,
	certificateMatches,
	certificateMessage,
	checkCertificateSignature,
	concatBytes,
	decryptRecordPayload,
	deriveAesKey,
	encodeAlert,
	encodeRecord,
	encryptRecord,
	generateRsaKey,
	handshakeMessage,
	encodeHandshake,
	hashModN,
	isCertificate,
	isRsaKey,
	isWeakDhValue,
	modPow,
	parseCertificateNames,
	parseHandshake,
	parseTlsPayload,
	randomDhSecret,
	recordNonce,
	sha256,
	signCertificate,
	splitRecords,
	tlsRecordsAsText,
	toHex,
	RECORD_APPLICATION_DATA,
	RECORD_HANDSHAKE,
	type RsaKey
} from '$lib/engine/tls';
import {
	certificateAuthority,
	isIssuedByCA,
	issueCertificate,
	resetCertificateAuthority,
	restoreCertificateAuthority
} from '$lib/states/certificateAuthority.svelte';

const bytes = (text: string) => new TextEncoder().encode(text);

// Fester Lehrbuch-Schlüssel, damit die Tests nicht vom Zufall abhängen
const KEY: RsaKey = { p: 61, q: 53, n: 3233, phi: 3120, e: 17, d: 2753 };

afterEach(resetCertificateAuthority);

describe('Zahlen', () => {
	it('rechnet modPow korrekt (auch Sonderfälle)', () => {
		expect(modPow(4, 13, 497)).toBe(445);
		expect(modPow(5, 0, 97)).toBe(1);
		expect(modPow(7, 5, 1)).toBe(0);
		expect(modPow(DH_G, 96, DH_P)).toBe(1); // kleiner Satz von Fermat
	});

	it('erkennt unbrauchbare Diffie-Hellman-Werte', () => {
		expect(isWeakDhValue(0)).toBe(true);
		expect(isWeakDhValue(1)).toBe(true);
		expect(isWeakDhValue(DH_P - 1)).toBe(true);
		expect(isWeakDhValue(2)).toBe(false);
		expect(isWeakDhValue(DH_P - 2)).toBe(false);
	});

	it('zieht nur DH-Geheimnisse mit brauchbarem öffentlichen Anteil', () => {
		for (let i = 0; i < 300; i++) {
			const secret = randomDhSecret();
			expect(secret).toBeGreaterThanOrEqual(2);
			expect(secret).toBeLessThanOrEqual(DH_P - 2);
			expect(isWeakDhValue(modPow(DH_G, secret, DH_P))).toBe(false);
		}
		// Zusatzbedingung (z. B. damit K nicht unbrauchbar wird) wird beachtet
		for (let i = 0; i < 100; i++) expect(randomDhSecret((x) => x % 2 === 0) % 2).toBe(1);
	});

	it('Diffie-Hellman: beide Seiten berechnen denselben Schlüssel', () => {
		for (let i = 0; i < 50; i++) {
			const a = randomDhSecret();
			const b = randomDhSecret();
			const A = modPow(DH_G, a, DH_P);
			const B = modPow(DH_G, b, DH_P);
			expect(modPow(B, a, DH_P)).toBe(modPow(A, b, DH_P));
		}
	});
});

describe('RSA', () => {
	it('erzeugt gültige Schlüsselpaare (e·d ≡ 1 mod φ, e ≠ d)', () => {
		for (let i = 0; i < 200; i++) {
			const key = generateRsaKey();
			expect(key.p).not.toBe(key.q);
			expect(key.n).toBe(key.p * key.q);
			expect(key.phi).toBe((key.p - 1) * (key.q - 1));
			expect((key.e * key.d) % key.phi).toBe(1);
			expect(key.e).not.toBe(key.d);
			expect(isRsaKey(key)).toBe(true);
			// Ver- und Entschlüsseln einer Zahl
			const m = 42 % key.n;
			expect(modPow(modPow(m, key.e, key.n), key.d, key.n)).toBe(m);
		}
	});

	it('erkennt kaputte Schlüssel', () => {
		expect(isRsaKey(null)).toBe(false);
		expect(isRsaKey({ ...KEY, d: 1.5 })).toBe(false);
		expect(isRsaKey({ ...KEY, d: '2753' })).toBe(false);
		expect(isRsaKey({ e: 17, n: 3233 })).toBe(false);
	});
});

describe('Hashes und Zertifikate', () => {
	it('berechnet SHA-256 korrekt', () => {
		expect(toHex(sha256(bytes('')))).toBe(
			'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
		);
		expect(toHex(sha256(bytes('abc')))).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
		);
		// Länge über eine Blockgrenze (64 Byte) hinweg
		expect(toHex(sha256(bytes('a'.repeat(1000))))).toBe(
			'41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3'
		);
	});

	it('kürzt den Hash auf eine Zahl kleiner n', () => {
		const { h, hex } = hashModN('Hallo', KEY.n);
		expect(h).toBeGreaterThanOrEqual(0);
		expect(h).toBeLessThan(KEY.n);
		expect(hex).toHaveLength(64);
	});

	const data = { names: ['www.schule.de'], issuer: CA_NAME, publicKey: { e: 7, n: 187 } };

	it('signiert Zertifikate und prüft die Signatur', () => {
		const certificate = signCertificate(data, KEY);
		expect(checkCertificateSignature(certificate, KEY).valid).toBe(true);
		expect(isCertificate(certificate)).toBe(true);
	});

	it('erkennt veränderte Zertifikate', () => {
		const certificate = signCertificate(data, KEY);
		expect(checkCertificateSignature({ ...certificate, names: ['boese.de'] }, KEY).valid).toBe(
			false
		);
		expect(
			checkCertificateSignature({ ...certificate, signature: certificate.signature + 1 }, KEY).valid
		).toBe(false);
	});

	it('überträgt Zertifikate als Handshake-Nachricht verlustfrei', () => {
		const certificate = signCertificate({ ...data, names: ['a.de', '10.0.0.1'] }, KEY);
		const message = parseHandshake(encodeHandshake(certificateMessage(certificate)).slice(3));
		expect(message?.type).toBe('Certificate');
		expect(certificateFromMessage(message!)).toEqual(certificate);
	});

	it('lehnt unvollständige Zertifikatsnachrichten ab', () => {
		const message = handshakeMessage('Certificate', [['Inhaber', 'a.de']]);
		expect(certificateFromMessage(message)).toBeUndefined();
		expect(isCertificate({ names: ['a'], issuer: 'x', signature: 1 })).toBe(false);
		expect(
			isCertificate({ names: [1], issuer: 'x', signature: 1, publicKey: { e: 1, n: 2 } })
		).toBe(false);
	});

	it('prüft Namen im Zertifikat ohne Rücksicht auf Groß-/Kleinschreibung', () => {
		const certificate = signCertificate(data, KEY);
		expect(certificateMatches(certificate, 'WWW.Schule.de.')).toBe(true);
		expect(certificateMatches(certificate, 'schule.de')).toBe(false);
	});

	it('zerlegt die Namensliste fürs Zertifikat', () => {
		expect(parseCertificateNames('WWW.Schule.de, 10.0.0.1;blog.schule.de  www.schule.de')).toEqual([
			'www.schule.de',
			'10.0.0.1',
			'blog.schule.de'
		]);
		expect(() => parseCertificateNames(' ')).toThrow(/mindestens einen Namen/);
		expect(() => parseCertificateNames('a_b.de')).toThrow(/kein gültiger Hostname/);
		expect(() => parseCertificateNames('*.schule.de')).toThrow(/kein gültiger Hostname/);
	});
});

describe('Zertifizierungsstelle', () => {
	it('erzeugt ihren Schlüssel erst beim ersten Zertifikat', () => {
		expect(certificateAuthority.key).toBeNull();
		const certificate = issueCertificate(['a.de'], { e: 7, n: 187 });
		expect(certificateAuthority.key).not.toBeNull();
		expect(isIssuedByCA(certificate)).toBe(true);
	});

	it('erkennt Zertifikate einer anderen (alten) CA nicht mehr an', () => {
		restoreCertificateAuthority(KEY);
		const certificate = issueCertificate(['a.de'], { e: 7, n: 187 });
		restoreCertificateAuthority({ p: 11, q: 13, n: 143, phi: 120, e: 7, d: 103 });
		expect(isIssuedByCA(certificate)).toBe(false);
		resetCertificateAuthority();
		expect(isIssuedByCA(certificate)).toBe(false);
	});

	it('verwirft ungültige gespeicherte Schlüssel', () => {
		restoreCertificateAuthority({ kaputt: true });
		expect(certificateAuthority.key).toBeNull();
		restoreCertificateAuthority(undefined);
		expect(certificateAuthority.key).toBeNull();
	});
});

describe('TLS-Datensätze', () => {
	it('zerlegt Datensätze und behält unvollständige Reste', () => {
		const a = encodeRecord(RECORD_HANDSHAKE, bytes('eins'));
		const b = encodeRecord(RECORD_APPLICATION_DATA, new Uint8Array(300));
		const all = concatBytes([a, b]);
		const { records, rest } = splitRecords(all.slice(0, all.length - 10));
		expect(records).toHaveLength(1);
		expect(new TextDecoder().decode(records[0].payload)).toBe('eins');
		expect(rest.length).toBe(b.length - 10);
		expect(splitRecords(all).records.map((r) => r.payload.length)).toEqual([4, 300]);
		expect(splitRecords(new Uint8Array([22])).records).toEqual([]);
	});

	it('liest Alerts und zeigt TLS-Daten als Text', () => {
		const alert = encodeAlert('Unverschlüsselte Anfrage');
		expect(alertReason(alert.slice(3))).toBe('Unverschlüsselte Anfrage');
		expect(parseTlsPayload(alert)).toEqual([{ kind: 'alert', reason: 'Unverschlüsselte Anfrage' }]);
		expect(tlsRecordsAsText(alert)).toBe('Alert – Grund: Unverschlüsselte Anfrage');
		expect(tlsRecordsAsText(bytes('GET / HTTP/1.1'))).toBeUndefined();
		expect(tlsRecordsAsText(new Uint8Array([22, 0, 5, 1]))).toBeUndefined(); // abgeschnitten
	});

	it('erkennt unbekannte Handshake-Nachrichten', () => {
		expect(parseHandshake(bytes('Unsinn\nA: b'))).toBeUndefined();
		expect(parseHandshake(bytes('ClientHello\nohne Doppelpunkt'))).toBeUndefined();
		expect(parseTlsPayload(encodeRecord(99, new Uint8Array(2)))).toEqual([
			{ kind: 'unknown', length: 2 }
		]);
	});
});

describe('AES-Verschlüsselung', () => {
	it('entschlüsselt mit demselben Schlüssel und derselben Nonce', async () => {
		const key = await deriveAesKey(42, 'aa', 'bb');
		const plaintext = bytes('Geheime Nachricht äöü');
		const record = await encryptRecord(key, plaintext, recordNonce(true, 0));
		expect(record[0]).toBe(RECORD_APPLICATION_DATA);
		expect(new TextDecoder().decode(record)).not.toContain('Geheime');
		const decrypted = await decryptRecordPayload(key, record.slice(3), recordNonce(true, 0));
		expect(new TextDecoder().decode(decrypted)).toBe('Geheime Nachricht äöü');
	});

	it('scheitert mit falschem Schlüssel, falscher Nonce oder veränderten Daten', async () => {
		const key = await deriveAesKey(42, 'aa', 'bb');
		const record = await encryptRecord(key, bytes('x'), recordNonce(true, 1));
		const payload = record.slice(3);
		await expect(
			decryptRecordPayload(await deriveAesKey(43, 'aa', 'bb'), payload, recordNonce(true, 1))
		).rejects.toThrow();
		await expect(
			decryptRecordPayload(await deriveAesKey(42, 'aa', 'bc'), payload, recordNonce(true, 1))
		).rejects.toThrow();
		await expect(decryptRecordPayload(key, payload, recordNonce(false, 1))).rejects.toThrow();
		await expect(decryptRecordPayload(key, payload, recordNonce(true, 2))).rejects.toThrow();
		const tampered = payload.slice();
		tampered[0] ^= 1;
		await expect(decryptRecordPayload(key, tampered, recordNonce(true, 1))).rejects.toThrow();
	});

	it('verwendet für jede Richtung und jede Nachricht eine andere Nonce', () => {
		const nonces = new Set<string>();
		for (const fromClient of [true, false]) {
			for (let counter = 0; counter < 100; counter++) {
				nonces.add(toHex(recordNonce(fromClient, counter)));
			}
		}
		expect(nonces.size).toBe(200);
	});
});
