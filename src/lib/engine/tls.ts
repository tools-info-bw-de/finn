import { isValidIPv4 } from './helpers';
import { HTTPS_PORT, normalizeHostname } from './http';
import { TCP_MSS } from './services/TCPService';

/**
 * Didaktisch reduziertes TLS ("FinnTLS"), angelehnt an TLS 1.3 ohne Finished-Nachrichten:
 *
 *   Client                                   Server
 *   ClientHello (Zufall, SNI, A = gᵃ mod p) →
 *                                          ← ServerHello (Zufall, B = gᵇ mod p)
 *                                          ← Certificate (unverschlüsselt, von der CA signiert)
 *                                          ← CertificateVerify (Signatur über den Handshake)
 *   beide: K = Bᵃ mod p = Aᵇ mod p
 *   Application Data (AES-128-GCM)        ⇄
 *
 * Diffie-Hellman und RSA rechnen bewusst mit zweistelligen Primzahlen, damit jeder Schritt
 * nachgerechnet werden kann. Die Daten werden mit echtem AES verschlüsselt; der AES-Schlüssel wird
 * (unsichtbar) aus K und den beiden Zufallszahlen abgeleitet.
 */

export const TLS_PORT = HTTPS_PORT;
export const CA_NAME = 'Finn Root CA';

// Diffie-Hellman-Gruppe: p = 97, g = 5 (5 ist eine Primitivwurzel modulo 97)
export const DH_P = 97;
export const DH_G = 5;

/**
 * Unbrauchbare DH-Werte: 1 und p − 1 (= −1 mod p). Ist A, B oder K einer davon, kommt als K nur
 * 1 oder p − 1 heraus – das könnte jeder erraten.
 */
export function isWeakDhValue(x: number): boolean {
	return x <= 1 || x >= DH_P - 1;
}

/** Zieht eine geheime DH-Zahl, deren öffentlicher Anteil gᵉ mod p nicht unbrauchbar ist. */
export function randomDhSecret(isWeak: (exponent: number) => boolean = () => false): number {
	for (;;) {
		const exponent = randomInt(2, DH_P - 2);
		if (!isWeakDhValue(modPow(DH_G, exponent, DH_P)) && !isWeak(exponent)) return exponent;
	}
}
export const CIPHER_SUITE = `DH (p = ${DH_P}, g = ${DH_G}), RSA, AES-128-GCM`;

const TWO_DIGIT_PRIMES = [
	11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97
];
const PUBLIC_EXPONENTS = [17, 5, 7, 11, 13, 19, 23, 29, 31, 37, 3];

// --- Zahlen ------------------------------------------------------------------

/** Ganze Zufallszahl aus [min, max]. */
export function randomInt(min: number, max: number): number {
	return min + Math.floor(Math.random() * (max - min + 1));
}

/** baseᵉˣᵖ mod m (Square-and-Multiply). Alle Zahlen bleiben klein genug für exakte Rechnung. */
export function modPow(base: number, exponent: number, modulus: number): number {
	if (modulus === 1) return 0;
	let result = 1;
	let b = base % modulus;
	let e = exponent;
	while (e > 0) {
		if (e % 2 === 1) result = (result * b) % modulus;
		b = (b * b) % modulus;
		e = Math.floor(e / 2);
	}
	return result;
}

function gcd(a: number, b: number): number {
	while (b !== 0) [a, b] = [b, a % b];
	return a;
}

/** Inverses von a modulo m (erweiterter euklidischer Algorithmus). */
function modInverse(a: number, m: number): number {
	let [oldR, r] = [a, m];
	let [oldS, s] = [1, 0];
	while (r !== 0) {
		const q = Math.floor(oldR / r);
		[oldR, r] = [r, oldR - q * r];
		[oldS, s] = [s, oldS - q * s];
	}
	return ((oldS % m) + m) % m;
}

// --- RSA ---------------------------------------------------------------------

export type RsaPublicKey = { e: number; n: number };
export type RsaKey = RsaPublicKey & { p: number; q: number; phi: number; d: number };

/** Erzeugt ein Mini-RSA-Schlüsselpaar aus zwei verschiedenen zweistelligen Primzahlen. */
export function generateRsaKey(): RsaKey {
	for (;;) {
		const p = TWO_DIGIT_PRIMES[randomInt(0, TWO_DIGIT_PRIMES.length - 1)];
		const q = TWO_DIGIT_PRIMES[randomInt(0, TWO_DIGIT_PRIMES.length - 1)];
		if (p === q) continue;
		const n = p * q;
		const phi = (p - 1) * (q - 1);
		const e = PUBLIC_EXPONENTS.find((candidate) => candidate < phi && gcd(candidate, phi) === 1);
		if (e === undefined) continue;
		const d = modInverse(e, phi);
		// e = d wäre zwar korrekt, aber verwirrend (öffentlicher = privater Exponent)
		if (d === e) continue;
		return { p, q, n, phi, e, d };
	}
}

export function isRsaKey(value: unknown): value is RsaKey {
	if (typeof value !== 'object' || value === null) return false;
	const key = value as Record<string, unknown>;
	return ['p', 'q', 'n', 'phi', 'e', 'd'].every(
		(field) => typeof key[field] === 'number' && Number.isInteger(key[field])
	);
}

export function formatPublicKey(key: RsaPublicKey): string {
	return `e = ${key.e}, n = ${key.n}`;
}

function parsePublicKey(value: string | undefined): RsaPublicKey | undefined {
	const match = /e\s*=\s*(\d+)\s*,\s*n\s*=\s*(\d+)/.exec(value ?? '');
	return match ? { e: Number(match[1]), n: Number(match[2]) } : undefined;
}

// --- SHA-256 (synchron, damit Hashes direkt in der Oberfläche angezeigt werden können) ---------

const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

export function sha256(data: Uint8Array): Uint8Array {
	const bitLength = data.length * 8;
	const paddedLength = Math.ceil((data.length + 9) / 64) * 64;
	const bytes = new Uint8Array(paddedLength);
	bytes.set(data);
	bytes[data.length] = 0x80;
	const view = new DataView(bytes.buffer);
	view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
	view.setUint32(paddedLength - 4, bitLength >>> 0);

	const h = new Uint32Array([
		0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
	]);
	const w = new Uint32Array(64);
	const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

	for (let offset = 0; offset < paddedLength; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
		for (let i = 16; i < 64; i++) {
			const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
			const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
			w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
		}
		let [a, b, c, d, e, f, g, hh] = h;
		for (let i = 0; i < 64; i++) {
			const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
			const ch = (e & f) ^ (~e & g);
			const t1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
			const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const t2 = (s0 + maj) >>> 0;
			hh = g;
			g = f;
			f = e;
			e = (d + t1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (t1 + t2) >>> 0;
		}
		h[0] = (h[0] + a) >>> 0;
		h[1] = (h[1] + b) >>> 0;
		h[2] = (h[2] + c) >>> 0;
		h[3] = (h[3] + d) >>> 0;
		h[4] = (h[4] + e) >>> 0;
		h[5] = (h[5] + f) >>> 0;
		h[6] = (h[6] + g) >>> 0;
		h[7] = (h[7] + hh) >>> 0;
	}

	const out = new Uint8Array(32);
	const outView = new DataView(out.buffer);
	h.forEach((value, i) => outView.setUint32(i * 4, value));
	return out;
}

export function toHex(bytes: Uint8Array): string {
	return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** SHA-256 eines Textes, für RSA auf eine Zahl kleiner als n gekürzt (Hash mod n). */
export type ReducedHash = { hex: string; h: number };

export function hashModN(text: string, n: number): ReducedHash {
	const digest = sha256(new TextEncoder().encode(text));
	let h = 0;
	for (const byte of digest) h = (h * 256 + byte) % n;
	return { hex: toHex(digest), h };
}

// --- Zertifikate -------------------------------------------------------------

export type Certificate = {
	names: string[]; // Hostnamen bzw. IP-Adressen, für die das Zertifikat gilt
	issuer: string;
	publicKey: RsaPublicKey; // öffentlicher Schlüssel des Servers
	signature: number; // Signatur der CA über die Zertifikatsdaten
};

/** Die von der CA unterschriebenen Daten eines Zertifikats. */
export function certificateData(certificate: Omit<Certificate, 'signature'>): string {
	return (
		`Inhaber: ${certificate.names.join(', ')}\n` +
		`Aussteller: ${certificate.issuer}\n` +
		`Öffentlicher Schlüssel: ${formatPublicKey(certificate.publicKey)}`
	);
}

/** Signiert die Zertifikatsdaten mit dem privaten Schlüssel der CA: s = hᵈ mod n. */
export function signCertificate(data: Omit<Certificate, 'signature'>, caKey: RsaKey): Certificate {
	const { h } = hashModN(certificateData(data), caKey.n);
	return { ...data, signature: modPow(h, caKey.d, caKey.n) };
}

/** Prüft die Signatur der CA: sᵉ mod n muss den Hash der Zertifikatsdaten ergeben. */
export function checkCertificateSignature(certificate: Certificate, caKey: RsaPublicKey) {
	const hash = hashModN(certificateData(certificate), caKey.n);
	const computed = modPow(certificate.signature, caKey.e, caKey.n);
	return { hash, computed, valid: computed === hash.h };
}

export function isCertificate(value: unknown): value is Certificate {
	if (typeof value !== 'object' || value === null) return false;
	const cert = value as Record<string, unknown>;
	return (
		Array.isArray(cert.names) &&
		cert.names.every((name) => typeof name === 'string') &&
		typeof cert.issuer === 'string' &&
		typeof cert.signature === 'number' &&
		parsePublicKey(formatPublicKey((cert.publicKey ?? {}) as RsaPublicKey)) !== undefined
	);
}

/**
 * Zerlegt die Eingabe der Zertifikatsnamen (durch Komma, Semikolon oder Leerzeichen getrennt).
 * Wirft einen Fehler bei leerer oder ungültiger Eingabe.
 */
export function parseCertificateNames(input: string): string[] {
	const names = [
		...new Set(
			input
				.split(/[\s,;]+/)
				.map((name) => normalizeHostname(name))
				.filter((name) => name !== '')
		)
	];
	if (names.length === 0) {
		throw new Error(
			'Bitte mindestens einen Namen oder eine IP-Adresse für das Zertifikat angeben.'
		);
	}
	const hostname = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
	for (const name of names) {
		if (!isValidIPv4(name) && !hostname.test(name)) {
			throw new Error(`„${name}“ ist kein gültiger Hostname und keine IP-Adresse.`);
		}
	}
	return names;
}

export function certificateMatches(certificate: Certificate, serverName: string): boolean {
	return certificate.names.includes(normalizeHostname(serverName));
}

// --- Datensätze (Records) ----------------------------------------------------

export const RECORD_ALERT = 21;
export const RECORD_HANDSHAKE = 22;
export const RECORD_APPLICATION_DATA = 23;

const RECORD_HEADER = 3; // Typ (1 Byte) + Länge (2 Byte)
const TAG_LENGTH = 16;
/**
 * Klartext pro Datensatz: so viel, dass ein verschlüsselter Datensatz genau in ein TCP-Segment
 * passt. Damit enthält jedes Segment genau einen Datensatz (und der Sniffer kann ihn einzeln
 * entschlüsseln).
 */
export const MAX_PLAINTEXT = TCP_MSS - RECORD_HEADER - TAG_LENGTH;

export function encodeRecord(type: number, payload: Uint8Array): Uint8Array {
	const record = new Uint8Array(RECORD_HEADER + payload.length);
	record[0] = type;
	record[1] = payload.length >> 8;
	record[2] = payload.length & 0xff;
	record.set(payload, RECORD_HEADER);
	return record;
}

export type RawRecord = { type: number; payload: Uint8Array };

/** Liest alle vollständigen Datensätze; der unvollständige Rest bleibt für später übrig. */
export function splitRecords(bytes: Uint8Array): { records: RawRecord[]; rest: Uint8Array } {
	const records: RawRecord[] = [];
	let offset = 0;
	while (bytes.length - offset >= RECORD_HEADER) {
		const length = (bytes[offset + 1] << 8) | bytes[offset + 2];
		if (bytes.length - offset - RECORD_HEADER < length) break;
		records.push({
			type: bytes[offset],
			payload: bytes.slice(offset + RECORD_HEADER, offset + RECORD_HEADER + length)
		});
		offset += RECORD_HEADER + length;
	}
	return { records, rest: bytes.slice(offset) };
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const result = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		result.set(part, offset);
		offset += part.length;
	}
	return result;
}

// --- Handshake-Nachrichten (lesbarer Text, damit man sie im Sniffer verfolgen kann) ------------

export type HandshakeType = 'ClientHello' | 'ServerHello' | 'Certificate' | 'CertificateVerify';

export const FIELD = {
	clientRandom: 'Client-Zufall',
	serverRandom: 'Server-Zufall',
	serverName: 'Servername (SNI)',
	cipherSuite: 'Verfahren',
	keyShareA: 'DH-Schlüsselanteil A',
	keyShareB: 'DH-Schlüsselanteil B',
	subject: 'Inhaber',
	issuer: 'Aussteller',
	publicKey: 'Öffentlicher Schlüssel',
	caSignature: 'Signatur der CA',
	signedData: 'Signiert über',
	signature: 'Signatur',
	reason: 'Grund'
} as const;

export type HandshakeMessage = {
	type: HandshakeType;
	fields: [string, string][];
	text: string; // Klartext, wie übertragen (Grundlage für den Hash in CertificateVerify)
};

export function handshakeMessage(
	type: HandshakeType,
	fields: [string, string][]
): HandshakeMessage {
	const text = [type, ...fields.map(([label, value]) => `${label}: ${value}`)].join('\n');
	return { type, fields, text };
}

export function encodeHandshake(message: HandshakeMessage): Uint8Array {
	return encodeRecord(RECORD_HANDSHAKE, new TextEncoder().encode(message.text));
}

export function encodeAlert(reason: string): Uint8Array {
	return encodeRecord(RECORD_ALERT, new TextEncoder().encode(`Alert\n${FIELD.reason}: ${reason}`));
}

const HANDSHAKE_TYPES: HandshakeType[] = [
	'ClientHello',
	'ServerHello',
	'Certificate',
	'CertificateVerify'
];

export function parseHandshake(payload: Uint8Array): HandshakeMessage | undefined {
	const text = new TextDecoder().decode(payload);
	const [type, ...lines] = text.split('\n');
	if (!HANDSHAKE_TYPES.includes(type as HandshakeType)) return undefined;
	const fields: [string, string][] = [];
	for (const line of lines) {
		const colon = line.indexOf(': ');
		if (colon <= 0) return undefined;
		fields.push([line.slice(0, colon), line.slice(colon + 2)]);
	}
	return { type: type as HandshakeType, fields, text };
}

export function field(message: HandshakeMessage, label: string): string | undefined {
	return message.fields.find(([name]) => name === label)?.[1];
}

export function alertReason(payload: Uint8Array): string {
	const text = new TextDecoder().decode(payload);
	const line = text.split('\n').find((l) => l.startsWith(`${FIELD.reason}: `));
	return line ? line.slice(FIELD.reason.length + 2) : text;
}

export function certificateMessage(certificate: Certificate): HandshakeMessage {
	return handshakeMessage('Certificate', [
		[FIELD.subject, certificate.names.join(', ')],
		[FIELD.issuer, certificate.issuer],
		[FIELD.publicKey, formatPublicKey(certificate.publicKey)],
		[FIELD.caSignature, String(certificate.signature)]
	]);
}

export function certificateFromMessage(message: HandshakeMessage): Certificate | undefined {
	const names = field(message, FIELD.subject)
		?.split(',')
		.map((name) => name.trim())
		.filter(Boolean);
	const issuer = field(message, FIELD.issuer);
	const publicKey = parsePublicKey(field(message, FIELD.publicKey));
	const signature = Number(field(message, FIELD.caSignature));
	if (!names?.length || !issuer || !publicKey || !Number.isInteger(signature)) return undefined;
	return { names, issuer, publicKey, signature };
}

/** Zufallszahl der Hello-Nachrichten (8 Byte als Hex). */
export function randomHex(): string {
	return toHex(crypto.getRandomValues(new Uint8Array(8)));
}

// --- AES (Schlüsselableitung und Verschlüsselung laufen im Hintergrund) -------------------------

/** Leitet den AES-128-Schlüssel aus dem DH-Ergebnis K und den beiden Zufallszahlen ab. */
export async function deriveAesKey(
	k: number,
	clientRandom: string,
	serverRandom: string
): Promise<CryptoKey> {
	const material = new TextEncoder().encode(`finn-tls|${k}|${clientRandom}|${serverRandom}`);
	const digest = await crypto.subtle.digest('SHA-256', material);
	return crypto.subtle.importKey('raw', digest.slice(0, 16), 'AES-GCM', false, [
		'encrypt',
		'decrypt'
	]);
}

/**
 * AES-GCM braucht pro Nachricht eine einmalige Zahl (Nonce). Wie in TLS 1.3 wird sie nicht
 * übertragen, sondern von beiden Seiten aus Senderichtung und Nachrichtenzähler berechnet.
 * Bewusst unsichtbar (keine Anzeige im Sniffer).
 */
export function recordNonce(fromClient: boolean, counter: number): Uint8Array<ArrayBuffer> {
	const nonce = new Uint8Array(12);
	nonce[0] = fromClient ? 1 : 2;
	new DataView(nonce.buffer).setBigUint64(4, BigInt(counter));
	return nonce;
}

/** Verschlüsselt Klartext in einen Application-Data-Datensatz (Geheimtext mit Prüfsumme). */
export async function encryptRecord(
	key: CryptoKey,
	plaintext: Uint8Array,
	nonce: Uint8Array<ArrayBuffer>
): Promise<Uint8Array> {
	const ciphertext = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv: nonce },
			key,
			plaintext as Uint8Array<ArrayBuffer>
		)
	);
	return encodeRecord(RECORD_APPLICATION_DATA, ciphertext);
}

/** Entschlüsselt den Inhalt eines Application-Data-Datensatzes; wirft bei falschem Schlüssel. */
export async function decryptRecordPayload(
	key: CryptoKey,
	payload: Uint8Array,
	nonce: Uint8Array<ArrayBuffer>
): Promise<Uint8Array> {
	return new Uint8Array(
		await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: nonce },
			key,
			payload as Uint8Array<ArrayBuffer>
		)
	);
}

// --- Darstellung (Sniffer) ---------------------------------------------------

export type ParsedRecord =
	| { kind: 'handshake'; message: HandshakeMessage }
	| { kind: 'application-data'; payload: Uint8Array }
	| { kind: 'alert'; reason: string }
	| { kind: 'unknown'; length: number };

export function parseTlsPayload(bytes: Uint8Array): ParsedRecord[] {
	const { records, rest } = splitRecords(bytes);
	const parsed: ParsedRecord[] = records.map((record): ParsedRecord => {
		if (record.type === RECORD_HANDSHAKE) {
			const message = parseHandshake(record.payload);
			return message
				? { kind: 'handshake', message }
				: { kind: 'unknown', length: record.payload.length };
		}
		if (record.type === RECORD_APPLICATION_DATA) {
			return { kind: 'application-data', payload: record.payload };
		}
		if (record.type === RECORD_ALERT) return { kind: 'alert', reason: alertReason(record.payload) };
		return { kind: 'unknown', length: record.payload.length };
	});
	if (rest.length > 0) parsed.push({ kind: 'unknown', length: rest.length });
	return parsed;
}

/**
 * Lesbarer Text für Daten, die vollständig aus TLS-Datensätzen bestehen (ohne den binären Kopf aus
 * Typ und Länge), z. B. für den einfachen Client. Sonst undefined.
 */
export function tlsRecordsAsText(bytes: Uint8Array): string | undefined {
	if (![RECORD_ALERT, RECORD_HANDSHAKE, RECORD_APPLICATION_DATA].includes(bytes[0]))
		return undefined;
	const records = parseTlsPayload(bytes);
	if (records.length === 0 || records.some((record) => record.kind === 'unknown')) return undefined;
	return records
		.map((record) => {
			if (record.kind === 'handshake') return record.message.text;
			if (record.kind === 'alert') return `Alert – ${FIELD.reason}: ${record.reason}`;
			return tlsShortText([record]);
		})
		.join('\n');
}

/** Kurztext für Sequenzdiagramm und Tabelle. */
export function tlsShortText(records: ParsedRecord[]): string {
	return records
		.map((record) => {
			switch (record.kind) {
				case 'handshake': {
					const { message } = record;
					if (message.type === 'ClientHello') {
						return `ClientHello (SNI ${field(message, FIELD.serverName)}, A = ${field(message, FIELD.keyShareA)})`;
					}
					if (message.type === 'ServerHello') {
						return `ServerHello (B = ${field(message, FIELD.keyShareB)})`;
					}
					if (message.type === 'Certificate') {
						return `Certificate (${field(message, FIELD.subject)})`;
					}
					return 'CertificateVerify';
				}
				case 'application-data':
					return `Application Data (${record.payload.length} Byte, verschlüsselt)`;
				case 'alert':
					return `Alert: ${record.reason}`;
				default:
					return `TLS-Daten (${record.length} Byte)`;
			}
		})
		.join(', ');
}
