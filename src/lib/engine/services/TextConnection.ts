import type { ApplicationProtocol, TCPConnection, TCPService } from './TCPService';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type Reader =
	| { kind: 'line'; resolve: (line: string) => void; reject: (error: Error) => void }
	| {
			kind: 'bytes';
			count: number;
			resolve: (bytes: Uint8Array) => void;
			reject: (error: Error) => void;
	  };

/**
 * Zeilenbasierte Textverbindung über TCP (für SMTP und IMAP).
 *
 * - send(): Jeder Aufruf wird als eigenes TCP-Senden verschickt (im Sniffer ein Befehl pro
 *   Paket). Aufrufe werden in eine Warteschlange gestellt, weil TCP hier nach Stop-and-Wait
 *   arbeitet und immer nur ein Segment unterwegs sein darf.
 * - readLine()/readBytes(): Empfangene Daten werden gepuffert und zeilen- bzw. byteweise gelesen.
 */
export class TextConnection {
	private buffer: Uint8Array = new Uint8Array(0);
	private reader?: Reader;
	private queue: { data: Uint8Array; resolve: () => void; reject: (error: Error) => void }[] = [];
	private sending = false;
	private failure?: Error;
	private lastSend: Promise<void> = Promise.resolve();
	private readonly detach: (() => void)[];

	constructor(public readonly connection: TCPConnection) {
		this.detach = [
			connection.onData((data) => {
				const merged = new Uint8Array(this.buffer.length + data.length);
				merged.set(this.buffer);
				merged.set(data, this.buffer.length);
				this.buffer = merged;
				this.serveReader();
			}),
			connection.onClose(() => this.fail(new Error('Die Verbindung wurde beendet.'))),
			connection.onError((error) => this.fail(error))
		];
	}

	public get remoteIp(): string {
		return this.connection.remoteIp;
	}

	public get remotePort(): number {
		return this.connection.remotePort;
	}

	public get isOpen(): boolean {
		return !this.failure;
	}

	/** Sendet Text; das Promise erfüllt sich, sobald die Gegenseite den Empfang bestätigt hat. */
	public send(text: string): Promise<void> {
		if (this.failure) return Promise.reject(this.failure);
		const promise = new Promise<void>((resolve, reject) => {
			this.queue.push({ data: encoder.encode(text), resolve, reject });
			this.sendNext();
		});
		// Für close(): auf das letzte Senden warten, Fehler dabei aber nicht weiterreichen
		this.lastSend = promise.catch(() => undefined);
		return promise;
	}

	public readLine(): Promise<string> {
		return new Promise((resolve, reject) => {
			this.setReader({ kind: 'line', resolve, reject });
		});
	}

	public readBytes(count: number): Promise<Uint8Array> {
		return new Promise((resolve, reject) => {
			this.setReader({ kind: 'bytes', count, resolve, reject });
		});
	}

	/** Schließt die Verbindung, nachdem alles Gesendete bestätigt wurde. */
	public async close(): Promise<void> {
		await this.lastSend;
		if (this.failure) {
			this.release();
			return;
		}
		await new Promise<void>((resolve) => {
			try {
				this.connection.close(
					() => resolve(),
					() => resolve()
				);
			} catch {
				// Gegenseite baut die Verbindung bereits ab
				resolve();
			}
		});
		this.fail(new Error('Die Verbindung wurde beendet.'));
		this.release();
	}

	/** Sofort aufgeben (z. B. App geschlossen): versucht noch ein sauberes Schließen. */
	public abort(): void {
		if (!this.failure) {
			try {
				this.connection.close();
			} catch {
				// Es wartet noch ein Segment oder die Verbindung ist schon zu
			}
		}
		this.fail(new Error('Die Verbindung wurde abgebrochen.'));
		this.release();
	}

	private release(): void {
		for (const detach of this.detach.splice(0)) detach();
	}

	private setReader(reader: Reader): void {
		if (this.reader) {
			reader.reject(new Error('Es wird bereits gelesen.'));
			return;
		}
		this.reader = reader;
		this.serveReader();
	}

	private serveReader(): void {
		const reader = this.reader;
		if (!reader) return;

		if (reader.kind === 'line') {
			const newline = this.buffer.indexOf(10); // \n
			if (newline !== -1) {
				let end = newline;
				if (end > 0 && this.buffer[end - 1] === 13) end--; // \r
				const line = decoder.decode(this.buffer.subarray(0, end));
				this.buffer = this.buffer.slice(newline + 1);
				this.reader = undefined;
				reader.resolve(line);
				return;
			}
		} else if (this.buffer.length >= reader.count) {
			const bytes = this.buffer.slice(0, reader.count);
			this.buffer = this.buffer.slice(reader.count);
			this.reader = undefined;
			reader.resolve(bytes);
			return;
		}

		// Erst wenn die gepufferten Daten nicht reichen, führt ein Verbindungsende zum Fehler
		if (this.failure) {
			this.reader = undefined;
			reader.reject(this.failure);
		}
	}

	private sendNext(): void {
		if (this.sending) return;
		const item = this.queue.shift();
		if (!item) return;
		if (this.failure) {
			item.reject(this.failure);
			this.sendNext();
			return;
		}
		this.sending = true;
		const done = (error?: Error) => {
			this.sending = false;
			if (error) {
				item.reject(error);
				this.fail(error);
			} else {
				item.resolve();
			}
			this.sendNext();
		};
		try {
			this.connection.send(
				item.data,
				() => done(),
				(error) => done(error)
			);
		} catch (error) {
			done(error instanceof Error ? error : new Error(String(error)));
		}
	}

	private fail(error: Error): void {
		if (this.failure) return;
		this.failure = error;
		for (const item of this.queue.splice(0)) item.reject(error);
		this.serveReader();
	}
}

/** Baut eine TCP-Verbindung auf und liefert sie als Textverbindung. */
export function openTextConnection(
	tcp: TCPService,
	ip: string,
	port: number,
	protocol: ApplicationProtocol
): Promise<TextConnection> {
	return new Promise((resolve, reject) => {
		try {
			tcp.connect(
				ip,
				port,
				(connection) => resolve(new TextConnection(connection)),
				(error) => reject(error),
				protocol
			);
		} catch (error) {
			reject(error instanceof Error ? error : new Error(String(error)));
		}
	});
}
