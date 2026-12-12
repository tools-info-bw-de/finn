import { DataLinkLayer } from './DataLinkLayer.svelte.ts';
import type {
	ARPPacket,
	CableEndpoint,
	EthernetFrame,
	ICMPPacket,
	IPPacket,
	TCPSegment,
	UDPDatagram
} from './types';
import { SwitchPort } from './SwitchPort.ts';
import { settings } from '../states/settings.svelte';
import { getColorForProtocol, getPacketTrackingId } from './helpers.ts';
import { SimulationEventBus } from './SimulationEventBus';
import { simTimeout } from './simulationTimers';

/**
 * Farbkategorien der Pakete, aufsteigend nach Priorität: Laufen mehrere Pakete gleichzeitig über
 * ein Kabel, nimmt das Kabel die Farbe des Pakets mit der höchsten Priorität an.
 */
const COLOR_PRIORITY = [
	'Ethernet',
	'ARP',
	'DHCP',
	'IP',
	'ICMP',
	'UDP',
	'TCP',
	'Anwendung',
	'DNS',
	'TLS',
	'ERROR'
] as const;
type ColorCategory = (typeof COLOR_PRIORITY)[number];

/** Ein Paket, das gerade über das Kabel läuft (je Paket ein eigener Kreis in der Darstellung). */
export type CableTransmission = {
	id: number;
	fromA: boolean;
	color: string;
	priority: number;
	duration: number; // Laufzeit in ms (Dauer der Animation)
};

let nextTransmissionId = 1;

/** Farbkategorie eines Ethernet-Rahmens (wie im Sniffer). */
function colorCategory(frame: EthernetFrame): ColorCategory {
	if (frame.header.type === 'ARP') return 'ARP';
	if (frame.header.type !== 'IP') return 'Ethernet';
	const ipPacket = frame.payload as IPPacket;
	switch (ipPacket.header.protocol) {
		case 'ICMP': {
			const type = (ipPacket.payload as ICMPPacket).type;
			return type === 'time-exceeded' || type === 'destination-unreachable' ? 'ERROR' : 'ICMP';
		}
		case 'UDP': {
			const protocol = (ipPacket.payload as UDPDatagram).header.protocol;
			return protocol === 'DHCP' || protocol === 'DNS' ? protocol : 'UDP';
		}
		case 'TCP': {
			// Segmente mit Anwendungsdaten (HTTP, SMTP, IMAP, TLS) sind als solche gekennzeichnet
			const protocol = (ipPacket.payload as TCPSegment).header.protocol;
			if (!protocol) return 'TCP';
			return protocol === 'TLS' ? 'TLS' : 'Anwendung';
		}
		default:
			return 'IP';
	}
}

export class Cable {
	public uuid: string;
	public endA?: CableEndpoint;
	public endB?: CableEndpoint;

	public highlighted = $state<boolean>(false);
	private transmissions = $state<CableTransmission[]>([]);

	constructor(a: CableEndpoint, b: CableEndpoint) {
		this.uuid = crypto.randomUUID();
		this.endA = a;
		this.endB = b;
		a.cable = this;
		b.cable = this;
	}

	public getOtherEndpoint(endpoint: CableEndpoint): DataLinkLayer | SwitchPort | undefined {
		let ce;
		if (endpoint === this.endA) {
			ce = this.endB;
		} else if (endpoint === this.endB) {
			ce = this.endA;
		}

		if (!ce) {
			console.warn('Cable.getOtherEndpoint: Endpoint not found on this cable.', endpoint, this);
		}

		if (ce instanceof DataLinkLayer) {
			return ce.upperLayer as DataLinkLayer;
		} else if (ce instanceof SwitchPort) {
			return ce as SwitchPort;
		}
		return undefined;
	}

	public remove(): void {
		if (this.endA && this.endA instanceof DataLinkLayer) {
			this.endA.cable = undefined;
		} else if (this.endA && this.endA instanceof SwitchPort) {
			this.endA.switch.removeCable(this);
		}

		if (this.endB && this.endB instanceof DataLinkLayer) {
			this.endB.cable = undefined;
		} else if (this.endB && this.endB instanceof SwitchPort) {
			this.endB.switch.removeCable(this);
		}

		this.endA = undefined;
		this.endB = undefined;
	}

	public get isTransmitting(): boolean {
		return this.transmissions.length > 0;
	}

	/** Alle Pakete, die gerade über das Kabel laufen (in beide Richtungen). */
	public get activeTransmissions(): CableTransmission[] {
		return this.transmissions;
	}

	/** Farbe des Kabels: die des laufenden Pakets mit der höchsten Priorität. */
	public get transmissionColor(): string {
		if (this.transmissions.length === 0) {
			return '#89b4fa'; // Blue when not transmitting
		}
		let top = this.transmissions[0];
		for (const transmission of this.transmissions) {
			if (transmission.priority > top.priority) top = transmission;
		}
		return top.color;
	}

	public getTransmissionDelay(): number {
		const baseDelay = 600; // Base delay in milliseconds
		const minDelay = 25; // Minimum delay in milliseconds
		const speedFactor = settings.speed / 100.0; // Convert speed percentage to a factor (0.0 to 1.0)
		return Math.max(baseDelay * (1 - speedFactor), minDelay); // Adjust delay based on speed setting
	}

	public transmit(sender: CableEndpoint, frame: EthernetFrame): void {
		const receiver = sender === this.endA ? this.endB : this.endA;
		if (!receiver) {
			this.reportDroppedFrame(frame);
			console.warn('No receiver connected to the cable.', this.uuid, this.endA, this.endB);
			return;
		}

		const category = colorCategory(frame);
		const id = nextTransmissionId++;
		const duration = this.getTransmissionDelay();
		this.transmissions.push({
			id,
			fromA: sender === this.endA,
			color: getColorForProtocol(category),
			priority: COLOR_PRIORITY.indexOf(category),
			duration
		});

		simTimeout(() => {
			this.transmissions = this.transmissions.filter((t) => t.id !== id);
			receiver.receive(frame);
		}, duration); // Simulate transmission delay
	}

	private reportDroppedFrame(frame: EthernetFrame): void {
		if (frame.header.type === 'ARP') {
			const uuid = (frame.payload as ARPPacket).uuid;
			if (uuid) SimulationEventBus.getInstance().resolveBranch(uuid);
			return;
		}

		const trackingId = getPacketTrackingId(frame.payload as IPPacket);
		if (trackingId) SimulationEventBus.getInstance().emitExtinct(trackingId);
	}
}
