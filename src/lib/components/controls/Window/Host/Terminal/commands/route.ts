import { getSubnetAddress, isValidIPv4, isValidNetmask } from '$lib/engine/helpers';
import type { CommandHandler } from '../types';
import { formatTable } from './format';

/**
 * route: zeigt die Routingtabelle des Geräts. Ein Rechner kennt nur sein eigenes Netz (direkt
 * erreichbar) und schickt alles andere an das Standardgateway.
 */
export const routeCommand: CommandHandler = async ({ term, currentNode }) => {
	const { ipAddress, netmask, gateway } = currentNode.config;
	if (!isValidIPv4(ipAddress) || !isValidNetmask(netmask)) {
		term.writeln('Keine Routen: Das Gerät hat keine gültige IP-Adresse/Subnetzmaske.');
		return;
	}

	const rows: string[][] = [
		[getSubnetAddress(ipAddress, netmask), netmask, 'direkt verbunden', ipAddress]
	];
	if (isValidIPv4(gateway)) rows.push(['0.0.0.0', '0.0.0.0', gateway, ipAddress]);

	term.writeln('Routingtabelle:');
	for (const line of formatTable(['Ziel', 'Netzmaske', 'Gateway', 'Schnittstelle'], rows)) {
		term.writeln('  ' + line);
	}
	if (!isValidIPv4(gateway)) {
		term.writeln(
			'Kein Standardgateway: Adressen außerhalb des eigenen Netzes sind nicht erreichbar.'
		);
	}
};
