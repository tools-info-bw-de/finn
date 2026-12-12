import type {
	LayerInterface,
	IPPacket,
	ARPPacket,
	ICMPPacket,
	UDPDatagram,
	TCPSegment,
	ProtocolHandler
} from './types';
import type { ArpService } from './services/ArpService.svelte';
import { NetworkConfig } from './NetworkConfig.svelte';
import { getPacketTrackingId, isTracerouteProbe, isValidIPv4, isSameSubnet } from './helpers';
import { SimulationEventBus } from './SimulationEventBus';
import { simTimeout } from './simulationTimers';

export class NetworkLayer implements LayerInterface {
	public config: NetworkConfig;
	public arpService: ArpService;
	public upperLayer?: LayerInterface;
	public lowerLayer?: LayerInterface;

	// Standardmäßig false (Host). Auf true setzen für Router/Interfaces mit Forwarding.
	public isForwardingEnabled: boolean = false;

	/**
	 * Nur bei Router-Schnittstellen: Selbst erzeugte Pakete (z. B. ICMP-Fehler, Ping-Antworten)
	 * werden über die Routingtabelle des Routers verschickt statt nur über eigenes Netz und Gateway
	 * der Schnittstelle.
	 */
	public routeOutgoing?: (ipPacket: IPPacket) => void;

	// Register protocol handlers for ICMP, UDP, and TCP
	private protocolHandlers = new Map<string, ProtocolHandler>();

	public registerProtocolHandler(protocol: 'ICMP' | 'UDP' | 'TCP', handler: ProtocolHandler): void {
		this.protocolHandlers.set(protocol, handler);
	}

	constructor(config: NetworkConfig, arpService: ArpService, isForwardingEnabled = false) {
		this.config = config;
		this.arpService = arpService;
		this.isForwardingEnabled = isForwardingEnabled;
	}

	public send(
		payload: ICMPPacket | UDPDatagram | TCPSegment,
		destinationIp: string,
		protocol: 'ICMP' | 'UDP' | 'TCP',
		ttl = 64
	): void {
		const ipPacket: IPPacket = {
			header: {
				srcIp: this.config.ipAddress,
				dstIp: destinationIp,
				protocol,
				ttl
			},
			payload
		};

		// Broadcast im eigenen Netz (z. B. DHCP): ohne ARP direkt an alle (FF:FF:FF:FF:FF:FF).
		// Ohne eigene Adresse (DHCP-Client vor der Zuweisung) ist der Absender 0.0.0.0.
		if (destinationIp === '255.255.255.255') {
			if (!isValidIPv4(this.config.ipAddress)) ipPacket.header.srcIp = '0.0.0.0';
			this.lowerLayer?.send(ipPacket, 'FF:FF:FF:FF:FF:FF', 'IP');
			return;
		}

		if (destinationIp === '127.0.0.1' || destinationIp === this.config.ipAddress) {
			ipPacket.header.srcIp = ipPacket.header.dstIp;
			// Loopback asynchron zustellen (wie über eine Warteschlange im echten Netzwerk-Stack).
			// Synchron würde z. B. die TCP-Antwort noch innerhalb des eigenen send() verarbeitet.
			simTimeout(() => this.receive(ipPacket, 'IP'));
			return;
		}

		if (!this.lowerLayer || !isValidIPv4(destinationIp)) {
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId)
				SimulationEventBus.getInstance().reportFailure(
					trackingId,
					this.config,
					!this.lowerLayer
						? `Netzwerkschnittstelle von ${this.config.ipAddress} ist nicht verfügbar.`
						: `Zieladresse ${destinationIp} ist keine gültige IPv4-Adresse.`
				);
			return;
		}

		if (this.routeOutgoing) {
			this.routeOutgoing(ipPacket);
			return;
		}

		const isLocal = isSameSubnet(this.config.ipAddress, destinationIp, this.config.netmask);

		// Next-Hop bestimmen (Lokal -> Ziel-IP, Extern -> Gateway-IP)
		const nextHopIp = isLocal ? destinationIp : this.config.gateway;

		if (!nextHopIp) {
			console.warn(
				`[NetworkLayer] Kein Weg zu ${destinationIp} von ${this.config.ipAddress} (Nicht lokal und kein Gateway gesetzt).`
			);

			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId)
				SimulationEventBus.getInstance().reportFailure(
					trackingId,
					this.config,
					`Kein Weg von ${this.config.ipAddress} zu ${destinationIp} (Nicht lokal und kein Gateway gesetzt).`
				);

			return;
		}

		if (!isLocal && !isValidIPv4(nextHopIp)) {
			const message = `Gateway ${nextHopIp} auf ${this.config.ipAddress} ist keine gültige IPv4-Adresse.`;
			console.warn(`[NetworkLayer] ${message}`);
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId)
				SimulationEventBus.getInstance().reportFailure(trackingId, this.config, message);
			return;
		}

		if (!isLocal && !isSameSubnet(this.config.ipAddress, nextHopIp, this.config.netmask)) {
			const message = `Gateway ${nextHopIp} liegt nicht im lokalen Subnetz von ${this.config.ipAddress} und ist daher nicht erreichbar.`;
			console.warn(`[NetworkLayer] ${message}`);
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId)
				SimulationEventBus.getInstance().reportFailure(trackingId, this.config, message);
			return;
		}

		// ARP löst den Next-Hop (Gateway) auf
		this.arpService.resolve(
			nextHopIp,
			ipPacket,
			(macAddress) => {
				this.lowerLayer?.send(ipPacket, macAddress, 'IP');
			},
			(failedPacket) => {
				// ARP-Anfrage lief ins Leere -> Pseudo-Timeout direkt an den ursprünglichen Absender melden
				const timeoutUuid = getPacketTrackingId(failedPacket);
				if (timeoutUuid) {
					SimulationEventBus.getInstance().reportDiagnostic(
						timeoutUuid,
						this.config,
						`Gerät ${this.config.ipAddress} findet nirgends die IP ${nextHopIp} (ARP-Auflösung gescheitert).`,
						failedPacket.header.protocol === 'TCP' &&
							(failedPacket.payload as TCPSegment).header.flags.SYN
					);
					SimulationEventBus.getInstance().emitExtinct(timeoutUuid);
				}
			}
		);
	}

	/**
	 * Sendet direkt an eine bekannte MAC-Adresse im eigenen Netz, ohne ARP.
	 * Nötig für DHCP-Antworten an einen Client, der noch keine Adresse hat und daher
	 * nicht auf ARP antworten kann (RFC 2131, Abschnitt 4.1).
	 */
	public sendToMac(
		payload: ICMPPacket | UDPDatagram | TCPSegment,
		destinationIp: string,
		destinationMac: string,
		protocol: 'ICMP' | 'UDP' | 'TCP'
	): void {
		const ipPacket: IPPacket = {
			header: { srcIp: this.config.ipAddress, dstIp: destinationIp, protocol, ttl: 64 },
			payload
		};
		this.lowerLayer?.send(ipPacket, destinationMac, 'IP');
	}

	private describeOriginal(packet: IPPacket): ICMPPacket['original'] {
		const protocol = packet.header.protocol;
		if (protocol === 'ICMP') {
			return { protocol, seq: (packet.payload as ICMPPacket).seq };
		}
		if (protocol === 'TCP') {
			const { srcPort, dstPort } = (packet.payload as TCPSegment).header;
			return { protocol, srcPort, dstPort };
		}
		const { srcPort, dstPort } = (packet.payload as UDPDatagram).header;
		return { protocol, srcPort, dstPort };
	}

	public receive(packet: IPPacket | ARPPacket, type: 'IP' | 'ARP'): void {
		if (type === 'ARP') {
			this.arpService.handlePacket(packet as ARPPacket, (pendingPacket, mac) => {
				this.lowerLayer?.send(pendingPacket, mac, 'IP');
			});
			return;
		}

		// otherwise it's an IP packet
		const ipPacket = packet as IPPacket;

		// Ohne eigene Adresse (DHCP-Client während der Vergabe) werden UDP-Pakete angenommen, die
		// direkt an die eigene MAC gingen: z. B. DHCP-Offer/-Ack an die angebotene IP.
		const isUnconfiguredUdp =
			!isValidIPv4(this.config.ipAddress) && ipPacket.header.protocol === 'UDP';

		const isForMe =
			ipPacket.header.dstIp === this.config.ipAddress ||
			ipPacket.header.dstIp === '127.0.0.1' ||
			ipPacket.header.dstIp === '255.255.255.255' ||
			isUnconfiguredUdp;

		if (isForMe) {
			const handler = this.protocolHandlers.get(ipPacket.header.protocol);
			if (handler) {
				handler.receive(ipPacket, ipPacket.header.srcIp);
			} else {
				const trackingId = getPacketTrackingId(ipPacket);
				if (trackingId) SimulationEventBus.getInstance().emitExtinct(trackingId);
			}
		} else if (!this.isForwardingEnabled) {
			console.warn(
				`IP packet not for this device. Expected ${this.config.ipAddress}, got ${ipPacket.header.dstIp}`
			);
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId) SimulationEventBus.getInstance().emitExtinct(trackingId);
		} else if (ipPacket.header.ttl - 1 <= 0) {
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId && !isTracerouteProbe(ipPacket))
				SimulationEventBus.getInstance().reportDiagnostic(
					trackingId,
					this.config,
					`Paket an ${ipPacket.header.dstIp}: TTL bei ${this.config.ipAddress} abgelaufen.`
				);
			// TTL abgelaufen -> ICMP Time-Exceeded senden
			this.sendIcmpError(ipPacket, 'time-exceeded');
			console.warn(
				`IP packet dropped due to TTL=0. Packet from ${ipPacket.header.srcIp} to ${ipPacket.header.dstIp}`
			);
		} else {
			// ROUTER-MODUS: Kopie mit verringerter TTL weiterleiten (aufgezeichnete Frames bleiben unverändert)
			this.forward({
				...ipPacket,
				header: { ...ipPacket.header, ttl: ipPacket.header.ttl - 1 }
			});
		}
	}

	/**
	 * Weiterleitungslogik für Router
	 */
	private forward(ipPacket: IPPacket): void {
		if (!this.lowerLayer) {
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId) SimulationEventBus.getInstance().emitExtinct(trackingId);
			return;
		}

		const destinationIp = ipPacket.header.dstIp;
		const isLocal = isSameSubnet(this.config.ipAddress, destinationIp, this.config.netmask);
		const nextHopIp = isLocal ? destinationIp : this.config.gateway;

		if (!nextHopIp) {
			const trackingId = getPacketTrackingId(ipPacket);
			if (trackingId)
				SimulationEventBus.getInstance().reportDiagnostic(
					trackingId,
					this.config,
					`Keine Route zu ${destinationIp} auf ${this.config.ipAddress}.`
				);
			// Kein Weg zum Ziel -> ICMP destination-unreachable zurück an Absender
			console.warn(`[NetworkLayer] Forwarding fehlgeschlagen: Kein Next-Hop für ${destinationIp}`);
			this.sendIcmpError(ipPacket, 'destination-unreachable');
			return;
		}

		console.log(`[NetworkLayer] Leite Paket für ${destinationIp} weiter an Next-Hop ${nextHopIp}`);

		// ARP-Auflösung für den Next-Hop durchführen und über Layer 2 aussenden
		this.arpService.resolve(
			nextHopIp,
			ipPacket,
			(macAddress) => {
				this.lowerLayer?.send(ipPacket, macAddress, 'IP');
			},
			(failedPacket) => {
				// ARP-Auflösung lief ins Leere -> Pseudo-Timeout direkt melden (kein echtes Paket zurückschicken)
				const timeoutUuid = getPacketTrackingId(failedPacket);
				if (timeoutUuid) {
					SimulationEventBus.getInstance().reportDiagnostic(
						timeoutUuid,
						this.config,
						`ARP-Auflösung für ${nextHopIp} auf ${this.config.ipAddress} fehlgeschlagen.`,
						failedPacket.header.protocol === 'TCP' &&
							(failedPacket.payload as TCPSegment).header.flags.SYN
					);
					SimulationEventBus.getInstance().emitExtinct(timeoutUuid);
				}
			}
		);
	}

	/**
	 * Hilfsmethode für das Senden von ICMP-Fehlermeldungen an den Absender
	 */
	private sendIcmpError(
		failedPacket: IPPacket,
		type: 'time-exceeded' | 'destination-unreachable'
	): void {
		// Schutz vor Endlosschleifen: Niemals ICMP-Fehler auf ICMP-Fehler senden!
		if (failedPacket.header.protocol === 'ICMP') {
			const failedPayload = failedPacket.payload as ICMPPacket;
			if (
				failedPayload.type === 'time-exceeded' ||
				failedPayload.type === 'destination-unreachable'
			) {
				// Triggere direkt den Timout beim ursprünglichen Sender
				SimulationEventBus.getInstance().emitExtinct(failedPayload.timeoutUuid);
				return;
			}
		}

		const icmpPacket: ICMPPacket = {
			type,
			timeoutUuid: getPacketTrackingId(failedPacket) ?? '',
			original: this.describeOriginal(failedPacket)
		};

		// Sendet die Fehlermeldung direkt zurück an die Quell-IP des gescheiterten Pakets
		this.send(icmpPacket, failedPacket.header.srcIp, 'ICMP');
	}
}
