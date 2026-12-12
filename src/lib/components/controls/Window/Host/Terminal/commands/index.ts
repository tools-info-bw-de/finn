import type { CommandDefinition } from '../types';
import { arpCommand } from './arp';
import { helpCommand } from './help';
import { hostCommand } from './host';
import { ipconfigCommand } from './ipconfig';
import { pingCommand } from './ping';
import { routeCommand } from './route';
import { tracerouteCommand } from './traceroute';

export const commandRegistry: Record<string, CommandDefinition> = {
	arp: {
		run: arpCommand,
		usage: 'arp',
		description: 'ARP-Tabelle anzeigen (welche IP-Adresse zu welcher MAC-Adresse gehört)'
	},
	clear: {
		run: async ({ term }) => term.clear(),
		usage: 'clear',
		description: 'Bildschirm leeren (auch Strg+L)'
	},
	exit: {
		run: async ({ currentNode }) => {
			if (currentNode.currentApp === 'terminal') currentNode.closeCurrentApp();
		},
		usage: 'exit',
		description: 'Terminal schließen'
	},
	help: { run: helpCommand, usage: 'help', description: 'Diese Übersicht anzeigen' },
	host: {
		run: hostCommand,
		usage: 'host <Name>',
		description: 'Namen per DNS in eine IP-Adresse auflösen'
	},
	ipconfig: {
		run: ipconfigCommand,
		usage: 'ipconfig',
		description: 'Netzwerkkonfiguration anzeigen (IP-Adresse, Gateway, DNS …)'
	},
	ping: {
		run: pingCommand,
		usage: 'ping <Ziel>',
		description: 'Erreichbarkeit eines Geräts prüfen (ICMP Echo)'
	},
	route: {
		run: routeCommand,
		usage: 'route',
		description: 'Routingtabelle anzeigen (wohin Pakete geschickt werden)'
	},
	traceroute: {
		run: tracerouteCommand,
		usage: 'traceroute <Ziel>',
		description: 'Weg der Pakete zum Ziel über alle Router anzeigen'
	}
};
