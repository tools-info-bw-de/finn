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

/**
 * Lädt den Zustand des Netzwerks aus einem JSON-String. Vor dem Laden wird der aktuelle Zustand zurückgesetzt.
 * @param stateString Inhalt aus der JSON-Datei
 */
export function loadState(stateString: string, keepView = false): void {
	// Alles erst mal löschen & zurücksetzen, bevor der neue Zustand geladen wird
	resetProject(keepView);

	settings.mode = 'edit';

	try {
		const state = JSON.parse(stateString);

		// Canvas
		if (!keepView) {
			pan.x = state.canvas.pan.x;
			pan.y = state.canvas.pan.y;
			zoom.value = state.canvas.zoom;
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
					apps.some((app: { type: AppType }) => app.type === 'web-server')
				);
				const host = node;
				node.apps = apps.map((app) => host.restoreApp(app.type, app.content));
				node.currentApp = nodeData.currentApp ?? '';
			} else if (nodeData.type === 'router') {
				node = new Router(nodeData.name, nodeData.interfaces.length);
				//let ifaceIndex = 0;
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
			} else if (nodeData.type === 'switch') {
				node = new SwitchWifi(nodeData.name);
			} else {
				throw new Error(`Unknown node type: ${nodeData.type}`);
			}
			node.x = nodeData.x;
			node.y = nodeData.y;
			node.uuid = nodeData.uuid; // Setze die UUID auf den gespeicherten Wert
			nodes.push(node);
		}

		// Cables
		for (const cableData of state.cables) {
			const c = new Cable(
				getCableEndpointByUuid(cableData.fromNodeUuid, cableData.fromEndpointUuid)!,
				getCableEndpointByUuid(cableData.toNodeUuid, cableData.toEndpointUuid)!
			);
			c.uuid = cableData.cableuuid; // Setze die UUID auf den gespeicherten Wert
			cables.push({
				cableuuid: c.uuid,
				from: cableData.fromNodeUuid,
				to: cableData.toNodeUuid,
				cable: c
			});
		}
	} catch (error) {
		// TODO Fehlermeldung anzeigen
		console.error('Error parsing JSON:', error);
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
	loadState(saveState(), true);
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
	loadState(state);
	lastAutosave = state;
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
