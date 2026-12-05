import { SvelteMap } from 'svelte/reactivity';
import type { NetworkConfig } from '../NetworkConfig.svelte';
import type { DHCPServerConfig, UDPDatagram } from '../types';
import type { UDPPortHandler, UDPService } from './UDPService';
import type { ArpService } from './ArpService.svelte';
import {
	intToIp,
	ipToInt,
	isSameSubnet,
	isValidIPv4,
	isValidNetmask,
	getSubnetAddress
} from '../helpers';
import { settings } from '$lib/states/settings.svelte';
import { showNotice } from '../SimulationEventBus';

export const DHCP_SERVER_PORT = 67;
export const DHCP_CLIENT_PORT = 68;
export const BROADCAST_IP = '255.255.255.255';

const MAX_DECLINES = 5;

/**
 * Vereinfachte DHCP-Nachricht (als JSON im UDP-Payload, wie bei DNS).
 * Ablauf (DORA): DISCOVER -> OFFER -> REQUEST -> ACK (bzw. NAK).
 * Ist die zugewiesene Adresse schon belegt (ARP-Probe), meldet der Client DECLINE und beginnt neu.
 * Es gibt keine Lease-Dauer: Eine Vergabe gilt bis zum nächsten Start der Simulation.
 */
export type DHCPMessage = {
	op: 'DISCOVER' | 'OFFER' | 'REQUEST' | 'ACK' | 'NAK' | 'DECLINE';
	xid: string; // Transaktions-ID: ordnet Antworten der Anfrage des Clients zu
	clientMac: string;
	yourIp?: string; // OFFER/ACK: angebotene bzw. bestätigte Adresse
	serverIp?: string; // OFFER/ACK/NAK: Absender; REQUEST: gewählter Server
	requestedIp?: string; // REQUEST: angefragte Adresse; DECLINE: abgelehnte (belegte) Adresse
	netmask?: string;
	gateway?: string;
	dns?: string;
};

export type DHCPLease = {
	ip: string;
	state: 'offered' | 'bound';
};

export function decodeDHCPMessage(payload: Uint8Array): DHCPMessage | undefined {
	try {
		const value: unknown = JSON.parse(new TextDecoder().decode(payload));
		if (typeof value !== 'object' || value === null) return;
		const m = value as Record<string, unknown>;
		if (
			typeof m.xid !== 'string' ||
			typeof m.clientMac !== 'string' ||
			!['DISCOVER', 'OFFER', 'REQUEST', 'ACK', 'NAK', 'DECLINE'].includes(m.op as string)
		) {
			return;
		}
		return value as DHCPMessage;
	} catch {
		return;
	}
}

function encode(message: DHCPMessage): Uint8Array {
	return new TextEncoder().encode(JSON.stringify(message));
}

/** Leere Server-Konfiguration (Server aus). */
export function emptyDHCPServerConfig(): DHCPServerConfig {
	return { enabled: false, rangeStart: '', rangeEnd: '', gateway: '', dns: '', staticLeases: [] };
}

/**
 * DHCP auf einem Host: Client (holt sich IP, Netzmaske, Gateway und DNS) und
 * Server (vergibt Adressen aus einem Bereich bzw. feste Zuweisungen nach MAC).
 * Beide Rollen nutzen UDP-Broadcasts, da der Client anfangs noch keine Adresse hat.
 */
export class DHCPService {
	// --- Server ---
	public server = $state<DHCPServerConfig>(emptyDHCPServerConfig());
	// Vergebene Adressen (MAC -> Lease); nur während der Simulation
	public leases = new SvelteMap<string, DHCPLease>();
	// Von Clients abgelehnte Adressen (bereits im Netz vergeben) -> werden nicht mehr angeboten
	private declinedIps: string[] = [];

	// --- Client ---
	public clientState = $state<
		'idle' | 'selecting' | 'requesting' | 'checking' | 'bound' | 'failed'
	>('idle');
	private xid: string | null = null;
	private declines = 0; // Schutz vor Endlosschleife, falls nur belegte Adressen angeboten werden
	private timer?: ReturnType<typeof setTimeout>;

	private releasePorts: (() => void)[] = [];

	constructor(
		private readonly udp: UDPService,
		private readonly config: NetworkConfig,
		private readonly hostName: () => string,
		private readonly arp: ArpService
	) {
		const serverHandler: UDPPortHandler = { receive: (d) => this.receiveAsServer(d) };
		const clientHandler: UDPPortHandler = { receive: (d) => this.receiveAsClient(d) };
		this.releasePorts.push(this.udp.bindPort(DHCP_SERVER_PORT, serverHandler));
		this.releasePorts.push(this.udp.bindPort(DHCP_CLIENT_PORT, clientHandler));
	}

	public dispose(): void {
		this.stopClient();
		this.releasePorts.forEach((release) => release());
		this.releasePorts = [];
	}

	// ------------------------------------------------------------------ Client

	/** Startet die Adressvergabe (DORA). Die bisherige Konfiguration wird verworfen. */
	public startClient(): void {
		this.stopClient();
		this.config.ipAddress = '';
		this.config.netmask = '';
		this.config.gateway = '';
		this.config.dns = '';
		this.declines = 0;
		this.sendDiscover();
	}

	public stopClient(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		this.xid = null;
		this.clientState = 'idle';
	}

	private sendDiscover(): void {
		this.xid = crypto.randomUUID();
		this.clientState = 'selecting';
		this.sendToServers({ op: 'DISCOVER', xid: this.xid, clientMac: this.config.macAddress });
		this.armTimeout();
	}

	/** Wartet auf eine Antwort; bleibt sie aus, wird mit Hinweis abgebrochen (kein zweiter Versuch). */
	private armTimeout(): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.xid = null;
			this.clientState = 'failed';
			showNotice(`${this.hostName()}: Kein DHCP-Server hat geantwortet.`);
		}, this.responseTimeout());
	}

	/** Großzügig bemessen: mehrere Kabel-Hops hin und zurück bei der eingestellten Geschwindigkeit. */
	private responseTimeout(): number {
		const hopDelay = Math.max(600 * (1 - settings.speed / 100), 25);
		return Math.max(hopDelay * 20, 1500);
	}

	private receiveAsClient(datagram: UDPDatagram): void {
		const message = decodeDHCPMessage(datagram.payload);
		if (!message || message.xid !== this.xid || message.clientMac !== this.config.macAddress) {
			return; // gilt einem anderen Client (Broadcast)
		}

		if (message.op === 'OFFER' && this.clientState === 'selecting') {
			// Erstes Angebot annehmen; der REQUEST geht per Broadcast, damit auch
			// andere Server erfahren, dass ihr Angebot nicht gewählt wurde.
			this.clientState = 'requesting';
			this.sendToServers({
				op: 'REQUEST',
				xid: message.xid,
				clientMac: this.config.macAddress,
				requestedIp: message.yourIp,
				serverIp: message.serverIp
			});
			this.armTimeout();
		} else if (message.op === 'ACK' && this.clientState === 'requesting' && message.yourIp) {
			clearTimeout(this.timer);
			this.clientState = 'checking';
			this.checkAddress(message);
		} else if (message.op === 'NAK' && this.clientState === 'requesting') {
			// Adresse doch nicht verfügbar -> von vorne beginnen
			this.sendDiscover();
		}
	}

	/**
	 * Prüft per ARP, ob die zugewiesene Adresse schon jemand nutzt. Erst danach wird sie übernommen.
	 * Belegt -> DECLINE an den Server und neue Adressvergabe.
	 */
	private checkAddress(ack: DHCPMessage): void {
		const xid = this.xid;
		const ip = ack.yourIp!;
		this.arp.probe(ip, (inUse) => {
			if (this.xid !== xid || this.clientState !== 'checking') return; // inzwischen neu gestartet
			if (!inUse) {
				this.xid = null;
				this.config.ipAddress = ip;
				this.config.netmask = ack.netmask ?? '';
				this.config.gateway = ack.gateway ?? '';
				this.config.dns = ack.dns ?? '';
				this.clientState = 'bound';
				return;
			}

			this.sendToServers({
				op: 'DECLINE',
				xid: ack.xid,
				clientMac: this.config.macAddress,
				requestedIp: ip,
				serverIp: ack.serverIp
			});
			if (++this.declines > MAX_DECLINES) {
				this.xid = null;
				this.clientState = 'failed';
				showNotice(`${this.hostName()}: Der DHCP-Server bietet nur bereits vergebene Adressen an.`);
				return;
			}
			showNotice(
				`${this.hostName()}: ${ip} ist bereits im Netz vergeben – fordere eine andere Adresse an.`
			);
			this.sendDiscover();
		});
	}

	private sendToServers(message: DHCPMessage): void {
		this.udp.send(
			{
				header: { srcPort: DHCP_CLIENT_PORT, dstPort: DHCP_SERVER_PORT, protocol: 'DHCP' },
				payload: encode(message)
			},
			BROADCAST_IP
		);
	}

	// ------------------------------------------------------------------ Server

	/** Vergessene Vergaben, z. B. beim Start der Simulation. */
	public resetLeases(): void {
		this.leases.clear();
		this.declinedIps = [];
	}

	/** Prüft die Server-Konfiguration; liefert eine Fehlermeldung oder undefined. */
	public validateServer(): string | undefined {
		const { rangeStart, rangeEnd, gateway, dns } = this.server;
		const ip = this.config.ipAddress;
		const mask = this.config.netmask;
		if (!isValidIPv4(ip) || !isValidNetmask(mask)) {
			return 'Der Server braucht selbst eine gültige feste IP-Adresse und Netzmaske.';
		}
		if (!isValidIPv4(rangeStart) || !isValidIPv4(rangeEnd)) {
			return 'Unter- und Obergrenze müssen gültige IP-Adressen sein.';
		}
		if (!isSameSubnet(ip, rangeStart, mask) || !isSameSubnet(ip, rangeEnd, mask)) {
			return `Der Adressbereich muss im Netz des Servers (${getSubnetAddress(ip, mask)}) liegen.`;
		}
		if (ipToInt(rangeStart) > ipToInt(rangeEnd)) {
			return 'Die Untergrenze darf nicht größer als die Obergrenze sein.';
		}
		if (gateway && !isValidIPv4(gateway)) return 'Das Gateway ist keine gültige IP-Adresse.';
		if (dns && !isValidIPv4(dns)) return 'Der DNS-Server ist keine gültige IP-Adresse.';
		for (const lease of this.server.staticLeases) {
			const who = lease.mac || '(ohne MAC)';
			if (!isValidIPv4(lease.ip) || !isSameSubnet(ip, lease.ip, mask)) {
				return `Statische Zuweisung für ${who}: IP liegt nicht im Netz des Servers.`;
			}
			if ([ip, gateway, dns].includes(lease.ip)) {
				return `Statische Zuweisung für ${who}: ${lease.ip} ist bereits Server, Gateway oder DNS-Server.`;
			}
		}
		return undefined;
	}

	private receiveAsServer(datagram: UDPDatagram): void {
		if (!this.server.enabled) return;
		const message = decodeDHCPMessage(datagram.payload);
		if (!message) return;

		if (message.op === 'DISCOVER') {
			const error = this.validateServer();
			if (error) {
				showNotice(`DHCP-Server ${this.hostName()}: ${error}`);
				return;
			}
			const ip = this.chooseAddress(message.clientMac);
			if (!ip) {
				showNotice(`DHCP-Server ${this.hostName()}: Keine freie Adresse mehr im Bereich.`);
				return;
			}
			this.leases.set(message.clientMac, { ip, state: 'offered' });
			this.reply('OFFER', message, ip);
		} else if (message.op === 'DECLINE') {
			if (message.serverIp !== this.config.ipAddress || !message.requestedIp) return;
			// Adresse ist im Netz schon belegt (z. B. fest eingestellt) -> nicht mehr anbieten
			this.leases.delete(message.clientMac);
			if (!this.declinedIps.includes(message.requestedIp)) {
				this.declinedIps.push(message.requestedIp);
			}
		} else if (message.op === 'REQUEST') {
			const lease = this.leases.get(message.clientMac);
			if (message.serverIp !== this.config.ipAddress) {
				// Client hat das Angebot eines anderen Servers gewählt -> Reservierung freigeben
				if (lease?.state === 'offered') this.leases.delete(message.clientMac);
				return;
			}
			if (lease && lease.ip === message.requestedIp) {
				this.leases.set(message.clientMac, { ip: lease.ip, state: 'bound' });
				this.reply('ACK', message, lease.ip);
			} else {
				this.reply('NAK', message);
			}
		}
	}

	/** Feste Zuweisung > bisherige Vergabe > erste freie Adresse im Bereich. */
	private chooseAddress(mac: string): string | undefined {
		const fixed = this.server.staticLeases.find(
			(l) => l.mac.trim().toUpperCase() === mac.toUpperCase()
		);
		if (fixed && !this.declinedIps.includes(fixed.ip)) return fixed.ip;

		const existing = this.leases.get(mac);
		if (existing && !this.declinedIps.includes(existing.ip)) return existing.ip;

		// Nicht vergeben werden: eigene Adresse, Gateway, DNS-Server, Netz- und Broadcastadresse,
		// bereits vergebene, statisch reservierte und als belegt gemeldete Adressen
		const mask = this.config.netmask;
		const network = ipToInt(getSubnetAddress(this.config.ipAddress, mask));
		const broadcast = (network | (~ipToInt(mask) >>> 0)) >>> 0;
		const used = [
			this.config.ipAddress,
			this.server.gateway,
			this.server.dns,
			intToIp(network),
			intToIp(broadcast),
			...this.declinedIps,
			...[...this.leases.entries()].filter(([m]) => m !== mac).map(([, lease]) => lease.ip),
			...this.server.staticLeases.map((l) => l.ip)
		];

		const start = ipToInt(this.server.rangeStart);
		const end = ipToInt(this.server.rangeEnd);
		for (let n = start; n <= end; n++) {
			const candidate = intToIp(n);
			if (!used.includes(candidate)) return candidate;
		}
		return undefined;
	}

	private reply(op: 'OFFER' | 'ACK' | 'NAK', request: DHCPMessage, ip?: string): void {
		const message: DHCPMessage = {
			op,
			xid: request.xid,
			clientMac: request.clientMac,
			serverIp: this.config.ipAddress
		};
		if (op !== 'NAK') {
			message.yourIp = ip;
			message.netmask = this.config.netmask;
			if (this.server.gateway) message.gateway = this.server.gateway;
			if (this.server.dns) message.dns = this.server.dns;
		}
		const datagram: UDPDatagram = {
			header: { srcPort: DHCP_SERVER_PORT, dstPort: DHCP_CLIENT_PORT, protocol: 'DHCP' },
			payload: encode(message)
		};
		if (op === 'NAK' || !ip) {
			// NAK immer per Broadcast (RFC 2131, Abschnitt 4.1)
			this.udp.send(datagram, BROADCAST_IP);
		} else {
			// OFFER/ACK direkt an die MAC des Clients und an die angebotene IP. Kein ARP:
			// Der Client hat die Adresse noch nicht und könnte nicht antworten.
			this.udp.sendToMac(datagram, ip, request.clientMac);
		}
	}

	// ------------------------------------------------------------------ Speichern

	public toJSON(): DHCPServerConfig {
		return $state.snapshot(this.server);
	}

	public restore(saved: Partial<DHCPServerConfig> | undefined): void {
		this.server = { ...emptyDHCPServerConfig(), ...(saved ?? {}) };
	}

	/** Schlägt einen Bereich im eigenen Netz vor (z. B. .100 bis .199 bei einem /24-Netz). */
	public suggestRange(): void {
		const ip = this.config.ipAddress;
		const mask = this.config.netmask;
		if (!isValidIPv4(ip) || !isValidNetmask(mask)) return;
		const network = ipToInt(getSubnetAddress(ip, mask));
		const hostCount = (~ipToInt(mask) >>> 0) - 1; // ohne Netz- und Broadcastadresse
		if (hostCount < 1) return;
		const startOffset = hostCount >= 200 ? 100 : 1;
		const endOffset = Math.min(startOffset + 99, hostCount);
		if (!this.server.rangeStart) this.server.rangeStart = intToIp(network + startOffset);
		if (!this.server.rangeEnd) this.server.rangeEnd = intToIp(network + endOffset);
		if (!this.server.gateway) this.server.gateway = this.config.gateway;
		if (!this.server.dns) this.server.dns = this.config.dns;
	}
}
