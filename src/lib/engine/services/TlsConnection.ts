import {
	certificateFromMessage,
	certificateMatches,
	certificateMessage,
	checkCertificateSignature,
	CIPHER_SUITE,
	concatBytes,
	decryptRecordPayload,
	deriveAesKey,
	DH_G,
	DH_P,
	encodeAlert,
	encodeHandshake,
	encryptRecord,
	field,
	FIELD,
	handshakeMessage,
	hashModN,
	MAX_PLAINTEXT,
	modPow,
	parseHandshake,
	randomHex,
	randomDhSecret,
	recordNonce,
	isWeakDhValue,
	RECORD_ALERT,
	RECORD_APPLICATION_DATA,
	RECORD_HANDSHAKE,
	alertReason,
	splitRecords,
	type Certificate,
	type HandshakeMessage,
	type ReducedHash,
	type RsaKey,
	type RsaPublicKey
} from '../tls';
import type { TCPConnection } from './TCPService';

/** Was der Browser über eine TLS-Verbindung weiß (Schloss-Symbol, Warnseite). */
export type TlsClientSession = {
	serverName: string;
	clientRandom: string;
	serverRandom: string;
	a: number; // geheim
	A: number;
	B: number;
	K: number;
	certificate: Certificate;
	checks: {
		caTrusted: boolean;
		caSignature: {
			hash: ReducedHash;
			computed: number;
			valid: boolean;
			caKey: RsaPublicKey;
		} | null;
		nameMatches: boolean;
		certificateVerify: {
			transcript: HandshakeMessage[]; // signiert: ClientHello + ServerHello + Certificate
			hash: ReducedHash;
			signature: number;
			computed: number;
			valid: boolean;
		};
	};
	accepted: boolean; // trotz Warnung fortgefahren
};

/** Was der Server über eine TLS-Verbindung weiß (für das Log). */
export type TlsServerSession = {
	serverName: string;
	A: number;
	b: number; // geheim
	B: number;
	K: number;
};

export class TlsError extends Error {}

/** Das Zertifikat wurde nicht akzeptiert (Browser zeigt die Warnseite). */
export class TlsCertificateError extends TlsError {
	constructor(
		public readonly problems: string[],
		public readonly session: TlsClientSession
	) {
		super(problems.join(' '));
	}
}

function toError(error: unknown): Error {
	return error instanceof Error ? error : new Error(String(error));
}

/**
 * Verschlüsselte Verbindung nach dem Handshake. Verhält sich nach außen wie eine TCP-Verbindung,
 * dadurch funktionieren Webserver und Browser ohne Änderungen am HTTP-Teil.
 * Ver- und Entschlüsselung laufen asynchron (WebCrypto), die Reihenfolge bleibt erhalten.
 */
export class SecureChannel implements TCPConnection {
	public readonly localPort: number;
	public readonly remoteIp: string;
	public readonly remotePort: number;

	private sending: Promise<void> = Promise.resolve();
	private receiving: Promise<void> = Promise.resolve();
	private buffer: Uint8Array = new Uint8Array(0);
	private sendCounter = 0;
	private receiveCounter = 0;
	private readonly dataListeners = new Set<(payload: Uint8Array) => void>();
	private readonly closeListeners = new Set<() => void>();
	private readonly errorListeners = new Set<(error: Error) => void>();

	constructor(
		private readonly tcp: TCPConnection,
		private readonly key: CryptoKey,
		private readonly isClient: boolean,
		initialBytes: Uint8Array
	) {
		this.localPort = tcp.localPort;
		this.remoteIp = tcp.remoteIp;
		this.remotePort = tcp.remotePort;
		tcp.onData((bytes) => this.receive(bytes));
		tcp.onClose(() => this.enqueueReceive(() => this.closeListeners.forEach((cb) => cb())));
		tcp.onError((error) => this.enqueueReceive(() => this.emitError(error)));
		if (initialBytes.length > 0) this.receive(initialBytes);
	}

	public send(
		payload: Uint8Array,
		onAcknowledged?: () => void,
		onError?: (error: Error) => void
	): void {
		if (payload.length === 0) throw new RangeError('TLS-Nutzdaten dürfen nicht leer sein.');
		const data = payload.slice();
		this.sending = this.sending
			.then(async () => {
				const records: Uint8Array[] = [];
				for (let offset = 0; offset < data.length; offset += MAX_PLAINTEXT) {
					records.push(
						await encryptRecord(
							this.key,
							data.subarray(offset, offset + MAX_PLAINTEXT),
							recordNonce(this.isClient, this.sendCounter++)
						)
					);
				}
				this.tcp.send(concatBytes(records), onAcknowledged, onError);
			})
			.catch((error) => onError?.(toError(error)));
	}

	public close(onClosed?: () => void, onError?: (error: Error) => void): void {
		this.sending = this.sending
			.then(() => this.tcp.close(onClosed, onError))
			.catch((error) => onError?.(toError(error)));
	}

	public onData(callback: (payload: Uint8Array) => void): () => void {
		this.dataListeners.add(callback);
		return () => this.dataListeners.delete(callback);
	}

	public onClose(callback: () => void): () => void {
		this.closeListeners.add(callback);
		return () => this.closeListeners.delete(callback);
	}

	public onError(callback: (error: Error) => void): () => void {
		this.errorListeners.add(callback);
		return () => this.errorListeners.delete(callback);
	}

	private receive(bytes: Uint8Array): void {
		const { records, rest } = splitRecords(concatBytes([this.buffer, bytes]));
		this.buffer = rest;
		for (const record of records) {
			this.enqueueReceive(async () => {
				if (record.type === RECORD_APPLICATION_DATA) {
					const plaintext = await decryptRecordPayload(
						this.key,
						record.payload,
						recordNonce(!this.isClient, this.receiveCounter++)
					);
					this.dataListeners.forEach((cb) => cb(plaintext));
				} else if (record.type === RECORD_ALERT) {
					this.emitError(new TlsError(`Gegenseite meldet: ${alertReason(record.payload)}`));
				}
			});
		}
	}

	private enqueueReceive(task: () => void | Promise<void>): void {
		this.receiving = this.receiving
			.then(task)
			.catch((error) =>
				this.emitError(new TlsError(`Entschlüsselung fehlgeschlagen: ${toError(error).message}`))
			);
	}

	private emitError(error: Error): void {
		this.errorListeners.forEach((cb) => cb(error));
	}
}

/**
 * Sammelt Handshake-Datensätze, bis `isComplete` erfüllt ist. Ein Alert oder das Ende der
 * Verbindung bricht ab. Liefert die Nachrichten und die danach noch empfangenen Bytes.
 */
function collectHandshake(
	tcp: TCPConnection,
	isComplete: (messages: HandshakeMessage[]) => boolean
): Promise<{ messages: HandshakeMessage[]; rest: Uint8Array }> {
	return new Promise((resolve, reject) => {
		let buffer: Uint8Array = new Uint8Array(0);
		const messages: HandshakeMessage[] = [];
		const detach: (() => void)[] = [];
		const finish = (done: () => void) => {
			detach.forEach((d) => d());
			done();
		};
		detach.push(
			tcp.onData((bytes) => {
				const combined = concatBytes([buffer, bytes]);
				// Kein TLS-Datensatz (z. B. Klartext-HTTP an Port 443): wie echtes TLS mit einem Alert
				// ablehnen und die Verbindung schließen, statt auf weitere Daten zu warten
				if (!KNOWN_RECORD_TYPES.includes(combined[0])) {
					abortWithAlert(tcp, 'Unerwartete Nachricht (kein TLS-Handshake)');
					finish(() =>
						reject(new TlsError(`Kein TLS-Handshake, sondern: „${textPreview(combined)}“`))
					);
					return;
				}
				const { records, rest } = splitRecords(combined);
				buffer = rest;
				for (let i = 0; i < records.length; i++) {
					const record = records[i];
					if (record.type === RECORD_ALERT) {
						finish(() => reject(new TlsError(`Gegenseite meldet: ${alertReason(record.payload)}`)));
						return;
					}
					const message =
						record.type === RECORD_HANDSHAKE ? parseHandshake(record.payload) : undefined;
					if (!message) {
						abortWithAlert(tcp, 'Unerwartete Nachricht (kein TLS-Handshake)');
						finish(() => reject(new TlsError('Unerwartete Daten während des TLS-Handshakes.')));
						return;
					}
					messages.push(message);
					if (isComplete(messages)) {
						// Übrige Datensätze gehören bereits zur verschlüsselten Verbindung
						const remaining = records
							.slice(i + 1)
							.map((r) =>
								concatBytes([
									new Uint8Array([r.type, r.payload.length >> 8, r.payload.length & 0xff]),
									r.payload
								])
							);
						finish(() => resolve({ messages, rest: concatBytes([...remaining, buffer]) }));
						return;
					}
				}
			}),
			tcp.onClose(() =>
				finish(() => reject(new TlsError('Verbindung wurde während des TLS-Handshakes beendet.')))
			),
			tcp.onError((error) => finish(() => reject(error)))
		);
	});
}

const KNOWN_RECORD_TYPES = [RECORD_ALERT, RECORD_HANDSHAKE, RECORD_APPLICATION_DATA];

/** Erste Zeile empfangener Daten als Text (für das Log), gekürzt. */
function textPreview(bytes: Uint8Array): string {
	const line = new TextDecoder().decode(bytes.subarray(0, 80)).split(/\r?\n/)[0];
	return line.replace(/[^\x20-\x7e\u00a0-\uffff]/g, '·');
}

function sendRaw(tcp: TCPConnection, bytes: Uint8Array): Promise<void> {
	return new Promise((resolve, reject) => {
		try {
			tcp.send(bytes, resolve, reject);
		} catch (error) {
			reject(toError(error));
		}
	});
}

/** Bricht den Handshake mit einem Alert ab und schließt die Verbindung. */
function abortWithAlert(tcp: TCPConnection, reason: string): void {
	void sendRaw(tcp, encodeAlert(reason))
		.then(() => tcp.close())
		.catch(() => {
			// Verbindung ist bereits weg
		});
}

export type ClientHandshakeOptions = {
	serverName: string;
	caKey: RsaPublicKey | null; // öffentlicher Schlüssel der CA (null: keine CA bekannt)
	trustCA: boolean; // Vertrauensspeicher des Geräts
	// Nutzer hat die Warnung für genau dieses Zertifikat bestätigt
	acceptCertificate: (certificate: Certificate) => boolean;
};

/** TLS-Handshake aus Sicht des Browsers. */
export async function clientHandshake(
	tcp: TCPConnection,
	options: ClientHandshakeOptions
): Promise<{ channel: SecureChannel; session: TlsClientSession }> {
	const clientRandom = randomHex();
	const a = randomDhSecret();
	const A = modPow(DH_G, a, DH_P);
	const clientHello = handshakeMessage('ClientHello', [
		[FIELD.clientRandom, clientRandom],
		[FIELD.serverName, options.serverName],
		[FIELD.cipherSuite, CIPHER_SUITE],
		[FIELD.keyShareA, String(A)]
	]);

	const reply = collectHandshake(tcp, (messages) =>
		messages.some((m) => m.type === 'CertificateVerify')
	);
	reply.catch(() => {}); // wird unten abgewartet; verhindert eine Warnung, falls schon das Senden scheitert
	await sendRaw(tcp, encodeHandshake(clientHello));
	const { messages, rest } = await reply;

	const serverHello = messages.find((m) => m.type === 'ServerHello');
	const certMessage = messages.find((m) => m.type === 'Certificate');
	const verifyMessage = messages.find((m) => m.type === 'CertificateVerify');
	const certificate = certMessage ? certificateFromMessage(certMessage) : undefined;
	const B = Number(serverHello ? field(serverHello, FIELD.keyShareB) : NaN);
	const serverRandom = serverHello ? field(serverHello, FIELD.serverRandom) : undefined;
	const signature = Number(verifyMessage ? field(verifyMessage, FIELD.signature) : NaN);
	if (
		!serverHello ||
		!certMessage ||
		!certificate ||
		!serverRandom ||
		!Number.isInteger(B) ||
		isWeakDhValue(B) ||
		!Number.isInteger(signature)
	) {
		abortWithAlert(tcp, 'Ungültiger Handshake');
		throw new TlsError('Der Server hat einen ungültigen TLS-Handshake gesendet.');
	}

	// CertificateVerify: Signatur über alle bisherigen Handshake-Nachrichten mit dem Server-Schlüssel
	const transcript = [clientHello, serverHello, certMessage];
	const verifyHash = hashModN(transcript.map((m) => m.text).join(''), certificate.publicKey.n);
	const verifyComputed = modPow(signature, certificate.publicKey.e, certificate.publicKey.n);
	const caSignature = options.caKey
		? { ...checkCertificateSignature(certificate, options.caKey), caKey: options.caKey }
		: null;

	const session: TlsClientSession = {
		serverName: options.serverName,
		clientRandom,
		serverRandom,
		a,
		A,
		B,
		K: modPow(B, a, DH_P),
		certificate,
		checks: {
			caTrusted: options.trustCA && options.caKey !== null,
			caSignature,
			nameMatches: certificateMatches(certificate, options.serverName),
			certificateVerify: {
				transcript,
				hash: verifyHash,
				signature,
				computed: verifyComputed,
				valid: verifyComputed === verifyHash.h
			}
		},
		accepted: false
	};

	if (!session.checks.certificateVerify.valid) {
		abortWithAlert(tcp, 'Signatur ungültig');
		throw new TlsCertificateError(
			[
				'Der Server konnte nicht beweisen, dass ihm der Schlüssel des Zertifikats gehört (CertificateVerify ungültig).'
			],
			session
		);
	}

	const problems: string[] = [];
	if (!session.checks.caTrusted) {
		problems.push(
			`Der Aussteller „${certificate.issuer}“ ist auf diesem Gerät nicht als vertrauenswürdig hinterlegt.`
		);
	}
	if (caSignature && !caSignature.valid) {
		problems.push('Die Signatur der Zertifizierungsstelle passt nicht zum Zertifikat.');
	}
	if (!session.checks.nameMatches) {
		problems.push(
			`Das Zertifikat gilt für ${certificate.names.join(', ')} – aber nicht für ${options.serverName}.`
		);
	}
	if (problems.length > 0) {
		if (!options.acceptCertificate(certificate)) {
			abortWithAlert(tcp, 'Zertifikat abgelehnt');
			throw new TlsCertificateError(problems, session);
		}
		session.accepted = true;
	}

	const key = await deriveAesKey(session.K, clientRandom, serverRandom);
	return { channel: new SecureChannel(tcp, key, true, rest), session };
}

/** TLS-Handshake aus Sicht des Servers. */
export async function serverHandshake(
	tcp: TCPConnection,
	certificate: Certificate,
	serverKey: RsaKey
): Promise<{ channel: SecureChannel; session: TlsServerSession }> {
	const { messages, rest } = await collectHandshake(tcp, (msgs) =>
		msgs.some((m) => m.type === 'ClientHello')
	);
	const clientHello = messages.find((m) => m.type === 'ClientHello')!;
	const A = Number(field(clientHello, FIELD.keyShareA));
	const clientRandom = field(clientHello, FIELD.clientRandom);
	if (!Number.isInteger(A) || isWeakDhValue(A) || !clientRandom) {
		abortWithAlert(tcp, 'Ungültiger Handshake');
		throw new TlsError('Ungültiges ClientHello.');
	}

	const serverRandom = randomHex();
	// b so wählen, dass auch K = Aᵇ mod p nicht 1 oder p − 1 ist
	const b = randomDhSecret((exponent) => isWeakDhValue(modPow(A, exponent, DH_P)));
	const B = modPow(DH_G, b, DH_P);
	const serverHello = handshakeMessage('ServerHello', [
		[FIELD.serverRandom, serverRandom],
		[FIELD.cipherSuite, CIPHER_SUITE],
		[FIELD.keyShareB, String(B)]
	]);
	const certMessage = certificateMessage(certificate);
	const { h } = hashModN(clientHello.text + serverHello.text + certMessage.text, serverKey.n);
	const verifyMessage = handshakeMessage('CertificateVerify', [
		[FIELD.signedData, 'SHA-256(ClientHello + ServerHello + Certificate) mod n'],
		[FIELD.signature, String(modPow(h, serverKey.d, serverKey.n))]
	]);

	const K = modPow(A, b, DH_P);
	const key = await deriveAesKey(K, clientRandom, serverRandom);
	const channel = new SecureChannel(tcp, key, false, rest);
	// ServerHello, Certificate und CertificateVerify gehen gemeinsam in einem Segment raus. Nicht auf
	// das ACK warten: Danach kann sofort die (verschlüsselte) Anfrage des Clients kommen.
	try {
		tcp.send(concatBytes([serverHello, certMessage, verifyMessage].map((m) => encodeHandshake(m))));
	} catch (error) {
		throw new TlsError(toError(error).message);
	}
	return {
		channel,
		session: { serverName: field(clientHello, FIELD.serverName) ?? '', A, b, B, K }
	};
}
