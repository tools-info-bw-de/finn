/**
 * Hilfsfunktionen für Simulationstests: Netze aus dem Speicherformat aufbauen, Simulation starten,
 * auf Ereignisse warten und Terminal-Befehle ohne Browser ausführen.
 */
import { loadState, resetProject } from '$lib/engine/saveLoadState.svelte';
import { nodes } from '$lib/states/nodes.svelte';
import { settings } from '$lib/states/settings.svelte';
import { Host } from '$lib/engine/Host.svelte';
import { Router } from '$lib/engine/Router.svelte';
import { SwitchWifi } from '$lib/engine/SwitchWifi.svelte';
import { commandRegistry } from '$lib/components/Window/Host/Terminal/commands';
import type { Terminal } from '@xterm/xterm';
import type { AppType } from '$lib/engine/types';
import { SimulationEventBus } from '$lib/engine/SimulationEventBus';
import { getSubnetAddress } from '$lib/engine/helpers';

/** Hinweise, die die Simulation unten rechts einblenden würde (seit dem letzten Start). */
export const notices: string[] = [];
let stopNotices: (() => void) | undefined;

let macCounter = 0;
function nextMac(prefix: string): string {
	macCounter++;
	return `${prefix}:00:00:00:${(macCounter >> 8).toString(16).padStart(2, '0')}:${(macCounter & 255)
		.toString(16)
		.padStart(2, '0')}`.toUpperCase();
}

export type HostSpec = {
	name: string;
	ip?: string;
	netmask?: string;
	gateway?: string;
	dns?: string;
	useDHCP?: boolean;
	dhcpServer?: {
		enabled: boolean;
		rangeStart: string;
		rangeEnd: string;
		gateway: string;
		dns: string;
		staticLeases?: { mac: string; ip: string }[];
	};
	apps?: { type: AppType; content: unknown }[];
	type?: 'desktop' | 'notebook';
};

export type RouteSpec = { subnet: string; netmask: string; nextHop: string | null; iface: number };
export type RouterSpec = {
	name: string;
	interfaces: { ip: string; netmask?: string; gateway?: string }[];
	routes?: RouteSpec[];
};

type SavedNode = Record<string, unknown>;

/** Baut den Speicherstand eines Netzes zusammen (gleiches Format wie die .finn-Dateien). */
export class NetworkBuilder {
	private savedNodes: SavedNode[] = [];
	private cables: Record<string, string>[] = [];
	// Name -> [Knoten-UUID, Endpunkt-UUIDs]
	private endpoints = new Map<string, { node: string; ports: string[]; used: number }>();

	host(spec: HostSpec): this {
		const uuid = `host-${spec.name}`;
		const port = `dl-${spec.name}`;
		this.savedNodes.push({
			uuid,
			type: spec.type ?? 'desktop',
			name: spec.name,
			x: 0,
			y: 0,
			mac: nextMac('AA'),
			ip: spec.ip ?? '',
			netmask: spec.netmask ?? '255.255.255.0',
			gateway: spec.gateway ?? '',
			dns: spec.dns ?? '',
			useDHCP: spec.useDHCP ?? false,
			dhcpServer: spec.dhcpServer,
			dataLinkLayerUuid: port,
			apps: spec.apps ?? [],
			currentApp: ''
		});
		this.endpoints.set(spec.name, { node: uuid, ports: [port], used: 0 });
		return this;
	}

	router(spec: RouterSpec): this {
		const uuid = `router-${spec.name}`;
		const interfaces = spec.interfaces.map((iface, i) => ({
			uuid: `${spec.name}-if${i}`,
			dataLinkLayerUuid: `${spec.name}-dl${i}`,
			config: {
				ipAddress: iface.ip,
				netmask: iface.netmask ?? '255.255.255.0',
				macAddress: nextMac('BB'),
				gateway: iface.gateway ?? ''
			}
		}));
		this.savedNodes.push({
			uuid,
			type: 'router',
			name: spec.name,
			x: 0,
			y: 0,
			interfaces,
			// Eine gespeicherte Tabelle ersetzt die automatische vollständig. Daher wie in der App
			// zuerst die direkt verbundenen Netze, dann die zusätzlichen Routen.
			routingTable: spec.routes && [
				...spec.interfaces
					.map((iface, i) => ({
						subnet: getSubnetAddress(iface.ip, iface.netmask ?? '255.255.255.0'),
						netmask: iface.netmask ?? '255.255.255.0',
						nextHop: null,
						iface: interfaces[i].uuid
					}))
					.filter((c) => !spec.routes!.some((r) => r.subnet === c.subnet && r.nextHop === null)),
				...spec.routes.map((r) => ({
					subnet: r.subnet,
					netmask: r.netmask,
					nextHop: r.nextHop,
					iface: interfaces[r.iface].uuid
				}))
			]
		});
		this.endpoints.set(spec.name, {
			node: uuid,
			ports: interfaces.map((i) => i.dataLinkLayerUuid),
			used: 0
		});
		return this;
	}

	switch(name: string, ports = 8): this {
		const uuid = `switch-${name}`;
		this.savedNodes.push({ uuid, type: 'switch', name, x: 0, y: 0 });
		// Switches stellen pro Kabel einen neuen Port bereit; Endpunkt-UUID wird beim Verbinden ermittelt
		this.endpoints.set(name, { node: uuid, ports: Array(ports).fill('switch'), used: 0 });
		return this;
	}

	/** Verbindet zwei Geräte. Bei Routern: `R1:1` = Schnittstelle 1. */
	cable(a: string, b: string): this {
		const end = (spec: string) => {
			const [name, index] = spec.split(':');
			const entry = this.endpoints.get(name);
			if (!entry) throw new Error(`Unbekanntes Gerät ${name}`);
			const port = index !== undefined ? entry.ports[Number(index)] : entry.ports[entry.used++];
			return { node: entry.node, port };
		};
		const from = end(a);
		const to = end(b);
		this.cables.push({
			cableuuid: `cable-${this.cables.length}`,
			fromNodeUuid: from.node,
			fromEndpointUuid: from.port,
			toNodeUuid: to.node,
			toEndpointUuid: to.port
		});
		return this;
	}

	toJSON(): string {
		return JSON.stringify({
			canvas: { pan: { x: 0, y: 0 }, zoom: 1 },
			nodeSpawn: { x: 0, y: 0 },
			nodes: this.savedNodes,
			cables: this.cables
		});
	}

	/** Lädt das Netz und startet die Simulation wie der Button „Ausführen“. */
	start(): void {
		loadState(this.toJSON());
		startSimulation();
	}
}

/** Entspricht dem Wechsel in den Ausführen-Modus (Navbar): ARP leeren, DHCP starten. */
export function startSimulation(): void {
	stopNotices?.();
	notices.length = 0;
	stopNotices = SimulationEventBus.getInstance().onNotice((message) => {
		if (message) notices.push(message);
	});
	settings.speed = 100; // kürzeste Laufzeit pro Kabel (25 ms)
	settings.mode = 'play';
	const hosts = nodes.filter((n) => n instanceof Host) as Host[];
	for (const node of nodes) {
		if (node instanceof Host) node.networkLayer.arpService.emptyTable();
		if (node instanceof Router)
			node.interfaces.forEach((i) => i.networkLayer.arpService.emptyTable());
	}
	hosts.forEach((h) => h.resetDhcpServer());
	hosts.forEach((h) => h.startDhcpClient());
}

export function stopAll(): void {
	stopNotices?.();
	stopNotices = undefined;
	notices.length = 0;
	resetProject();
	settings.mode = 'edit';
}

export function host(name: string): Host {
	const node = nodes.find((n) => n.name === name);
	if (!(node instanceof Host)) throw new Error(`Host ${name} nicht gefunden`);
	return node;
}

export function router(name: string): Router {
	const node = nodes.find((n) => n.name === name);
	if (!(node instanceof Router)) throw new Error(`Router ${name} nicht gefunden`);
	return node;
}

export function switchNode(name: string): SwitchWifi {
	const node = nodes.find((n) => n.name === name);
	if (!(node instanceof SwitchWifi)) throw new Error(`Switch ${name} nicht gefunden`);
	return node;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wartet, bis die Bedingung erfüllt ist (oder wirft nach timeout ms). */
export async function waitFor(
	condition: () => boolean,
	timeout = 10000,
	message = 'Bedingung nicht erfüllt'
): Promise<void> {
	const start = Date.now();
	while (!condition()) {
		if (Date.now() - start > timeout) throw new Error(`${message} (nach ${timeout} ms)`);
		await sleep(20);
	}
}

/** Ein Ping mit Ergebnis: Antwort, ICMP-Fehler oder Zeitüberschreitung. */
export function ping(
	from: Host,
	targetIp: string,
	options: { ttl?: number; timeout?: number } = {}
): Promise<
	| { kind: 'reply'; srcIp: string; ttl: number }
	| { kind: 'error'; srcIp: string; type: string }
	| { kind: 'timeout' }
> {
	const seq = Math.floor(Math.random() * 60000);
	return new Promise((resolve) => {
		const done = (result: Parameters<typeof resolve>[0]) => {
			from.icmp.off('reply', onReply);
			from.icmp.off('error', onError);
			from.icmp.off('timeout', onTimeout);
			clearTimeout(timer);
			resolve(result);
		};
		const onReply = (d: { seq: number; srcIp: string; ttl: number }) =>
			d.seq === seq && done({ kind: 'reply', srcIp: d.srcIp, ttl: d.ttl });
		const onError = (d: { seq: number; srcIp: string; type: string }) =>
			d.seq === seq && done({ kind: 'error', srcIp: d.srcIp, type: d.type });
		const onTimeout = (d: { seq: number }) => d.seq === seq && done({ kind: 'timeout' });
		const timer = setTimeout(() => done({ kind: 'timeout' }), options.timeout ?? 6000);
		from.icmp.on('reply', onReply);
		from.icmp.on('timeout', onTimeout);
		from.icmp.on('error', onError);
		from.icmp.sendPing(targetIp, seq, options.ttl ? { ttl: options.ttl } : {});
	});
}

/** Führt einen Terminal-Befehl aus und liefert die Ausgabe ohne Farbcodes. */
export async function runCommand(
	on: Host,
	line: string,
	options: { abortAfter?: number } = {}
): Promise<string> {
	let output = '';
	const term = {
		write: (text: string) => (output += text),
		writeln: (text: string) => (output += text + '\n'),
		clear: () => (output = '')
	} as unknown as Terminal;
	const [name, ...args] = line.split(' ').filter(Boolean);
	const command = commandRegistry[name];
	if (!command) throw new Error(`Unbekannter Befehl ${name}`);
	const controller = new AbortController();
	if (options.abortAfter) setTimeout(() => controller.abort(), options.abortAfter);
	await command.run({ term, args, currentNode: on, signal: controller.signal });
	// eslint-disable-next-line no-control-regex
	return output.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '');
}
