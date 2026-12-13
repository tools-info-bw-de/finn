import {
	cables,
	getCableEndpointByUuid,
	highlightedCable,
	newCable,
	removeCable
} from '$lib/states/cables.svelte';
import { pan, zoom } from '$lib/states/canvas.svelte';
import { hosts } from '$lib/states/hosts.svelte';
import { editNode, nodes, nodeSpawn, nodeToSniff, windows } from '$lib/states/nodes.svelte';
import { settings } from '$lib/states/settings.svelte';
import {
	certificateAuthority,
	resetCertificateAuthority,
	restoreCertificateAuthority
} from '$lib/states/certificateAuthority.svelte';
import { Cable } from './Cable.svelte';
import type { DataLinkLayer } from './DataLinkLayer.svelte';
import { Host } from './Host.svelte';
import { Router } from './Router.svelte';
import { SimulationEventBus } from './SimulationEventBus';
import { SwitchWifi } from './SwitchWifi.svelte';
import { clearAllSimTimers } from './simulationTimers';
import type { AppType } from './types';

/*
{
  canvas: {
    pan: { x: number, y: number },
    zoom: number
  },
  nodes: [{
    uuid: string,
    type: 'switch' | 'router' | 'host',
    name: string,
    x: number,
    y: number,
	uuid: string,
	mac: string,
	ip: string,
	netmask: string,
	gateway: string,
  }],
  windows: WindowData[]
  }
}
*/

export function saveState(): string {
	// Knoten speichern
	const nodesStates = [];
	for (const node of nodes) {
		if (node.type === 'desktop' || node.type === 'notebook') {
			const n = node as Host;
			nodesStates.push({
				uuid: n.uuid,
				type: n.type,
				name: n.name,
				x: n.x,
				y: n.y,
				mac: n.config.macAddress,
				ip: n.config.ipAddress,
				netmask: n.config.netmask,
				gateway: n.config.gateway,
				dns: n.config.dns,
				dataLinkLayerUuid: n.dataLinkLayer.uuid,
				useDHCP: n.useDHCP || undefined,
				// DHCP-Server nur speichern, wenn er eingeschaltet ist
				dhcpServer: n.dhcp.server.enabled ? n.dhcp.toJSON() : undefined,
				fileSystem: n.fileSystem.toJSON(),
				// Dienste (Echo-/Web-Server, Browser, Client) liefern ihren Zustand per toJSON()
				apps: n.apps.map(({ type, content }) => ({ type, content })),
				currentApp: n.currentApp
			});
		} else if (node.type === 'router') {
			const n = node as Router;
			nodesStates.push({
				uuid: n.uuid,
				type: n.type,
				name: n.name,
				x: n.x,
				y: n.y,
				// Speichere die UUID der DataLinkLayer für jedes Interface
				interfaces: n.interfaces.map((iface) => ({
					uuid: iface.uuid,
					dataLinkLayerUuid: iface.dataLinkLayer.uuid,
					config: {
						ipAddress: iface.networkLayer.config.ipAddress,
						netmask: iface.networkLayer.config.netmask,
						macAddress: iface.networkLayer.config.macAddress,
						gateway: iface.networkLayer.config.gateway
					}
				})),
				// Nur speichern, wenn händisch bearbeitet; sonst wird sie beim Laden neu erzeugt
				routingTable: n.routingTableCustomized ? n.routingTableToJSON() : undefined
			});
		} else if (node.type === 'switch') {
			const n = node as SwitchWifi;
			nodesStates.push({
				uuid: n.uuid,
				type: n.type,
				name: n.name,
				x: n.x,
				y: n.y
			});
		}
	}

	// Kabel speichern
	const cablesStates = [];
	for (const cable of cables) {
		let fromEndpointUuid;
		let toEndpointUuid;

		// Finde den "From"-Endpunkt des Kabels
		let n = nodes.find((n) => n.uuid === cable.from);
		if (n instanceof Host) {
			fromEndpointUuid = (n as Host).dataLinkLayer.uuid;
		} else if (n instanceof SwitchWifi) {
			fromEndpointUuid = undefined; // Switches haben keine eindeutige UUID für Ports, daher setzen wir es auf undefined
		} else if (n instanceof Router) {
			// Für Router müssen wir die Schnittstelle finden, die mit dem Kabel verbunden ist
			const router = n as Router;
			const iface = router.interfaces.find(
				(i) => i.dataLinkLayer.uuid === (cable.cable.endA! as DataLinkLayer).uuid
			);
			fromEndpointUuid = iface ? iface.dataLinkLayer.uuid : undefined;
		}

		// Finde den "To"-Endpunkt des Kabels
		n = nodes.find((n) => n.uuid === cable.to);
		if (n instanceof Host) {
			toEndpointUuid = (n as Host).dataLinkLayer.uuid;
		} else if (n instanceof SwitchWifi) {
			toEndpointUuid = undefined; // Switches haben keine eindeutige UUID für Ports, daher setzen wir es auf undefined
		} else if (n instanceof Router) {
			// Für Router müssen wir die Schnittstelle finden, die mit dem Kabel verbunden ist
			const router = n as Router;
			const iface = router.interfaces.find(
				(i) => i.dataLinkLayer.uuid === (cable.cable.endB! as DataLinkLayer).uuid
			)!;
			toEndpointUuid = iface.dataLinkLayer.uuid;
		}

		cablesStates.push({
			cableuuid: cable.cableuuid,
			fromNodeUuid: cable.from,
			fromEndpointUuid: fromEndpointUuid,
			toNodeUuid: cable.to,
			toEndpointUuid: toEndpointUuid
		});
	}

	const state = {
		canvas: {
			pan: { x: pan.x, y: pan.y },
			zoom: zoom.value
		},
		nodes: nodesStates,
		nodeSpawn: { x: nodeSpawn.x, y: nodeSpawn.y },
		cables: cablesStates,
		// Schlüsselpaar der Zertifizierungsstelle (nur, wenn HTTPS schon einmal genutzt wurde)
		ca: certificateAuthority.key ? { ...certificateAuthority.key } : undefined
	};

	return JSON.stringify(state);
}

/** Aktuelles Netz als Datei „Netzwerk.finn“ herunterladen (Button „Speichern“ bzw. Strg+S). */
export function downloadState(): void {
	const blob = new Blob([saveState()], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = 'Netzwerk.finn';
	a.click();
	URL.revokeObjectURL(url);
}

/**
 * Tastenkürzel Strg+S (macOS: Cmd+S): speichert das Netz statt den Browserdialog
 * „Seite speichern“ zu öffnen. Hat schon jemand anderes die Taste verarbeitet
 * (z. B. der Code-Editor, der dort die geöffnete Datei speichert), passiert nichts.
 */
export function handleSaveShortcut(event: KeyboardEvent): void {
	if (event.defaultPrevented || event.altKey || event.shiftKey) return;
	if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
	event.preventDefault();
	if (event.repeat) return;
	downloadState();
}

/** Fehler beim Laden eines Netzes; die Meldung ist für Nutzerinnen und Nutzer gedacht. */
export class LoadStateError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = 'LoadStateError';
	}
}

/**
 * Meldung für die Oberfläche (Navbar zeigt sie als Dialog an), z. B. wenn die automatische
 * Sicherung beim Start nicht geladen werden konnte.
 */
export const loadError = $state<{ title: string; message: string }>({ title: '', message: '' });

export function showLoadError(title: string, error: unknown): void {
	loadError.title = title;
	loadError.message =
		error instanceof LoadStateError
			? error.message
			: `Unerwarteter Fehler: ${error instanceof Error ? error.message : String(error)}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SavedState = any;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';

/**
 * Liest und prüft eine gespeicherte Datei, ohne etwas am aktuellen Netz zu ändern.
 * Wirft einen LoadStateError mit verständlicher Meldung, wenn die Datei nicht passt.
 */
function parseState(stateString: string): SavedState {
	let state: unknown;
	try {
		state = JSON.parse(stateString);
	} catch {
		throw new LoadStateError(
			'Die Datei enthält keine lesbaren Daten (kein gültiges JSON). Ist es wirklich eine finn-Datei?'
		);
	}
	if (!isObject(state) || !Array.isArray(state.nodes) || !Array.isArray(state.cables)) {
		throw new LoadStateError(
			'Die Datei ist keine finn-Datei: Die Liste der Geräte oder Kabel fehlt.'
		);
	}

	const problem = (message: string) => new LoadStateError(`Die Datei ist beschädigt: ${message}`);
	const label = (node: Record<string, unknown>, index: number) =>
		isString(node.name) && node.name ? `„${node.name}“` : `Nr. ${index + 1}`;

	// Kabelenden je Gerät: Rechner haben genau eines, Router eines je Schnittstelle
	const endpoints: Record<string, { name: string; type: string; ports: string[] }> =
		Object.create(null);
	state.nodes.forEach((node: unknown, index: number) => {
		if (!isObject(node)) throw problem(`Gerät Nr. ${index + 1} ist ungültig.`);
		const name = label(node, index);
		if (!isString(node.uuid) || !node.uuid) throw problem(`Gerät ${name} hat keine Kennung.`);
		if (Object.hasOwn(endpoints, node.uuid))
			throw problem(`Die Kennung von Gerät ${name} ist doppelt vergeben.`);
		if (!isString(node.name)) throw problem(`Gerät Nr. ${index + 1} hat keinen Namen.`);

		let ports: string[] = [];
		if (node.type === 'desktop' || node.type === 'notebook') {
			for (const field of ['mac', 'ip', 'netmask', 'dataLinkLayerUuid']) {
				if (!isString(node[field])) throw problem(`Bei Rechner ${name} fehlt „${field}“.`);
			}
			if (node.apps !== undefined && !Array.isArray(node.apps)) {
				throw problem(`Die Apps von Rechner ${name} sind ungültig.`);
			}
			ports = [node.dataLinkLayerUuid as string];
		} else if (node.type === 'router') {
			if (!Array.isArray(node.interfaces)) {
				throw problem(`Bei Router ${name} fehlen die Schnittstellen.`);
			}
			for (const iface of node.interfaces) {
				if (
					!isObject(iface) ||
					!isString(iface.uuid) ||
					!isString(iface.dataLinkLayerUuid) ||
					!isObject(iface.config)
				) {
					throw problem(`Eine Schnittstelle von Router ${name} ist ungültig.`);
				}
				ports.push(iface.dataLinkLayerUuid);
			}
			if (node.routingTable !== undefined && !Array.isArray(node.routingTable)) {
				throw problem(`Die Routingtabelle von Router ${name} ist ungültig.`);
			}
		} else if (node.type !== 'switch') {
			throw problem(`Gerät ${name} hat den unbekannten Typ „${String(node.type)}“.`);
		}
		endpoints[node.uuid] = { name, type: node.type, ports };
	});

	const usedPorts: string[] = [];
	state.cables.forEach((cable: unknown, index: number) => {
		const which = `Kabel Nr. ${index + 1}`;
		if (!isObject(cable)) throw problem(`${which} ist ungültig.`);
		const from = isString(cable.fromNodeUuid) ? endpoints[cable.fromNodeUuid] : undefined;
		const to = isString(cable.toNodeUuid) ? endpoints[cable.toNodeUuid] : undefined;
		if (!from || !to) throw problem(`${which} ist mit einem Gerät verbunden, das es nicht gibt.`);
		if (cable.fromNodeUuid === cable.toNodeUuid) {
			throw problem(`${which} verbindet ${from.name} mit sich selbst.`);
		}
		for (const [end, endpoint] of [
			[from, cable.fromEndpointUuid],
			[to, cable.toEndpointUuid]
		] as const) {
			if (end.type === 'switch') continue;
			const given = isString(endpoint) && endpoint ? endpoint : undefined;
			// Router ohne Angabe: beim Aufbau wird die erste freie Schnittstelle genommen
			if (!given && end.type === 'router') continue;
			const port = given ?? end.ports[0];
			if (!end.ports.includes(port)) {
				throw problem(`${which} endet an einem Anschluss von ${end.name}, den es nicht gibt.`);
			}
			if (usedPorts.includes(port)) {
				throw problem(`An einem Anschluss von ${end.name} stecken mehrere Kabel.`);
			}
			usedPorts.push(port);
		}
	});

	return state;
}

/**
 * Lädt den Zustand des Netzwerks aus einem JSON-String. Die Datei wird zuerst geprüft; ist sie
 * fehlerhaft, bleibt das aktuelle Netz unverändert und es wird ein LoadStateError geworfen.
 * Scheitert der Aufbau trotzdem, wird das vorherige Netz wiederhergestellt.
 * @param stateString Inhalt aus der JSON-Datei
 */
export function loadState(stateString: string, keepView = false): void {
	const state = parseState(stateString);
	const backup = saveState();
	try {
		applyState(state, keepView);
	} catch (error) {
		console.error('Fehler beim Laden des Netzes:', error);
		try {
			applyState(JSON.parse(backup), false);
		} catch {
			resetProject();
		}
		throw new LoadStateError(
			`Das Netz konnte nicht aufgebaut werden (${error instanceof Error ? error.message : String(error)}). ` +
				'Das bisherige Netz bleibt erhalten.',
			{ cause: error }
		);
	}
}

/** Baut das (geprüfte) Netz auf. Vorher wird der aktuelle Zustand zurückgesetzt. */
function applyState(state: SavedState, keepView: boolean): void {
	// Alles erst mal löschen & zurücksetzen, bevor der neue Zustand geladen wird
	resetProject(keepView);

	settings.mode = 'edit';

	// Canvas
	if (!keepView) {
		pan.x = Number(state.canvas?.pan?.x) || 0;
		pan.y = Number(state.canvas?.pan?.y) || 0;
		zoom.value = Number(state.canvas?.zoom) || 1;
	}

	// Zertifizierungsstelle vor den Knoten: Webserver prüfen beim Laden ihre Zertifikate
	restoreCertificateAuthority(state.ca);

	// Nodes
	for (const nodeData of state.nodes) {
		let node;
		if (nodeData.type === 'desktop' || nodeData.type === 'notebook') {
			node = new Host(
				nodeData.name,
				nodeData.mac,
				nodeData.ip,
				nodeData.netmask,
				nodeData.type,
				nodeData.gateway,
				nodeData.dns,
				nodeData.dataLinkLayerUuid
			);
			node.useDHCP = nodeData.useDHCP ?? false;
			node.dhcp.restore(nodeData.dhcpServer);
			const apps: { type: AppType; content: unknown }[] = nodeData.apps ?? [];
			node.loadFileSystem(
				nodeData.fileSystem,
				apps.some((app) => app.type === 'web-server')
			);
			const host = node;
			node.apps = apps.map((app) => host.restoreApp(app.type, app.content));
			node.currentApp = nodeData.currentApp ?? '';
		} else if (nodeData.type === 'router') {
			node = new Router(nodeData.name, nodeData.interfaces.length);
			for (const ifaceData of nodeData.interfaces) {
				// Nutze das 1. oder 2. Default-Interface, ansonsten erstelle ein neues
				node.addInterfaceFromFile(
					ifaceData.uuid,
					ifaceData.dataLinkLayerUuid,
					ifaceData.config.ipAddress,
					ifaceData.config.netmask,
					ifaceData.config.macAddress,
					ifaceData.config.gateway
				);
			}
			if (nodeData.routingTable) node.loadRoutingTable(nodeData.routingTable);
		} else {
			node = new SwitchWifi(nodeData.name);
		}
		node.x = Number(nodeData.x) || 0;
		node.y = Number(nodeData.y) || 0;
		node.uuid = nodeData.uuid; // Setze die UUID auf den gespeicherten Wert
		nodes.push(node);
	}

	// Cables
	for (const cableData of state.cables) {
		const from = getCableEndpointByUuid(cableData.fromNodeUuid, cableData.fromEndpointUuid);
		const to = getCableEndpointByUuid(cableData.toNodeUuid, cableData.toEndpointUuid);
		if (!from || !to) throw new Error(`Kabel ${cableData.cableuuid} ohne Anschluss`);
		const c = new Cable(from, to);
		c.uuid = cableData.cableuuid ?? c.uuid; // Setze die UUID auf den gespeicherten Wert
		cables.push({
			cableuuid: c.uuid,
			from: cableData.fromNodeUuid,
			to: cableData.toNodeUuid,
			cable: c
		});
	}
}

/**
 * Setzt das Projekt zurück.
 * @param keepView Ansicht behalten (Fenster, Pan/Zoom, Sniffer-Auswahl) – für den Neuaufbau des
 *   Netzes beim Verlassen des Play-Modus.
 */
export function resetProject(keepView = false) {
	// Zuerst alle noch laufenden Abläufe der Simulation stoppen (Pakete unterwegs, Wiederholungen …)
	clearAllSimTimers();

	for (const { cableuuid } of [...cables]) {
		removeCable(cableuuid);
	}

	for (const node of nodes) {
		if (node instanceof Host) node.dispose();
	}
	nodes.splice(0);

	if (!keepView) {
		windows.splice(0);
		hosts.splice(0);

		pan.x = 0;
		pan.y = 0;
		zoom.value = 1;

		nodeToSniff.nodeUuid = '';
		nodeToSniff.dataLinkLayerUuid = '';

		resetCertificateAuthority();
	}

	editNode.uuid = '';
	highlightedCable.uuid = '';
	newCable.adding = false;
	newCable.uuids = [];

	SimulationEventBus.getInstance().clear();
}

/**
 * Beendet die Simulation: stoppt alle laufenden Abläufe und baut das Netz aus seinem gespeicherten
 * Zustand neu auf. Damit sind alle Laufzeitdaten (Verbindungen, ARP-/MAC-Tabellen, DHCP-Leases,
 * Mitschnitte …) wieder im Ausgangszustand; Konfiguration, Dateien und Fenster bleiben erhalten.
 */
export function stopSimulation(): void {
	clearAllSimTimers();
	try {
		loadState(saveState(), true);
	} catch (error) {
		showLoadError('Simulation konnte nicht zurückgesetzt werden', error);
	}
}

// ---------------------------------------------------------------------------
// Automatisches Speichern im localStorage
// ---------------------------------------------------------------------------

const AUTOSAVE_KEY = 'finn-autosave';
const AUTOSAVE_INTERVAL_MS = 5000;

let lastAutosave: string | null = null;

/** Speichert den aktuellen Zustand im localStorage (nur wenn er sich geändert hat). */
export function autosave(): void {
	try {
		const state = saveState();
		if (state === lastAutosave) return;
		localStorage.setItem(AUTOSAVE_KEY, state);
		lastAutosave = state;
	} catch (error) {
		// z. B. Speicher voll oder localStorage gesperrt -> beim nächsten Intervall erneut versuchen
		console.warn('Automatisches Speichern fehlgeschlagen:', error);
	}
}

/** Lädt das zuletzt automatisch gespeicherte Netz, falls vorhanden. */
export function restoreAutosave(): void {
	let state: string | null;
	try {
		state = localStorage.getItem(AUTOSAVE_KEY);
	} catch {
		return;
	}
	if (!state) return;
	try {
		loadState(state);
		lastAutosave = state;
	} catch (error) {
		showLoadError('Letztes Netz konnte nicht wiederhergestellt werden', error);
	}
}

/**
 * Stellt das letzte Netz wieder her und speichert danach alle 5 Sekunden sowie beim Verlassen
 * der Seite. Gibt eine Aufräumfunktion zurück.
 */
export function startAutosave(): () => void {
	restoreAutosave();
	const interval = setInterval(autosave, AUTOSAVE_INTERVAL_MS);
	window.addEventListener('pagehide', autosave);
	return () => {
		clearInterval(interval);
		window.removeEventListener('pagehide', autosave);
	};
}
