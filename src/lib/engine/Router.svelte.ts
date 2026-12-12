import type { ARPPacket, ICMPPacket, IPPacket, TCPSegment, UDPDatagram } from './types';
import type { NetworkNode } from './types';
import { getPacketTrackingId, ipToInt, isTracerouteProbe } from './helpers';
import { RouterInterface } from './RouterInterface.svelte';
import { SimulationEventBus } from './SimulationEventBus';
import { spawnPosition } from '$lib/states/nodes.svelte';
import { removeCable } from '$lib/states/cables.svelte';
import { SvelteMap } from 'svelte/reactivity';

export interface RouteEntry {
	subnet: string;
	netmask: string;
	nextHop: string | null;
	iface: RouterInterface;
}

/** Gespeicherte Form einer Route: das Interface nur als UUID */
export interface SavedRoute {
	subnet: string;
	netmask: string;
	nextHop: string | null;
	iface: string;
}

type NetworkReceiveHandler = (packet: IPPacket | ARPPacket, type: 'IP' | 'ARP') => void;

export class Router implements NetworkNode {
	public uuid: string;
	public name = $state<string>('');
	public x = $state<number>(0);
	public y = $state<number>(0);
	public type: 'router';

	public interfaces = $state<RouterInterface[]>([]);
	public routingTable = $state<RouteEntry[]>([]);
	// true, sobald die Routing-Tabelle händisch bearbeitet wurde (wird dann mitgespeichert)
	public routingTableCustomized = $state(false);
	private readonly originalReceivers = new SvelteMap<RouterInterface, NetworkReceiveHandler>();

	/**
	 * Erzeugt einen neuen Router mit dem angegebenen Namen. Optionaler Parameter gibt an, wie viele Interfaces aus Datei geladen werden (sofern vorhanden).
	 * @param name
	 * @param loadInterfaces Gibt an, wie viele Interfaces aus der Datei geladen werden (falls es eine gibt). Entsprechend weniger Interfaces vom Default 2 werden erzeugt.
	 */
	constructor(name: string, loadInterfaces: number = 0) {
		this.uuid = crypto.randomUUID();
		this.name = name;
		this.type = 'router';
		const spawn = spawnPosition();
		this.x = spawn.x;
		this.y = spawn.y;

		// Der Parameter loadInterfaces gibt an, wie viele Interfaces aus der Datei geladen werden sollen.
		// Wenn er 0 ist, werden 2 leere Default-Interfaces erzeugt (Standard).
		// Wenn er 1 ist, wird 1 Default-Interface erzeugt (das andere wird aus der Datei direkt mit Werten bestückt).
		// Wenn er größer als 1 ist, werden keine Interfaces erzeugt (da sie aus der Datei geladen werden und direkt mit Werten bestückt werden).
		if (loadInterfaces == 1) {
			this.addInterface();
		} else if (loadInterfaces == 0) {
			this.addInterface();
			this.addInterface();
		}
	}

	public addInterfaceFromFile(
		uuid: string,
		dataLinkLayerUuid: string,
		ipAddress: string,
		netmask: string,
		macAddress: string,
		gateway: string
	): RouterInterface {
		const iface = new RouterInterface(
			uuid,
			dataLinkLayerUuid,
			macAddress,
			ipAddress,
			netmask,
			gateway
		);

		this.interfaces.push(iface);

		// Automatische Subnetz-Route eintragen
		this.updateConnectedRoute(iface);

		// Paket-Empfang an dieses Interface koppeln
		this.attachPacketListener(iface);

		return iface;
	}

	/**
	 * Fügt ein Interface zur Liste hinzu
	 */
	public addInterface(): RouterInterface {
		const iface = new RouterInterface();

		this.interfaces.push(iface);

		// Automatische Subnetz-Route eintragen
		this.updateConnectedRoute(iface);

		// Paket-Empfang an dieses Interface koppeln
		this.attachPacketListener(iface);

		return iface;
	}

	public removeInterface(iface: RouterInterface): void {
		// Interface aus der Liste entfernen
		this.interfaces = this.interfaces.filter((i) => i !== iface);

		// Alle Routen, die über dieses Interface laufen, entfernen
		this.routingTable = this.routingTable.filter((r) => r.iface !== iface);

		// Paket-Empfang wiederherstellen (falls das Interface noch existiert)
		const originalReceive = this.originalReceivers.get(iface);
		if (originalReceive) {
			iface.networkLayer.receive = originalReceive;
			this.originalReceivers.delete(iface);
		}
		iface.networkLayer.routeOutgoing = undefined;

		const cableUuid = iface.dataLinkLayer.cable?.uuid;
		if (cableUuid) {
			removeCable(cableUuid);
		}
		iface.dataLinkLayer.cable?.remove();
	}

	/**
	 * Trägt die direkt verbundene Route für ein Interface ein
	 * (kann auch aufgerufen werden, wenn sich die IP des Interfaces ändert!)
	 */
	public updateConnectedRoute(iface: RouterInterface): void {
		// Alte direkt verbundene Route für dieses Interface entfernen (falls IP geändert wurde)
		this.routingTable = this.routingTable.filter((r) => !(r.iface === iface && r.nextHop === null));

		const subnet = this.getSubnetAddress(
			iface.networkLayer.config.ipAddress,
			iface.networkLayer.config.netmask
		);

		this.addRoute({
			subnet,
			netmask: iface.networkLayer.config.netmask,
			nextHop: null,
			iface // Direkt das Interface-Objekt übergeben
		});
	}

	public addRoute(route: RouteEntry): void {
		this.routingTable.push(route);
		this.sortRoutingTable();
	}

	/** Sortierung nach Präfixlänge (Longest Prefix Match); stabil -> gleich lange bleiben in Reihenfolge */
	public sortRoutingTable(): void {
		this.routingTable.sort((a, b) => ipToInt(b.netmask) - ipToInt(a.netmask));
	}

	// --- Händische Bearbeitung der Routing-Tabelle ---

	/** Fügt eine neue (Default-)Route hinzu, die anschließend bearbeitet werden kann. */
	public addManualRoute(): void {
		const iface = this.interfaces[0];
		if (!iface) return;
		this.addRoute({ subnet: '0.0.0.0', netmask: '0.0.0.0', nextHop: null, iface });
		this.routingTableCustomized = true;
	}

	public removeRoute(route: RouteEntry): void {
		this.routingTable = this.routingTable.filter((r) => r !== route);
		this.routingTableCustomized = true;
	}

	/** Nach einer Änderung an einer Zeile: neu sortieren und als bearbeitet markieren. */
	public routeChanged(): void {
		this.sortRoutingTable();
		this.routingTableCustomized = true;
	}

	/** Setzt die Routing-Tabelle auf die direkt verbundenen Netze der Interfaces zurück. */
	public resetRoutingTable(): void {
		this.routingTable = [];
		for (const iface of this.interfaces) this.updateConnectedRoute(iface);
		this.routingTableCustomized = false;
	}

	public routingTableToJSON(): SavedRoute[] {
		return this.routingTable.map((r) => ({
			subnet: r.subnet,
			netmask: r.netmask,
			nextHop: r.nextHop,
			iface: r.iface.uuid
		}));
	}

	/** Lädt eine gespeicherte (bearbeitete) Routing-Tabelle; die Interfaces müssen bereits existieren. */
	public loadRoutingTable(routes: SavedRoute[]): void {
		const table: RouteEntry[] = [];
		for (const r of routes) {
			const iface = this.interfaces.find((i) => i.uuid === r.iface);
			if (iface) table.push({ subnet: r.subnet, netmask: r.netmask, nextHop: r.nextHop, iface });
		}
		this.routingTable = table;
		this.sortRoutingTable();
		this.routingTableCustomized = true;
	}

	private attachPacketListener(iface: RouterInterface): void {
		const originalReceive = iface.networkLayer.receive.bind(iface.networkLayer);
		this.originalReceivers.set(iface, originalReceive);
		// Selbst erzeugte Pakete (ICMP-Fehler, Ping-Antworten) über die Routingtabelle verschicken
		iface.networkLayer.routeOutgoing = (ipPacket) => this.sendOwnPacket(ipPacket, iface);

		iface.networkLayer.receive = (packet, type) => {
			if (type === 'ARP') {
				originalReceive(packet, type);
				return;
			}

			const ipPacket = packet as IPPacket;

			const destinationInterface = this.interfaces.find(
				(i) => i.networkLayer.config.ipAddress === ipPacket.header.dstIp
			);

			if (destinationInterface) {
				this.originalReceivers.get(destinationInterface)?.(packet, type);
				return;
			}

			if (ipPacket.header.dstIp === '255.255.255.255') {
				originalReceive(packet, type);
				return;
			}

			this.routePacket(ipPacket, iface);
		};
	}

	public routePacket(receivedPacket: IPPacket, ingressIface: RouterInterface): void {
		// 1. TTL um 1 verringern; erreicht sie 0, wird das Paket verworfen -> ICMP Time Exceeded.
		// Weitergeleitet wird eine Kopie: Das empfangene Objekt gehört auch zu den bereits
		// aufgezeichneten Frames (Sniffer des Senders), deren TTL sich sonst nachträglich ändern würde.
		const ttl = receivedPacket.header.ttl - 1;
		const ipPacket: IPPacket = { ...receivedPacket, header: { ...receivedPacket.header, ttl } };
		if (ttl <= 0) {
			const trackingId = getPacketTrackingId(ipPacket);
			// Bei traceroute ist der TTL-Ablauf gewollt -> keine Meldung
			if (trackingId && !isTracerouteProbe(ipPacket))
				SimulationEventBus.getInstance().reportDiagnostic(
					trackingId,
					ingressIface.config,
					`Paket an ${ipPacket.header.dstIp}: TTL auf Router "${this.name}" abgelaufen.`
				);
			this.sendIcmpError(ipPacket, ingressIface, 'time-exceeded');
			return;
		}

		// 2. Ziel-Route suchen
		const route = this.findBestRoute(ipPacket.header.dstIp);
		if (!route) {
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId)
				SimulationEventBus.getInstance().reportDiagnostic(
					trackingId,
					ingressIface.config,
					`Router "${this.name}" hat keine Route zu ${ipPacket.header.dstIp}.`
				);
			this.sendIcmpError(ipPacket, ingressIface, 'destination-unreachable');
			return;
		}

		this.forwardViaRoute(ipPacket, route);
	}

	/**
	 * Verschickt ein vom Router selbst erzeugtes Paket (z. B. ICMP Time Exceeded an den Absender
	 * eines traceroute) über die passende Route – wie ein weitergeleitetes Paket, nur ohne TTL-Abzug.
	 */
	private sendOwnPacket(ipPacket: IPPacket, sourceIface: RouterInterface): void {
		const route = this.findBestRoute(ipPacket.header.dstIp);
		if (!route) {
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId)
				SimulationEventBus.getInstance().reportFailure(
					trackingId,
					sourceIface.config,
					`Router "${this.name}" hat keine Route zu ${ipPacket.header.dstIp}.`
				);
			return;
		}
		this.forwardViaRoute(ipPacket, route);
	}

	/** Schickt ein Paket über das Interface der Route an den nächsten Hop (bzw. direkt ans Ziel). */
	private forwardViaRoute(ipPacket: IPPacket, route: RouteEntry): void {
		const egressIface = route.iface;

		// 3. Next-Hop ermitteln
		const nextHopIp = route.nextHop ?? ipPacket.header.dstIp;

		// 4. Über das gefundene Ausgangs-Interface auflösen & senden
		egressIface.arpService.resolve(
			nextHopIp,
			ipPacket,
			(macAddress) => {
				egressIface.dataLinkLayer.send(ipPacket, macAddress, 'IP');
			},
			(failedPacket) => {
				// ARP-Auflösung lief ins Leere -> Pseudo-Timeout direkt melden (kein echtes Paket zurückschicken)
				const timeoutUuid = getPacketTrackingId(failedPacket);
				if (timeoutUuid) {
					SimulationEventBus.getInstance().reportDiagnostic(
						timeoutUuid,
						egressIface.config,
						`Router "${this.name}": ARP-Auflösung für ${nextHopIp} fehlgeschlagen.`
					);
					SimulationEventBus.getInstance().emitExtinct(timeoutUuid);
				}
			}
		);
	}

	private sendIcmpError(
		failedPacket: IPPacket,
		ingressIface: RouterInterface,
		type: 'time-exceeded' | 'destination-unreachable'
	): void {
		if (failedPacket.header.protocol === 'ICMP') {
			const icmp = failedPacket.payload as ICMPPacket;
			if (icmp.type === 'time-exceeded' || icmp.type === 'destination-unreachable') {
				SimulationEventBus.getInstance().emitExtinct(icmp.timeoutUuid);
				return;
			}
		}

		const protocol = failedPacket.header.protocol;
		let original: ICMPPacket['original'];
		if (protocol === 'ICMP') {
			original = { protocol, seq: (failedPacket.payload as ICMPPacket).seq };
		} else if (protocol === 'TCP') {
			const { srcPort, dstPort } = (failedPacket.payload as TCPSegment).header;
			original = { protocol, srcPort, dstPort };
		} else {
			const { srcPort, dstPort } = (failedPacket.payload as UDPDatagram).header;
			original = { protocol, srcPort, dstPort };
		}

		const errorIcmpPacket: ICMPPacket = {
			type,
			timeoutUuid: getPacketTrackingId(failedPacket) ?? '',
			original
		};

		// Über das Eingangs-Interface direkt an Quell-IP zurücksenden
		ingressIface.networkLayer.send(errorIcmpPacket, failedPacket.header.srcIp, 'ICMP');
	}

	private findBestRoute(dstIp: string): RouteEntry | null {
		const dstInt = ipToInt(dstIp);

		for (const route of this.routingTable) {
			const maskInt = ipToInt(route.netmask);
			// Auch das Ziel maskieren: händisch eingetragene Ziele müssen keine Netzadresse sein
			const subnetInt = (ipToInt(route.subnet) & maskInt) >>> 0;

			if ((dstInt & maskInt) >>> 0 === subnetInt) {
				return route;
			}
		}
		return null;
	}

	private getSubnetAddress(ip: string, mask: string): string {
		const netInt = (ipToInt(ip) & ipToInt(mask)) >>> 0;
		return [(netInt >>> 24) & 255, (netInt >>> 16) & 255, (netInt >>> 8) & 255, netInt & 255].join(
			'.'
		);
	}
}
