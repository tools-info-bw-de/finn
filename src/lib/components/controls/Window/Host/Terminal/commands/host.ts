import { isValidIPv4 } from '$lib/engine/helpers';
import type { CommandHandler } from '../types';
import { RED, RESET, dnsErrorText } from './format';

/** host: löst einen Namen per DNS auf (A-Eintrag und, falls vorhanden, MX-Eintrag). */
export const hostCommand: CommandHandler = async ({ term, args, currentNode, signal }) => {
	const name = args[0];
	if (!name) {
		term.writeln(`${RED}Fehler: Namen angeben (z.B. host www.schule.de)${RESET}`);
		return;
	}
	if (isValidIPv4(name)) {
		term.writeln(
			`${name} ist bereits eine IP-Adresse (Rückwärtsauflösung wird nicht unterstützt).`
		);
		return;
	}

	let address: string | undefined;
	let addressError: unknown;
	try {
		address = await currentNode.dns.resolveA(name);
	} catch (error) {
		addressError = error;
	}
	if (signal.aborted) return;
	if (address) term.writeln(`${name} hat die Adresse ${address}`);

	// Mailserver der Domain (nur anzeigen, wenn es einen gibt)
	try {
		const mx = await currentNode.dns.resolveMX(name);
		if (signal.aborted) return;
		term.writeln(
			`E-Mails für ${name} verarbeitet ${mx.mxDomain}${mx.address ? ` (${mx.address})` : ''}`
		);
	} catch {
		// kein MX-Eintrag
	}

	if (!address && !signal.aborted) term.writeln(`${RED}${dnsErrorText(addressError)}${RESET}`);
};
