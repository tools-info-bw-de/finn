import type { SvelteMap } from 'svelte/reactivity';
import type { Cable } from './Cable.svelte';
import type { TCPConnection } from './services/TCPService';
import type { SimpleClientService } from './services/SimpleClientService.svelte';

export interface EthernetFrame {
	uuid: string;
	header: {
		srcMac: string;
		dstMac: string;
		type: 'IP' | 'ARP';
	};
	payload: IPPacket | ARPPacket;
}

//--------------------

export interface ARPPacket {
	type: 'request' | 'reply';
	senderIP: string;
	senderMac: string;
	targetIP: string;
	targetMac?: string; // Optional for ARP requests
	uuid?: string; // Nur bei 'request' gesetzt: Kennung zur Verfolgung aller Broadcast-Kopien
}

export interface IPPacket {
	header: {
		srcIp: string;
		dstIp: string;
		protocol: 'ICMP' | 'UDP' | 'TCP';
		ttl: number;
	};
	payload: ICMPPacket | UDPDatagram | TCPSegment;
}

//------------------------

export interface ICMPPacket {
	type: 'echo-request' | 'echo-reply' | 'time-exceeded' | 'destination-unreachable';
	seq?: number; // Only for echo-request and echo-reply
	timestamp?: number; // Only for echo-request and echo-reply
	timeoutUuid: string; // Only for time-exceeded and destination-unreachable
	traceroute?: boolean; // echo-request von traceroute: TTL-Ablauf ist beabsichtigt (keine Meldung)
	// Only for errors: Kontext des Pakets, das den Fehler ausgelöst hat (Demux wie bei echtem ICMP)
	original?: {
		protocol: 'ICMP' | 'UDP' | 'TCP';
		seq?: number;
		srcPort?: number;
		dstPort?: number;
	};
}

export interface UDPDatagram {
	header: {
		srcPort: number;
		dstPort: number;
		timeoutUuid?: string;
		protocol?: 'DHCP' | 'DNS';
	};
	payload: Uint8Array;
}

export interface TCPSegment {
	header: {
		srcPort: number;
		dstPort: number;
		seqNum: number;
		ackNum: number;
		timeoutUuid: string;
		flags: {
			SYN: boolean;
			ACK: boolean;
			FIN: boolean;
			RST: boolean;
		};
		protocol?: 'HTTP' | 'SMTP' | 'IMAP' | 'TLS';
	};
	payload: Uint8Array;
}

//------------------------

export interface LayerInterface {
	send(data: unknown, destination: string, type?: string): void;
	receive(data: unknown, type?: string): void;
	upperLayer?: LayerInterface;
	lowerLayer?: LayerInterface;
}

export interface NetworkNode {
	type: 'notebook' | 'desktop' | 'switch' | 'router';
	uuid: string;
	name: string;
	x: number;
	y: number;
}

export interface ProtocolHandler {
	receive(data: unknown, srcIp: string): void;
}

export interface CableEndpoint {
	cable?: Cable;
	receive(frame: EthernetFrame): void;
}

//------------------------

export type SnifferView = 'table' | 'sequence';

export interface WindowData {
	nodeUuid: string;
	isSniffer: boolean;
	sniffedNode?: string;
	snifferView: SnifferView; // nur für Sniffer-Fenster relevant
	x: number;
	y: number;
	width: number;
	height: number;
	zIndex: number;
	open: boolean;
	poppedOut?: boolean; // in eigenem Browserfenster (dann nicht auf der Seite angezeigt)
	zoom?: number; // Zoom des Fensterinhalts (1 = 100 %), Strg+Mausrad
}

export interface TerminalState {
	history: string[];
	historyIndex: number; // -1 = aktueller Entwurf, >= 0 = Index in history (rückwärts)
	draftInput: string;
	inputBuffer: string;
	cursorPos: number;
	screen: string | null; // null = noch nie geöffnet
	running: boolean; // Befehl lief beim letzten Speichern
}

/** Feste Adresszuweisung des DHCP-Servers anhand der MAC-Adresse */
export interface DHCPStaticLease {
	uuid: string;
	mac: string;
	ip: string;
}

/** Einstellungen des DHCP-Servers eines Hosts (im Entwurfsmodus festgelegt) */
export interface DHCPServerConfig {
	enabled: boolean;
	rangeStart: string;
	rangeEnd: string;
	gateway: string;
	dns: string;
	staticLeases: DHCPStaticLease[];
}

export interface DNSState {
	serverRunning: boolean;
	recursiveResolution: boolean;
	records: DNSRecord[]; // value = IP für A, NS-Domain für NS, MX-Domain für MX
}

export type EchoConnectionState = {
	connection: TCPConnection;
	pendingPayloads: Uint8Array[];
	detachListeners: (() => void)[];
	sending: boolean;
	closeWhenDrained: boolean;
};

export interface EchoServerState {
	serverRunning: boolean;
	port: number;
	connections: SvelteMap<TCPConnection, EchoConnectionState>;
}

export interface VHost {
	uuid: string;
	hostname: string;
	directory: string; // Unterverzeichnis relativ zu /var/www
}

export interface WebServerState {
	serverRunning: boolean;
	port: number;
	useVHosts: boolean;
	vhosts: VHost[];
}

export interface WebBrowserState {
	url: string;
	loading: boolean;
}

// Editor: geöffnete Datei + ungespeicherter Entwurf (überlebt das Schließen des Fensters)
export interface EditorAppState {
	path: string | null;
	draft: string | null; // null = keine ungespeicherten Änderungen
	root?: string; // im Dateibaum angezeigtes Verzeichnis (Standard: /var/www)
	sidebarWidth?: number; // Breite des Dateibaums in px (per Divider verschiebbar)
}

export interface SimpleClientState {
	serverAddress: string;
	serverPort: number;
}

/** E-Mail-Server: Mail-Domain, Konten mit Postfächern (siehe EmailServerService) */
export interface EmailServerState {
	serverRunning: boolean;
	domain: string;
}

/** E-Mail-Client: eingerichtetes Konto, Posteingang und Gesendet (siehe EmailClientService) */
export interface EmailClientState {
	account: EmailAccount | null;
}

export interface EmailAccount {
	name: string; // Anzeigename
	email: string;
	server: string; // SMTP-Server (IP oder Domainname); dort werden die Mails auch abgerufen
	username: string;
	password: string;
}

export type AppType =
	| 'terminal'
	| 'dns'
	| 'echo-server'
	| 'simple-client'
	| 'web-server'
	| 'web-browser'
	| 'editor'
	| 'email-server'
	| 'email-client';
export type AppName = AppType | '';

export type App =
	| { type: 'terminal'; content: TerminalState }
	| { type: 'dns'; content: DNSState }
	| { type: 'echo-server'; content: EchoServerState }
	| { type: 'email-server'; content: EmailServerState }
	| { type: 'email-client'; content: EmailClientState }
	| { type: 'simple-client'; content: SimpleClientService }
	| { type: 'web-server'; content: WebServerState }
	| { type: 'web-browser'; content: WebBrowserState }
	| { type: 'editor'; content: EditorAppState }
	| {
			type: Exclude<AppType, 'terminal' | 'dns' | 'web-server' | 'web-browser' | 'editor'>;
			content: null;
	  };

//------------------------

export type DNSRecord = ARecord | NSRecord | MXRecord;

export interface ARecord {
	uuid: string;
	type: 'A';
	domain: string;
	ip: string;
}

export interface NSRecord {
	uuid: string;
	type: 'NS';
	domain: string;
	nsDomain: string;
}

export interface MXRecord {
	uuid: string;
	type: 'MX';
	domain: string;
	mxDomain: string;
}
