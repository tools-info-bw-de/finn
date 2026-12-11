import { dotStuff, encodeBase64 } from '../mail';
import type { TextConnection } from './TextConnection';

export type SmtpReply = { code: number; text: string };

/** Fehler im SMTP-Dialog; enthält die Antwort des Servers (z. B. "535 …"). */
export class SmtpError extends Error {
	constructor(
		message: string,
		public readonly reply?: SmtpReply
	) {
		super(message);
		this.name = 'SmtpError';
	}
}

/** Liest eine (ggf. mehrzeilige) SMTP-Antwort: "250-…" Folgezeilen, "250 …" letzte Zeile. */
export async function readSmtpReply(connection: TextConnection): Promise<SmtpReply> {
	const lines: string[] = [];
	for (;;) {
		const line = await connection.readLine();
		lines.push(line);
		if (line.length < 4 || line[3] !== '-') break;
	}
	const code = Number.parseInt(lines[lines.length - 1].slice(0, 3), 10);
	return {
		code: Number.isNaN(code) ? 0 : code,
		text: lines.map((line) => line.slice(4)).join(' ')
	};
}

/**
 * Sendet einen Befehl und prüft die Antwort.
 * @param label Bezeichnung für Fehlermeldungen (damit z. B. kein Passwort darin auftaucht)
 */
async function command(
	connection: TextConnection,
	line: string,
	expected: number[],
	label = line
): Promise<SmtpReply> {
	await connection.send(`${line}\r\n`);
	const reply = await readSmtpReply(connection);
	if (!expected.includes(reply.code)) {
		throw new SmtpError(`${label}: ${reply.code} ${reply.text}`, reply);
	}
	return reply;
}

export type SmtpDeliveryResult = {
	accepted: string[];
	rejected: { address: string; reply: SmtpReply }[];
};

/**
 * Kompletter SMTP-Dialog: Begrüßung, EHLO, (AUTH), MAIL FROM, RCPT TO, DATA, QUIT.
 * Die Verbindung wird am Ende geschlossen – auch im Fehlerfall.
 */
export async function deliverViaSmtp(
	connection: TextConnection,
	options: {
		helo: string;
		auth?: { username: string; password: string };
		from: string;
		recipients: string[];
		data: string;
	}
): Promise<SmtpDeliveryResult> {
	try {
		const greeting = await readSmtpReply(connection);
		if (greeting.code !== 220) {
			throw new SmtpError(`Server nicht bereit: ${greeting.code} ${greeting.text}`, greeting);
		}
		await command(connection, `EHLO ${options.helo}`, [250]);

		if (options.auth) {
			const token = encodeBase64(`\0${options.auth.username}\0${options.auth.password}`);
			await command(connection, `AUTH PLAIN ${token}`, [235], 'Anmeldung');
		}

		await command(connection, `MAIL FROM:<${options.from}>`, [250]);

		const result: SmtpDeliveryResult = { accepted: [], rejected: [] };
		for (const address of options.recipients) {
			await connection.send(`RCPT TO:<${address}>\r\n`);
			const reply = await readSmtpReply(connection);
			if (reply.code === 250 || reply.code === 251) result.accepted.push(address);
			else result.rejected.push({ address, reply });
		}

		if (result.accepted.length > 0) {
			await command(connection, 'DATA', [354]);
			await connection.send(dotStuff(options.data));
			const reply = await readSmtpReply(connection);
			if (reply.code !== 250) {
				throw new SmtpError(`Nachricht abgelehnt: ${reply.code} ${reply.text}`, reply);
			}
		}

		try {
			await command(connection, 'QUIT', [221]);
		} catch {
			// Die Nachricht ist bereits angenommen; ein fehlendes "221" ändert daran nichts
		}
		return result;
	} catch (error) {
		// Server hat etwas abgelehnt: Sitzung trotzdem ordentlich mit QUIT beenden
		if (error instanceof SmtpError && connection.isOpen) {
			await command(connection, 'QUIT', [221]).catch(() => undefined);
		}
		throw error;
	} finally {
		await connection.close();
	}
}
