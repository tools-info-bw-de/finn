import { isValidIPv4 } from '$lib/engine/helpers';
import type { CommandHandler } from '../types';
import { BOLD, RESET } from './format';

/** ipconfig: zeigt die Netzwerkkonfiguration des Geräts. */
export const ipconfigCommand: CommandHandler = async ({ term, currentNode }) => {
	const { config } = currentNode;
	const value = (text: string) => (text && text.trim() ? text : '(nicht gesetzt)');
	const rows: [string, string][] = [
		['Adressvergabe', currentNode.useDHCP ? 'automatisch (DHCP)' : 'statisch'],
		['MAC-Adresse', value(config.macAddress)],
		[
			'IPv4-Adresse',
			isValidIPv4(config.ipAddress)
				? config.ipAddress
				: currentNode.useDHCP
					? '(noch keine Adresse per DHCP erhalten)'
					: value(config.ipAddress)
		],
		['Subnetzmaske', value(config.netmask)],
		['Standardgateway', value(config.gateway)],
		['DNS-Server', value(config.dns)]
	];
	term.writeln(`${BOLD}Netzwerkkonfiguration von ${currentNode.name}${RESET}`);
	const width = Math.max(...rows.map(([label]) => label.length));
	for (const [label, text] of rows) {
		term.writeln(`  ${(label + ' ').padEnd(width + 2, '.')} : ${text}`);
	}
};
