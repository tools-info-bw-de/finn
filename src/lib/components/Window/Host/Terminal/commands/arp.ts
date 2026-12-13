import type { CommandHandler } from '../types';
import { formatTable } from './format';

/** arp: zeigt die ARP-Tabelle (IP-Adresse -> MAC-Adresse) des Geräts. */
export const arpCommand: CommandHandler = async ({ term, currentNode }) => {
	const entries = Object.entries(currentNode.arpService.table);
	term.writeln(`Schnittstelle: ${currentNode.config.ipAddress || '(keine IP-Adresse)'}`);
	if (entries.length === 0) {
		term.writeln('Die ARP-Tabelle ist leer (noch keine Adressen aufgelöst).');
		return;
	}
	entries.sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
	for (const line of formatTable(['IP-Adresse', 'MAC-Adresse'], entries)) term.writeln('  ' + line);
};
