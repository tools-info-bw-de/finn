<script lang="ts">
	import type { Host } from '$lib/engine/Host.svelte';
	import type { Router } from '$lib/engine/Router.svelte';
	import type {
		ARPPacket,
		EthernetFrame,
		ICMPPacket,
		IPPacket,
		TCPSegment,
		UDPDatagram
	} from '$lib/engine/types';
	import type { capturedPackage } from '$lib/engine/DataLinkLayer.svelte';
	import { nodes } from '$lib/states/nodes.svelte';
	import { getColorForProtocol, isValidIPv4 } from '$lib/engine/helpers';
	import { decodeDHCPMessage, type DHCPMessage } from '$lib/engine/services/DHCPService.svelte';
	import { mailShortText } from '$lib/engine/mail';
	import { observeSize } from './ownerWindow';
	import { cssZoomOf } from './windowZoom';
	import { tick } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import {
		decryptRecordPayload,
		deriveAesKey,
		field,
		FIELD,
		parseTlsPayload,
		recordNonce,
		TLS_PORT,
		tlsShortText,
		toHex
	} from '$lib/engine/tls';

	let {
		snifferView,
		nodeUuid,
		linkLayerUuid
	}: { snifferView: 'sequence' | 'table' | undefined; nodeUuid: string; linkLayerUuid: string } =
		$props();

	let node = $derived.by(() => {
		return nodes.find((n) => n.uuid === nodeUuid);
	});

	// svelte-ignore state_referenced_locally
	let detailsNumber = $state<number | null>(
		(node as Host)?.dataLinkLayer?.captureBuffer.length ?? 0
	);

	let captureBuffer = $derived.by(() => {
		if (!node) return undefined;
		if (node.type === 'desktop' || node.type === 'notebook')
			return (node as Host).dataLinkLayer.captureBuffer;
		else if (node.type === 'router') {
			let n = node as Router;
			let iface = n.interfaces.find((iface) => iface.dataLinkLayer.uuid === linkLayerUuid);
			if (iface) {
				return iface.dataLinkLayer.captureBuffer;
			}
		}
	});

	function isDNSRecordType(value: unknown): value is 'A' | 'NS' | 'MX' {
		return value === 'A' || value === 'NS' || value === 'MX';
	}

	function isObject(value: unknown): value is Record<string, unknown> {
		return typeof value === 'object' && value !== null;
	}

	// --- TLS: Entschlüsseln mit einem eingegebenen Schlüssel K (auf Knopfdruck) ------------------

	type DecryptResult = { plaintext: Uint8Array; k: number } | { error: string };

	let tlsKeys = $state<number[]>([]);
	let keyInputOpen = $state(false);
	let keyInput = $state('');
	let keyError = $state('');
	// Ergebnis pro TLS-Nutzdaten eines Segments (Schlüssel: das Uint8Array aus dem Mitschnitt)
	const decrypted = new SvelteMap<Uint8Array, DecryptResult>();
	// Bereits bearbeitete Segmente und abgeleitete AES-Schlüssel (nicht reaktiv)
	let attempted = new WeakSet<Uint8Array>();
	let aesKeys: Record<string, Promise<CryptoKey>> = {};
	let decryptGeneration = 0;

	function tcpOf(packet: capturedPackage): { ip: IPPacket; tcp: TCPSegment } | undefined {
		if (packet.frame.header.type !== 'IP') return undefined;
		const ip = packet.frame.payload as IPPacket;
		if (ip.header.protocol !== 'TCP') return undefined;
		return { ip, tcp: ip.payload as TCPSegment };
	}

	function isTlsSegment(tcp: TCPSegment): boolean {
		return tcp.header.protocol === 'TLS' && tcp.payload.length > 0;
	}

	/** Gleiche Kennung für beide Richtungen einer TCP-Verbindung. */
	function connectionId(ip: IPPacket, tcp: TCPSegment): string {
		const a = `${ip.header.srcIp}:${tcp.header.srcPort}`;
		const b = `${ip.header.dstIp}:${tcp.header.dstPort}`;
		return a < b ? `${a}|${b}` : `${b}|${a}`;
	}

	let hasTls = $derived(
		captureBuffer?.some((p) => {
			const t = tcpOf(p);
			return t !== undefined && isTlsSegment(t.tcp);
		}) ?? false
	);

	function resetDecryption() {
		decryptGeneration++;
		decrypted.clear();
		attempted = new WeakSet();
		aesKeys = {};
	}

	function addKey(event: SubmitEvent) {
		event.preventDefault();
		const k = Number(keyInput.trim());
		if (!Number.isInteger(k) || k < 1) {
			keyError = 'Bitte eine ganze Zahl eingeben.';
			return;
		}
		if (!tlsKeys.includes(k)) {
			resetDecryption();
			tlsKeys = [...tlsKeys, k];
		}
		keyInput = '';
		keyError = '';
		keyInputOpen = false;
	}

	function removeKey(k: number) {
		resetDecryption();
		tlsKeys = tlsKeys.filter((key) => key !== k);
	}

	async function tryDecrypt(
		payload: Uint8Array,
		recordPayload: Uint8Array,
		nonce: Uint8Array<ArrayBuffer>,
		keys: number[],
		clientRandom: string,
		serverRandom: string,
		generation: number
	) {
		for (const k of keys) {
			const cacheKey = `${k}|${clientRandom}|${serverRandom}`;
			aesKeys[cacheKey] ??= deriveAesKey(k, clientRandom, serverRandom);
			const key = await aesKeys[cacheKey];
			try {
				const plaintext = await decryptRecordPayload(key, recordPayload, nonce);
				if (generation === decryptGeneration) decrypted.set(payload, { plaintext, k });
				return;
			} catch {
				// falscher Schlüssel -> nächsten probieren
			}
		}
		if (generation === decryptGeneration) {
			decrypted.set(payload, {
				error: 'Mit den eingegebenen Schlüsseln nicht zu entschlüsseln (falsches K?).'
			});
		}
	}

	// Neue (oder alle, nach einer Schlüsseländerung) Application-Data-Segmente entschlüsseln
	$effect(() => {
		const keys = tlsKeys;
		const buffer = captureBuffer;
		if (!buffer || keys.length === 0) return;
		const generation = decryptGeneration;

		// Zufallszahlen aus ClientHello/ServerHello je Verbindung (gehen in den AES-Schlüssel ein)
		const randoms: Record<string, { client?: string; server?: string }> = {};
		for (const packet of buffer) {
			const t = tcpOf(packet);
			if (!t || !isTlsSegment(t.tcp)) continue;
			const id = connectionId(t.ip, t.tcp);
			for (const record of parseTlsPayload(t.tcp.payload)) {
				if (record.kind !== 'handshake') continue;
				randoms[id] ??= {};
				if (record.message.type === 'ClientHello') {
					randoms[id].client = field(record.message, FIELD.clientRandom);
				} else if (record.message.type === 'ServerHello') {
					randoms[id].server = field(record.message, FIELD.serverRandom);
				}
			}
		}

		// Nachrichtenzähler je Verbindung und Richtung (Grundlage der Nonce). Wiederholte Segmente
		// (gleiche Sequenznummer) zählen nur einmal.
		const counters: Record<string, number[]> = {};
		for (const packet of buffer) {
			const t = tcpOf(packet);
			if (!t || !isTlsSegment(t.tcp)) continue;
			const appData = parseTlsPayload(t.tcp.payload).find((r) => r.kind === 'application-data');
			if (!appData || appData.kind !== 'application-data') continue;
			const fromClient = t.tcp.header.dstPort === TLS_PORT;
			const seen = (counters[`${connectionId(t.ip, t.tcp)}|${fromClient}`] ??= []);
			let counter = seen.indexOf(t.tcp.header.seqNum);
			if (counter === -1) counter = seen.push(t.tcp.header.seqNum) - 1;
			if (attempted.has(t.tcp.payload)) continue;
			attempted.add(t.tcp.payload);
			const random = randoms[connectionId(t.ip, t.tcp)];
			if (!random?.client || !random.server) {
				decrypted.set(t.tcp.payload, {
					error: 'Der Handshake dieser Verbindung wurde nicht mitgeschnitten.'
				});
				continue;
			}
			void tryDecrypt(
				t.tcp.payload,
				appData.payload,
				recordNonce(fromClient, counter),
				keys,
				random.client,
				random.server,
				generation
			);
		}
	});

	function plaintextOf(data: Uint8Array): Uint8Array | undefined {
		const result = decrypted.get(data);
		return result && 'plaintext' in result ? result.plaintext : undefined;
	}

	function hexPreview(bytes: Uint8Array, max = 64): string {
		const hex = toHex(bytes.subarray(0, max)).replace(/(..)/g, '$1 ').trim();
		return bytes.length > max ? `${hex} … (${bytes.length} Bytes)` : hex;
	}

	/** Detailzeilen der TLS-Schicht (ein Segment kann mehrere Nachrichten enthalten). */
	function tlsDetailRows(data: Uint8Array): DetailSection['rows'] {
		const rows: DetailSection['rows'] = [];
		const add = (label: string, value: string | number, block = false) => {
			rows.push({ label, value, block });
		};
		// Jede Nachricht beginnt mit einer Trennlinie (außer der ersten im Segment)
		const message = (value: string) => {
			const divider = rows.length > 0;
			add('Nachricht', value);
			rows[rows.length - 1].divider = divider;
		};
		for (const record of parseTlsPayload(data)) {
			if (record.kind === 'handshake') {
				message(record.message.type);
				for (const [label, value] of record.message.fields) add(label, value);
			} else if (record.kind === 'application-data') {
				message('Application Data (AES-128-GCM)');
				add('Länge', `${record.payload.length} Bytes`);
				add('Geheimtext', hexPreview(record.payload), true);
				if (tlsKeys.length > 0) {
					const result = decrypted.get(data);
					add(
						'Entschlüsselung',
						!result
							? 'läuft …'
							: 'plaintext' in result
								? `erfolgreich mit K = ${result.k}`
								: result.error
					);
				}
			} else if (record.kind === 'alert') {
				message('Alert');
				add('Grund', record.reason);
			} else {
				add('Daten', `${record.length} Bytes`);
			}
		}
		return rows;
	}

	let tableScroll = $state<HTMLDivElement | null>(null);

	// Nur mitscrollen, solange man ganz unten ist. Bewusst kein $state: das Scrollen
	// soll den Effekt nicht neu auslösen.
	let stickToBottom = true;
	let lastScrollTop = 0;
	function onTableScroll() {
		if (!tableScroll) return;
		const { scrollTop, scrollHeight, clientHeight } = tableScroll;
		if (scrollHeight - scrollTop - clientHeight < 4) {
			stickToBottom = true;
		} else if (scrollTop < lastScrollTop) {
			// Nur beim Hochscrollen loslassen. Das eigene, sanfte Scrollen nach unten
			// erzeugt Zwischenpositionen, die noch nicht ganz unten sind.
			stickToBottom = false;
		}
		lastScrollTop = scrollTop;
	}

	$effect(() => {
		if (captureBuffer?.length && tableScroll && stickToBottom) {
			tick().then(() => {
				// scrollIntoView würde auch Vorfahren horizontal verschieben
				tableScroll?.scrollTo({ top: tableScroll.scrollHeight, behavior: 'smooth' });
			});
		}
	});

	/**
	 * Erstellt eine kurze Zusammenfassung des Pakets FÜR DIE TABELLE.
	 * @param packet
	 */
	function spyPacket(packet: capturedPackage) {
		let frame = packet.frame;
		let number = packet.number;
		let time = new Date(packet.time).toLocaleTimeString();

		let srcIp: string | undefined;
		let dstIp: string | undefined;
		let protocol: string | undefined;
		let detail: string | undefined;
		let layer: string | undefined;
		let protocolColor: string | undefined; // Eigene Protokoll-Definition für die Farbe des Zeilenhintergrunds

		if (frame.header.type === 'ARP') {
			let arpPayload = frame.payload as ARPPacket;
			srcIp = arpPayload.senderIP;
			dstIp = arpPayload.targetIP;
			protocol = 'ARP';
			if (arpPayload.type === 'request') {
				detail =
					(arpPayload.senderIP === '0.0.0.0'
						? 'Prüfung, ob IP bereits vergeben ist: '
						: 'Suche nach MAC für IP ') +
					arpPayload.targetIP +
					' [op=REQUEST, sender=' +
					arpPayload.senderMac +
					' (' +
					arpPayload.senderIP +
					')' +
					', target=' +
					frame.header.dstMac +
					' (' +
					arpPayload.targetIP +
					')' +
					']';
			} else {
				detail =
					'MAC ist ' +
					arpPayload.senderMac +
					' [op=REPLY, sender=' +
					arpPayload.senderMac +
					' (' +
					arpPayload.senderIP +
					')' +
					', target=' +
					frame.header.dstMac +
					' (' +
					arpPayload.targetIP +
					')' +
					']';
			}
			layer = 'Vermittlung';
			protocolColor = 'ARP';
		} else if (frame.header.type === 'IP') {
			const ipPacket = frame.payload as IPPacket;

			if (ipPacket.header.protocol === 'ICMP') {
				const icmpPacket = ipPacket.payload as ICMPPacket;
				srcIp = ipPacket.header.srcIp;
				dstIp = ipPacket.header.dstIp;
				protocol = 'ICMP';
				layer = 'Vermittlung';
				protocolColor = 'ICMP';

				if (icmpPacket.type === 'echo-request') {
					detail =
						'Echo Request (ping), TTL=' + ipPacket.header.ttl + ', Seq.-No.: ' + icmpPacket.seq;
				} else if (icmpPacket.type === 'echo-reply') {
					detail =
						'Echo Reply (pong), TTL=' + ipPacket.header.ttl + ', Seq.-No.: ' + icmpPacket.seq;
				} else if (icmpPacket.type === 'time-exceeded') {
					detail = `Time Exceeded, TTL=${ipPacket.header.ttl}`;
					protocolColor = 'ERROR';
				} else if (icmpPacket.type === 'destination-unreachable') {
					detail = `Destination Unreachable (Ziel oder Dienst nicht erreichbar)`;
					protocolColor = 'ERROR';
				} else {
					detail = `ICMP Type ${icmpPacket.type}`;
				}
			} else if (ipPacket.header.protocol === 'UDP') {
				const udpDatagram = ipPacket.payload as UDPDatagram;
				srcIp = ipPacket.header.srcIp + ':' + udpDatagram.header.srcPort;
				dstIp = ipPacket.header.dstIp + ':' + udpDatagram.header.dstPort;
				protocol = 'UDP';
				layer = 'Transport';
				protocolColor = 'UDP';

				// Lies den Payload
				const payload = new TextDecoder().decode(udpDatagram.payload);
				// Anwendungsprotokoll steht im UDP-Header (vom sendenden Dienst gesetzt)
				const isDnsPacket = udpDatagram.header.protocol === 'DNS';
				if (udpDatagram.header.protocol) protocolColor = udpDatagram.header.protocol;
				let payloadObject: unknown;
				try {
					payloadObject = JSON.parse(payload);
				} catch {
					payloadObject = undefined;
				}

				const dhcpMessage =
					udpDatagram.header.protocol === 'DHCP'
						? decodeDHCPMessage(udpDatagram.payload)
						: undefined;
				if (dhcpMessage) {
					protocol = 'DHCP';
					layer = 'Anwendung';
					detail = DHCPtoShortString(dhcpMessage);
				} else if (
					isDnsPacket &&
					isObject(payloadObject) &&
					typeof payloadObject.name === 'string'
				) {
					const name = payloadObject.name;
					protocol = 'DNS';
					layer = 'Anwendung';
					const recordType = payloadObject.recordType;
					if (payloadObject.kind === 'query' && isDNSRecordType(recordType)) {
						const labels = { A: 'IP-Adresse', NS: 'Nameserver', MX: 'Mailserver' };
						detail = `Suche ${labels[recordType]} für ${name}`;
					} else if (
						payloadObject.kind === 'response' &&
						isDNSRecordType(payloadObject.recordType)
					) {
						if (typeof payloadObject.error === 'string') {
							detail = payloadObject.error;
						} else if (
							payloadObject.recordType === 'A' &&
							typeof payloadObject.address === 'string'
						) {
							detail = `IP-Adresse für ${name} ist ${payloadObject.address}`;
						} else if (
							payloadObject.recordType === 'NS' &&
							typeof payloadObject.nsDomain === 'string'
						) {
							detail =
								`Nameserver für ${name} ist ${payloadObject.nsDomain}` +
								(payloadObject.glueIp ? ` (${payloadObject.glueIp})` : '');
						} else if (
							payloadObject.recordType === 'MX' &&
							typeof payloadObject.mxDomain === 'string'
						) {
							detail =
								`Mailserver für ${name} ist ${payloadObject.mxDomain}` +
								(typeof payloadObject.address === 'string' ? ` (${payloadObject.address})` : '');
						}
					}
				}
				detail ??= `UDP Datagram, ${udpDatagram.payload.length} Bytes: ${payload}`;
			} else if (
				ipPacket.header.protocol === 'TCP' &&
				(ipPacket.payload as TCPSegment).payload.length == 0
			) {
				const tcpSegment = ipPacket.payload as TCPSegment;
				srcIp = ipPacket.header.srcIp + ':' + tcpSegment.header.srcPort;
				dstIp = ipPacket.header.dstIp + ':' + tcpSegment.header.dstPort;
				protocol = 'TCP';
				layer = 'Transport';
				protocolColor = 'TCP';
				detail =
					(tcpSegment.header.flags.SYN && !tcpSegment.header.flags.ACK
						? 'Verbindungsaufbau ('
						: '') +
					(tcpSegment.header.flags.SYN && tcpSegment.header.flags.ACK
						? 'Bestätigung & Verbindungsaufbau ('
						: '') +
					(tcpSegment.header.flags.FIN && tcpSegment.header.flags.ACK ? 'Verbindungsabbau (' : '') +
					(tcpSegment.header.flags.RST
						? tcpSegment.header.flags.ACK
							? 'Verbindung abgelehnt ('
							: 'Verbindung abgebrochen ('
						: '') +
					(tcpSegment.header.flags.ACK &&
					!tcpSegment.header.flags.SYN &&
					!tcpSegment.header.flags.FIN &&
					!tcpSegment.header.flags.RST
						? 'Bestätigung ('
						: '') +
					`Seq=${tcpSegment.header.seqNum}, Ack=${tcpSegment.header.ackNum}` +
					(tcpSegment.header.flags.SYN ? ', SYN' : '') +
					(tcpSegment.header.flags.ACK ? ', ACK' : '') +
					(tcpSegment.header.flags.FIN ? ', FIN' : '') +
					(tcpSegment.header.flags.RST ? ', RST' : '') +
					')';
			} else if (
				ipPacket.header.protocol === 'TCP' &&
				(ipPacket.payload as TCPSegment).payload.length > 0
			) {
				const tcpSegment = ipPacket.payload as TCPSegment;
				srcIp = ipPacket.header.srcIp + ':' + tcpSegment.header.srcPort;
				dstIp = ipPacket.header.dstIp + ':' + tcpSegment.header.dstPort;
				protocol = tcpSegment.header.protocol ?? '';
				layer = 'Anwendung';
				protocolColor = 'Anwendung';
				detail = new TextDecoder().decode(tcpSegment.payload);
				if (protocol === 'TLS') {
					protocolColor = 'TLS';
					const plaintext = plaintextOf(tcpSegment.payload);
					detail = plaintext
						? `entschlüsselt: ${new TextDecoder().decode(plaintext).split('\n')[0].trim()}`
						: tlsShortText(parseTlsPayload(tcpSegment.payload));
				}
			}
		}

		return { number, time, srcIp, dstIp, protocol, layer, detail, protocolColor };
	}

	let snifferEl = $state<HTMLDivElement | null>(null);
	let detailsHeight = $state(190);
	let resizing = false;

	function startResize(e: PointerEvent) {
		e.stopPropagation();
		resizing = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function doResize(e: PointerEvent) {
		if (!resizing || !snifferEl) return;
		const rect = snifferEl.getBoundingClientRect();
		const zoom = cssZoomOf(snifferEl); // Fenster-Zoom: Mauskoordinaten -> CSS-Pixel
		// Tabelle und Details behalten jeweils mindestens 60px
		detailsHeight = Math.min(
			Math.max((rect.bottom - e.clientY) / zoom, 60),
			rect.height / zoom - 60
		);
	}

	function stopResize(e: PointerEvent) {
		resizing = false;
		(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
	}

	// --- Senkrechter Divider zwischen Paketvorschau und Details ---
	let lowerEl = $state<HTMLDivElement | null>(null);
	let previewWidth = $state<number | null>(null); // null = Breite nach Inhalt (max. 70 %)
	let resizingPreview = false;

	function startPreviewResize(e: PointerEvent) {
		e.preventDefault();
		resizingPreview = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function doPreviewResize(e: PointerEvent) {
		if (!resizingPreview || !lowerEl) return;
		const rect = lowerEl.getBoundingClientRect();
		const zoom = cssZoomOf(lowerEl);
		// Vorschau und Details behalten jeweils mindestens 100px
		previewWidth = Math.round(
			Math.min(
				Math.max((e.clientX - rect.left) / zoom, 100),
				Math.max(rect.width / zoom - 100, 100)
			)
		);
	}

	function stopPreviewResize(e: PointerEvent) {
		if (!resizingPreview) return;
		resizingPreview = false;
		const target = e.currentTarget as HTMLElement;
		if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
	}

	// Eine Schicht des Pakets; "kind" legt fest, welcher Typ in "data" steckt
	type Layer =
		| { kind: 'ethernet'; data: EthernetFrame }
		| { kind: 'arp'; data: ARPPacket }
		| { kind: 'ip'; data: IPPacket }
		| { kind: 'icmp'; data: ICMPPacket }
		| { kind: 'udp'; data: UDPDatagram }
		| { kind: 'tcp'; data: TCPSegment }
		| { kind: 'application'; protocol: string; data: Uint8Array };

	type LayerPreview = {
		title: string;
		color: string; // Protokoll für getColorForProtocol
		from?: string | number;
		to?: string | number;
		endpointType?: string;
		inner?: Layer; // eingepackte Schicht -> wird rekursiv dargestellt
		text?: string; // Anwendungsdaten (innerste Schicht)
	};

	/** Kurzer Text für ein TCP-Segment ohne Anwendungsdaten (Auf-/Abbau, Bestätigung). */
	function TCPtoShortString(header: TCPSegment['header']): string {
		const { SYN, ACK, FIN, RST } = header.flags;
		const numbers = `Seq=${header.seqNum}, Ack=${header.ackNum}`;
		if (RST) return ACK ? `Verbindung abgelehnt (RST+ACK)` : `Verbindung abgebrochen (RST)`;
		if (SYN && !ACK) return `Verbindungsaufbau (SYN)`;
		if (SYN && ACK) return `Bestätigung & Verbindungsaufbau (ACK+SYN)`;
		if (FIN) return `Verbindungsabbau (FIN)`;
		if (ACK) return `Bestätigung (ACK)`;
		return numbers;
	}

	/** Kurzer Text für eine DNS-Nachricht (JSON); leer, wenn sie nicht lesbar ist. */
	/** Helle Protokollfarben (UDP, DNS) brauchen schwarze Schrift. */
	function needsDarkText(protocol: string | undefined): boolean {
		return protocol === 'UDP' || protocol === 'DNS';
	}

	/** Kurztext einer DHCP-Nachricht (DORA). */
	function DHCPtoShortString(m: DHCPMessage): string {
		switch (m.op) {
			case 'DISCOVER':
				return `Suche DHCP-Server`;
			case 'OFFER':
				return `DHCP (${m.serverIp}) bietet ${m.yourIp} an`;
			case 'REQUEST':
				return `Ich möchte ${m.requestedIp} (von DHCP ${m.serverIp})`;
			case 'ACK':
				return `Bestätige ${m.yourIp} für ${m.clientMac}`;
			case 'NAK':
				return `DHCP Nak: Anfrage von ${m.clientMac} abgelehnt`;
			case 'DECLINE':
				return `Abgelehnt: ${m.requestedIp} ist bereits vergeben`;
		}
	}

	function shortApplicationText(protocol: string, data: Uint8Array, text: string): string {
		if (protocol === 'DNS') return DNStoShortString(text) || text;
		if (protocol === 'DHCP') {
			const message = decodeDHCPMessage(data);
			return message ? DHCPtoShortString(message) : text;
		}
		if (protocol === 'SMTP' || protocol === 'IMAP') return mailShortText(text);
		return text;
	}

	function DNStoShortString(payload: string): string {
		let data: unknown;
		try {
			data = JSON.parse(payload);
		} catch {
			return '';
		}
		if (!isObject(data) || typeof data.name !== 'string') return '';
		if (data.kind === 'response' && typeof data.error === 'string') {
			return `DNS-Fehler für ${data.name}: ${data.error}`;
		} else if (data.kind === 'query' && data.recordType === 'A') {
			return `Suche IP für ${data.name}`;
		} else if (data.kind === 'response' && data.recordType === 'A') {
			return `IP-Adresse für ${data.name} ist ${data.address}`;
		} else if (data.kind === 'query' && data.recordType === 'NS') {
			return `Suche Nameserver für ${data.name}`;
		} else if (data.kind === 'response' && data.recordType === 'NS') {
			return `Nameserver für ${data.name} ist ${data.nsDomain} ${data.glueIp ? '(' + data.glueIp + ')' : ''}`;
		} else if (data.kind === 'query' && data.recordType === 'MX') {
			return `Suche Mailserver für ${data.name}`;
		} else if (data.kind === 'response' && data.recordType === 'MX') {
			return `Mailserver für ${data.name} ist ${data.mxDomain}${data.address ? ' (' + data.address + ')' : ''}`;
		}

		return '';
	}

	/** Beschreibt eine Schicht und liefert die darin eingepackte nächste Schicht. */
	/** Anzahl der in diese Schicht eingepackten (verschachtelt dargestellten) Schichten. */
	function nestedLayerCount(layer: Layer): number {
		let count = 0;
		let preview = describeLayer(layer);
		while (preview.inner) {
			count++;
			preview = describeLayer(preview.inner);
		}
		return count;
	}

	function describeLayer(layer: Layer): LayerPreview {
		switch (layer.kind) {
			case 'ethernet': {
				const { header, payload } = layer.data;
				return {
					title: 'Ethernet',
					color: 'Ethernet',
					from: header.srcMac,
					to: header.dstMac,
					endpointType: 'MAC',
					inner:
						header.type === 'ARP'
							? { kind: 'arp', data: payload as ARPPacket }
							: { kind: 'ip', data: payload as IPPacket }
				};
			}
			case 'arp': {
				const arp = layer.data;
				return {
					title: 'ARP',
					color: 'ARP',
					endpointType: 'IP',
					text:
						arp.type === 'request'
							? arp.senderIP === '0.0.0.0'
								? `Prüft, ob ${arp.targetIP} schon vergeben ist`
								: `${arp.senderIP} sucht MAC für ${arp.targetIP}`
							: `${arp.senderIP} hat MAC ${arp.senderMac}`
				};
			}
			case 'ip': {
				const { header, payload } = layer.data;
				let inner: Layer;
				if (header.protocol === 'TCP') inner = { kind: 'tcp', data: payload as TCPSegment };
				else if (header.protocol === 'UDP') inner = { kind: 'udp', data: payload as UDPDatagram };
				else inner = { kind: 'icmp', data: payload as ICMPPacket };
				return {
					title: 'IP',
					color: 'IP',
					from: header.srcIp,
					to: header.dstIp,
					endpointType: 'IP-Adresse',
					inner
				};
			}
			case 'icmp': {
				const icmp = layer.data;
				const isError = icmp.type !== 'echo-request' && icmp.type !== 'echo-reply';
				return {
					title: 'ICMP',
					text:
						icmp.type === 'echo-request'
							? 'Ping'
							: icmp.type === 'echo-reply'
								? 'Pong'
								: `ICMP Type ${icmp.type}`,
					color: isError ? 'ERROR' : 'ICMP'
				};
			}
			case 'udp': {
				const { header, payload } = layer.data;
				return {
					title: 'UDP',
					color: 'UDP',
					from: header.srcPort,
					to: header.dstPort,
					endpointType: 'Port',
					inner:
						payload.length > 0
							? {
									kind: 'application',
									protocol: header.protocol ?? 'Daten',
									data: payload
								}
							: undefined
				};
			}
			case 'tcp': {
				const { header, payload } = layer.data;
				return {
					title: 'TCP',
					color: 'TCP',
					from: header.srcPort,
					to: header.dstPort,
					endpointType: 'Port',
					inner:
						payload.length > 0
							? { kind: 'application', protocol: header.protocol ?? 'Daten', data: payload }
							: undefined,
					text: payload.length === 0 ? TCPtoShortString(header) : undefined
				};
			}
			case 'application': {
				if (layer.protocol === 'TLS') {
					// Entschlüsselt -> darin steckt die HTTP-Nachricht als eigene Schicht
					const plaintext = plaintextOf(layer.data);
					return {
						title: 'TLS',
						color: 'TLS',
						inner: plaintext
							? { kind: 'application', protocol: 'HTTP', data: plaintext }
							: undefined,
						text: plaintext ? undefined : tlsShortText(parseTlsPayload(layer.data))
					};
				}
				const text = new TextDecoder().decode(layer.data);
				return {
					title: layer.protocol,
					// DNS/DHCP mit eigener Farbe, damit sie sich von echten Nutzdaten (grün) und voneinander abheben
					color:
						layer.protocol === 'DNS' || layer.protocol === 'DHCP' ? layer.protocol : 'Anwendung',
					text: shortApplicationText(layer.protocol, layer.data, text)
				};
			}
		}
	}

	type DetailSection = {
		title: string;
		rows: { label: string; value: string | number; block?: boolean; divider?: boolean }[];
	};

	/** Detail-Abschnitt (Schicht + Felder) einer einzelnen Paketschicht. */
	function layerDetails(layer: Layer): DetailSection {
		switch (layer.kind) {
			case 'ethernet': {
				const { header } = layer.data;
				return {
					title: 'Netzzugang (Ethernet)',
					rows: [
						{ label: 'Quell-MAC', value: header.srcMac },
						{ label: 'Ziel-MAC', value: header.dstMac }
					]
				};
			}
			case 'arp': {
				const arp = layer.data;
				return {
					title: 'Vermittlung (ARP)',
					rows: [
						{ label: 'Operation', value: arp.type === 'request' ? 'Request' : 'Reply' },
						{ label: 'Sender-IP', value: arp.senderIP },
						{ label: 'Sender-MAC', value: arp.senderMac },
						{ label: 'Ziel-IP', value: arp.targetIP },
						...(arp.targetMac ? [{ label: 'Ziel-MAC', value: arp.targetMac }] : [])
					]
				};
			}
			case 'ip': {
				const { header } = layer.data;
				return {
					title: 'Vermittlung (IP)',
					rows: [
						{ label: 'Quell-IP', value: header.srcIp },
						{ label: 'Ziel-IP', value: header.dstIp },
						{ label: 'TTL', value: header.ttl }
					]
				};
			}
			case 'icmp': {
				const icmp = layer.data;
				const original = icmp.original;
				return {
					title: 'Vermittlung (ICMP)',
					rows: [
						{ label: 'Typ', value: icmp.type },
						...(icmp.seq !== undefined ? [{ label: 'Seq.-Nr.', value: icmp.seq }] : []),
						...(original
							? [
									{
										label: 'Auslösendes Paket',
										value:
											original.protocol +
											(original.srcPort !== undefined
												? `, Port ${original.srcPort} -> ${original.dstPort}`
												: '') +
											(original.seq !== undefined ? `, Seq ${original.seq}` : '')
									}
								]
							: [])
					]
				};
			}
			case 'udp': {
				const { header } = layer.data;
				return {
					title: 'Transport (UDP)',
					rows: [
						{ label: 'Quell-Port', value: header.srcPort },
						{ label: 'Ziel-Port', value: header.dstPort }
					]
				};
			}
			case 'tcp': {
				const { header } = layer.data;
				const flags = (['SYN', 'ACK', 'FIN', 'RST'] as const).filter((f) => header.flags[f]);
				return {
					title: 'Transport (TCP)',
					rows: [
						{ label: 'Quell-Port', value: header.srcPort },
						{ label: 'Ziel-Port', value: header.dstPort },
						{ label: 'Seq.-Nr.', value: header.seqNum },
						{ label: 'Ack.-Nr.', value: header.ackNum },
						{ label: 'Flags', value: flags.length > 0 ? flags.join('+') : '–' }
					]
				};
			}
			case 'application': {
				if (layer.protocol === 'TLS') {
					return { title: 'Verschlüsselung (TLS)', rows: tlsDetailRows(layer.data) };
				}
				if (layer.protocol === 'DNS') {
					const text = JSON.parse(new TextDecoder().decode(layer.data));
					let details = `${text.name} ${text.recordType} IN`;
					if (text.kind === 'query') {
						return {
							title: `Anwendung (${layer.protocol})`,
							rows: [
								{ label: 'Länge', value: `${details.length} Bytes` },
								{ label: `Details`, value: details, block: true }
							]
						};
					} else {
						let details = `${text.name} ${text.recordType} 3600 ${text.address ?? text.nsDomain ?? text.mxDomain} ${text.glueIp ? '\n' + text.nsDomain + ' A 3600 ' + text.glueIp : ''}`;
						return {
							title: `Anwendung (${layer.protocol})`,
							rows: [
								{ label: 'Länge', value: `${details.length} Bytes` },
								{
									label: `Details`,
									value: details,
									block: true
								}
							]
						};
					}
				} else if (layer.protocol === 'DHCP' && decodeDHCPMessage(layer.data)) {
					const m = decodeDHCPMessage(layer.data)!;
					const rows: DetailSection['rows'] = [
						{ label: 'Nachricht', value: `DHCP ${m.op}` },
						{ label: 'Client-MAC', value: m.clientMac }
					];
					if (m.requestedIp) rows.push({ label: 'Gewünschte IP', value: m.requestedIp });
					if (m.yourIp) rows.push({ label: 'Zugewiesene IP', value: m.yourIp });
					if (m.serverIp) rows.push({ label: 'DHCP-Server', value: m.serverIp });
					if (m.netmask) rows.push({ label: 'Netzmaske', value: m.netmask });
					if (m.gateway) rows.push({ label: 'Gateway', value: m.gateway });
					if (m.dns) rows.push({ label: 'DNS-Server', value: m.dns });
					return { title: `Anwendung (${layer.protocol})`, rows };
				} else {
					return {
						title: `Anwendung (${layer.protocol})`,
						rows: [
							{ label: 'Länge', value: `${layer.data.length} Bytes` },
							{ label: 'Inhalt', value: new TextDecoder().decode(layer.data), block: true }
						]
					};
				}
			}
		}
	}

	/** Alle Schichten des Frames von außen nach innen als Detail-Abschnitte. */
	function packetDetails(frame: EthernetFrame): DetailSection[] {
		const sections: DetailSection[] = [];
		let layer: Layer | undefined = { kind: 'ethernet', data: frame };
		while (layer) {
			sections.push(layerDetails(layer));
			layer = describeLayer(layer).inner;
		}
		return sections;
	}

	let selectedPacket = $derived(captureBuffer?.find((p) => p.number === detailsNumber));

	function hostByMac(mac: string): Host | undefined {
		return nodes.find(
			(n) =>
				(n.type === 'notebook' || n.type === 'desktop') && (n as Host).config.macAddress === mac
		) as Host | undefined;
	}

	/**
	 * Spalte (Gerät) eines Endpunkts im Sequenzdiagramm.
	 * - MAC gehört zu einem Host: Spalte = dieser Host (Schlüssel über die MAC). Damit landen auch
	 *   Pakete mit 0.0.0.0 oder an eine (noch) angebotene/abgelehnte DHCP-Adresse bei ihm.
	 * - Sonst (Router, Broadcast): Spalte = IP aus dem Paket, damit weitergeleitete Pakete
	 *   weiterhin den eigentlichen Absender/Empfänger hinter dem Router zeigen.
	 */
	function sequenceEndpoint(ip: string, mac: string): string {
		return hostByMac(mac) ? `mac|${mac}` : ip;
	}

	/** Überschrift einer Spalte: bei Hosts immer die aktuelle IP (live, ändert sich z. B. durch DHCP). */
	function sequenceLabel(device: string): string {
		if (!device.startsWith('mac|')) return device;
		const ip = hostByMac(device.slice(4))?.config.ipAddress;
		return ip && isValidIPv4(ip) ? ip : '0.0.0.0';
	}

	// MAC der belauschten Schnittstelle (Host bzw. Router-Interface)
	let ownMac = $derived.by(() => {
		if (node?.type === 'desktop' || node?.type === 'notebook') {
			return (node as Host).config.macAddress;
		}
		if (node?.type === 'router') {
			return (node as Router).interfaces.find((i) => i.dataLinkLayer.uuid === linkLayerUuid)
				?.networkLayer.config.macAddress;
		}
		return undefined;
	});

	/**
	 * "Fremder" Broadcast: kommt von einem anderen Gerät und wird von diesem Gerät nur verworfen,
	 * z. B. DHCP-Discover/-Request eines anderen Clients. Ein aktiver DHCP-Server verarbeitet
	 * dagegen alle Client-Broadcasts, bei ihm wird nichts ausgeblendet.
	 */
	function isForeignBroadcast(packet: capturedPackage): boolean {
		const { srcMac, dstMac } = packet.frame.header;
		if (dstMac !== 'FF:FF:FF:FF:FF:FF' || srcMac === ownMac) return false;

		const ip = packet.frame.payload as IPPacket;
		if (ip.header.protocol !== 'UDP') return false;
		const datagram = ip.payload as UDPDatagram;
		if (datagram.header.protocol !== 'DHCP') return false;

		const isDhcpServer =
			(node?.type === 'desktop' || node?.type === 'notebook') && (node as Host).dhcp.server.enabled;
		if (isDhcpServer) return false;

		const message = decodeDHCPMessage(datagram.payload);
		return message !== undefined && message.clientMac !== ownMac;
	}

	let sequencePackages = $derived.by(() => {
		if (!captureBuffer) return [];
		return captureBuffer
			.filter((p) => p.frame.header.type === 'IP' && !isForeignBroadcast(p))
			.map((p) => {
				const ip = p.frame.payload as IPPacket;
				return {
					number: p.number, // für die Auswahl per Klick (detailsNumber)
					ip,
					src: sequenceEndpoint(ip.header.srcIp, p.frame.header.srcMac),
					dst: sequenceEndpoint(ip.header.dstIp, p.frame.header.dstMac)
				};
			});
	});

	// Spalte des belauschten Geräts: Host über seine MAC, Router-Schnittstelle über ihre IP
	// (gleiche Schlüssel wie in sequenceEndpoint)
	let ownSequenceDevice = $derived.by(() => {
		if (node?.type === 'desktop' || node?.type === 'notebook') return `mac|${ownMac}`;
		if (node?.type === 'router') {
			return (node as Router).interfaces.find((i) => i.dataLinkLayer.uuid === linkLayerUuid)
				?.networkLayer.config.ipAddress;
		}
		return undefined;
	});

	// Das eigene Gerät steht immer ganz links, die übrigen in der Reihenfolge ihres Auftretens
	let sequenceDeviceList = $derived.by(() => {
		const devices: string[] = ownSequenceDevice ? [ownSequenceDevice] : [];
		for (const { src, dst } of sequencePackages) {
			if (!devices.includes(src)) devices.push(src);
			if (!devices.includes(dst)) devices.push(dst);
		}
		return devices;
	});

	const SequenceMinColWidth = 150; // px; reicht der Platz nicht, wird horizontal gescrollt
	const SequenceMaxColWidth = 200; // px
	const SequencePaddingX = 16; // px: seitliches Padding von .sequence-content (2 × 0.5rem)

	// Breite des sichtbaren Bereichs (ändert sich mit der Fenstergröße)
	let sequenceViewportWidth = $state(0);

	// Spalten teilen sich den Platz, aber jeweils mindestens 150 und höchstens 200 px
	let SequenceColWidth = $derived(
		Math.round(
			Math.min(
				Math.max(
					(sequenceViewportWidth - SequencePaddingX) / Math.max(sequenceDeviceList.length, 1),
					SequenceMinColWidth
				),
				SequenceMaxColWidth
			)
		)
	);

	function sequencePosition(ip: string): number {
		const index = sequenceDeviceList.indexOf(ip);
		if (index === -1) return 0;
		return index * SequenceColWidth + SequenceColWidth / 2;
	}

	const SequenceRowHeight = 32; // px pro Paket
	const SequenceArrowHead = 13; // px Länge der Pfeilspitze
	const SequenceMinTextWidth = 250; // px Mindestbreite der Pfeilbeschriftung
	const SequenceArrowHalfWidth = 7; // px halbe Breite der Pfeilspitze

	/**
	 * Kurzbeschreibung wie im packagePreview: Text der innersten Schicht.
	 * Anwendungsdaten (z. B. HTML) werden auf die erste Zeile gekürzt.
	 */
	function sequenceDescription(ip: IPPacket): { text: string; color: string } {
		let preview = describeLayer({ kind: 'ip', data: ip });
		while (preview.inner) preview = describeLayer(preview.inner);
		let text = (preview.text ?? preview.title).split('\n')[0].trim();
		return { text, color: preview.color };
	}

	// --- Pfeiltasten: vorheriges/nächstes Paket der aktuell sichtbaren Ansicht ---
	// Die Sequenz zeigt nur IP-Pakete, die Tabelle alle -> jeweils die passende Reihenfolge
	let navigableNumbers = $derived(
		snifferView === 'sequence'
			? sequencePackages.map((p) => p.number)
			: (captureBuffer?.map((p) => p.number) ?? [])
	);

	function onSnifferKeyDown(e: KeyboardEvent) {
		if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
		if ((e.target as Element | null)?.closest?.('input, textarea')) return;
		if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		if (navigableNumbers.length === 0) return;
		e.preventDefault(); // sonst scrollt der Container zusätzlich

		const delta = e.key === 'ArrowDown' ? 1 : -1;
		const index = detailsNumber === null ? -1 : navigableNumbers.indexOf(detailsNumber);
		// Nichts (Sichtbares) ausgewählt -> beim ersten bzw. letzten Paket beginnen
		const next =
			index === -1
				? delta > 0
					? 0
					: navigableNumbers.length - 1
				: Math.min(Math.max(index + delta, 0), navigableNumbers.length - 1);
		detailsNumber = navigableNumbers[next];
		tick().then(() => scrollSelectedIntoView());
	}

	/**
	 * Scrollt nur den eigenen Container so, dass das ausgewählte Paket sichtbar ist
	 * (scrollIntoView würde auch die Vorfahren/den Canvas verschieben).
	 * Die sticky Kopfzeile (thead bzw. Geräteliste) wird dabei berücksichtigt.
	 */
	function scrollSelectedIntoView() {
		if (!tableScroll || detailsNumber === null) return;
		const el = tableScroll.querySelector(`[data-number="${detailsNumber}"]`);
		if (!el) return;
		const head = tableScroll.querySelector<HTMLElement>('thead, .sequenceDeviceList');
		const container = tableScroll.getBoundingClientRect();
		const target = el.getBoundingClientRect();
		// Rechtecke sind mit dem Fenster-Zoom skaliert, offsetHeight und scrollTop nicht
		const zoom = cssZoomOf(tableScroll);
		const visibleTop = container.top + (head?.offsetHeight ?? 0) * zoom;
		if (target.top < visibleTop) {
			tableScroll.scrollTop -= (visibleTop - target.top) / zoom;
		} else if (target.bottom > container.bottom) {
			tableScroll.scrollTop += (target.bottom - container.bottom) / zoom;
		}
	}

	let sequenceWidth = $derived(sequenceDeviceList.length * SequenceColWidth);
	let sequenceHeight = $derived(sequencePackages.length * SequenceRowHeight + 8);
</script>

{#snippet packagePreview(layer: Layer)}
	{@const preview = describeLayer(layer)}
	<!-- Jede eingepackte Box liegt um ihren unteren Rahmen + Padding höher. Damit MAC, IP und Port
	     auf einer Linie stehen, bekommt jede Ebene unten genau diesen Versatz pro innerer Box. -->
	{@const nested = nestedLayerCount(layer)}
	<div class="package" style="border-color: {getColorForProtocol(preview.color)};">
		<div
			class="p-header"
			style="background-color: {getColorForProtocol(preview.color)}; {needsDarkText(preview.color)
				? 'color: black !important;'
				: ''}"
		>
			{preview.title}
			{#if preview.endpointType}<span class="p-info">({preview.endpointType})</span>{/if}
		</div>
		<div class="p-body">
			{#if preview.from !== undefined || preview.to !== undefined}
				<div
					class="endpoints"
					class:separated={!preview.inner && preview.text !== undefined}
					style:padding-bottom="calc(0.1rem + {nested} * (var(--p-border) + var(--p-body-pad)))"
				>
					<span>{preview.from ?? '–'}</span>
					<div class="divider"></div>
					<span>{preview.to ?? '–'}</span>
				</div>
			{/if}
			{#if preview.inner}
				{@render packagePreview(preview.inner)}
			{:else if preview.text !== undefined}
				<pre class="p-payload">{preview.text}</pre>
			{/if}
		</div>
	</div>
{/snippet}

<!-- tabindex="-1": per Klick fokussierbar -> empfängt die Pfeiltasten (vorheriges/nächstes Paket) -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="sniffer background" bind:this={snifferEl} tabindex="-1" onkeydown={onSnifferKeyDown}>
	{#if hasTls}
		<!-- Verschlüsselter Verkehr: Schlüssel K nur auf Wunsch eingeben -->
		<div class="tlsBar small">
			<span class="tlsBadge">TLS</span>
			{#if tlsKeys.length === 0 && !keyInputOpen}
				<span class="text-muted">Verschlüsselte Verbindung mitgeschnitten.</span>
			{/if}
			{#each tlsKeys as k (k)}
				<span class="keyChip">
					K = {k}
					<button type="button" aria-label="Schlüssel {k} entfernen" onclick={() => removeKey(k)}
						>×</button
					>
				</span>
			{/each}
			{#if keyInputOpen}
				<form class="d-flex flex-row align-items-center gap-1" onsubmit={addKey}>
					<input
						type="text"
						inputmode="numeric"
						class="form-control form-control-sm keyInput"
						bind:value={keyInput}
						placeholder="K"
						aria-label="Schlüssel K"
						autocomplete="off"
						spellcheck="false"
					/>
					<button class="btn btn-sm btn-primary py-0" type="submit">Entschlüsseln</button>
					<button
						class="btn btn-sm btn-outline-secondary py-0"
						type="button"
						onclick={() => {
							keyInputOpen = false;
							keyError = '';
						}}>Abbrechen</button
					>
				</form>
				{#if keyError}<span class="text-danger">{keyError}</span>{/if}
			{:else}
				<button
					type="button"
					class="btn btn-sm btn-outline-secondary py-0"
					onclick={() => (keyInputOpen = true)}
					>{tlsKeys.length > 0 ? 'Weiteren Schlüssel …' : 'Entschlüsseln …'}</button
				>
			{/if}
		</div>
	{/if}
	{#if snifferView === 'sequence'}
		<!-- Kopfzeile und SVG liegen im selben Scroll-Container -> scrollen gemeinsam nach rechts.
		     tableScroll/onTableScroll wiederverwendet: automatisch mitscrollen nur, wenn man unten ist. -->
		<div
			class="sequence-scroll"
			bind:this={tableScroll}
			{@attach (node) => observeSize(node, () => (sequenceViewportWidth = node.clientWidth))}
			onscroll={onTableScroll}
		>
			<div class="sequence-content">
				<div
					class="sequenceDeviceList"
					style:--seq-cols={sequenceDeviceList.length}
					style:--seq-col-width="{SequenceColWidth}px"
				>
					{#each sequenceDeviceList as device (device)}
						<div>
							<div class="device">
								{sequenceLabel(device)}
							</div>
						</div>
					{/each}
				</div>

				<svg class="sequence-svg" width={sequenceWidth} height={sequenceHeight}>
					<!-- senkrechte Lebenslinien, eine pro Gerät -->
					{#each sequenceDeviceList as device (device)}
						{@const x = sequencePosition(device)}
						<line class="lifeline" x1={x} y1="0" x2={x} y2={sequenceHeight} />
					{/each}

					<!-- ein waagerechter Pfeil pro Paket -->
					{#each sequencePackages as { number, ip, src, dst }, k (number)}
						{@const x1 = sequencePosition(src)}
						{@const x2 = sequencePosition(dst)}
						{@const dir = x2 >= x1 ? 1 : -1}
						{@const top = k * SequenceRowHeight}
						{@const y = top + SequenceRowHeight * 0.72}
						{@const { text, color } = sequenceDescription(ip)}
						{@const stroke = getColorForProtocol(color)}
						{@const textWidth = Math.max(Math.abs(x2 - x1), SequenceMinTextWidth)}
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<g
							data-number={number}
							class="message"
							class:selected={number === detailsNumber}
							onclick={() => (detailsNumber = number)}
						>
							<title>Nr. {number}: {ip.header.srcIp} → {ip.header.dstIp}&#10;{text}</title>
							<!-- unsichtbare Fläche über die ganze Zeile: macht die Zeile anklickbar -->
							<rect class="hit" x="0" y={top} width={sequenceWidth} height={SequenceRowHeight} />
							<!-- Text so breit wie der Pfeil, mindestens aber SequenceMinTextWidth (ragt bei kurzen
							     Pfeilen links/rechts hinaus); zu lang -> mit … gekürzt (voller Text im Tooltip) -->
							<foreignObject
								x={Math.max(0, Math.min((x1 + x2) / 2 - textWidth / 2, sequenceWidth - textWidth))}
								y={top}
								width={textWidth}
								height={y - top - 3}
							>
								<div class="message-text"><span>{text}</span></div>
							</foreignObject>
							<line
								{x1}
								y1={y}
								x2={x2 - dir * SequenceArrowHead}
								y2={y}
								{stroke}
								stroke-width="2"
							/>
							<polygon
								points="{x2},{y} {x2 - dir * SequenceArrowHead},{y - SequenceArrowHalfWidth} {x2 -
									dir * SequenceArrowHead},{y + SequenceArrowHalfWidth}"
								fill={stroke}
							/>
						</g>
					{/each}
				</svg>
			</div>
		</div>
	{:else if snifferView === 'table'}
		<div class="table-scroll" bind:this={tableScroll} onscroll={onTableScroll}>
			<table class="table table-sm table-hover">
				<thead>
					<tr>
						<th>Nr.</th>
						<th>Zeit</th>
						<th>Quelle</th>
						<th>Ziel</th>
						<th>Protokoll</th>
						<th>Schicht</th>
						<th>Bemerkungen / Details</th>
					</tr>
				</thead>
				<tbody>
					{#each captureBuffer as packet (packet.number)}
						{@const { number, time, srcIp, dstIp, protocol, layer, detail, protocolColor } =
							spyPacket(packet)}
						<tr
							style="background-color: {getColorForProtocol(protocolColor)}70; {needsDarkText(
								protocolColor
							)
								? 'color: black !important;'
								: ''}"
							data-number={number}
							class:selected={number === detailsNumber}
							onclick={() => (detailsNumber = number)}
						>
							<td>{number}</td>
							<td>{time}</td>
							<td>{srcIp}</td>
							<td>{dstIp}</td>
							<td>{protocol}</td>
							<td>{layer}</td>
							<td>{detail}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="details-handle"
		onpointerdown={startResize}
		onpointermove={doResize}
		onpointerup={stopResize}
	></div>

	<!-- Vorschau + Details bilden gemeinsam den in der Höhe veränderbaren Bereich unter dem Griff -->
	<div class="lower" style="height: {detailsHeight}px;" bind:this={lowerEl}>
		{#if selectedPacket}
			<div
				class="packagePreview"
				style:width={previewWidth !== null ? `${previewWidth}px` : undefined}
				style:max-width={previewWidth !== null ? 'none' : undefined}
			>
				{@render packagePreview({ kind: 'ethernet', data: selectedPacket.frame })}
			</div>

			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="preview-handle"
				onpointerdown={startPreviewResize}
				onpointermove={doPreviewResize}
				onpointerup={stopPreviewResize}
				onpointercancel={stopPreviewResize}
			></div>
		{/if}

		<div class="details">
			{#if selectedPacket}
				Nr.: {selectedPacket.number} / Zeit: {new Date(selectedPacket.time).toLocaleTimeString()}

				<!-- Ein flaches Grid mit zwei Spalten (Bezeichnung | Wert) -> alle Werte stehen in einer Flucht -->
				<div class="details-grid">
					{#each packetDetails(selectedPacket.frame) as section (section.title)}
						<div class="section-title">{section.title}:</div>
						{#each section.rows as row, i (i)}
							{#if row.divider}
								<div class="row-divider"></div>
							{/if}
							<div class="row-label">{row.label}:</div>
							{#if row.block}
								<pre class="p-payload row-value">{row.value}</pre>
							{:else}
								<div class="row-value">{row.value}</div>
							{/if}
						{/each}
					{/each}
				</div>
			{/if}
		</div>
	</div>
</div>

<style>
	.sequence-scroll {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}

	/* Seitlicher Abstand für Kopfzeile und SVG gemeinsam -> beide starten bei derselben x-Position */
	.sequence-content {
		width: max-content;
		padding-inline: 0.5rem;
	}

	.sequenceDeviceList {
		display: grid;
		grid-template-columns: repeat(var(--seq-cols), var(--seq-col-width));
		padding-block: 0.25rem;
		position: sticky;
		top: 0;
		z-index: 1;
		background-color: var(--bs-body-bg);
	}

	/* Gerät mittig über seiner Lebenslinie */
	.sequenceDeviceList > div {
		display: flex;
		justify-content: center;
	}

	.sequence-svg {
		display: block;
		color: inherit;
		font-size: 0.8rem;
	}

	.lifeline {
		stroke: #888;
		stroke-width: 1;
		stroke-dasharray: 4 4;
	}

	.message {
		cursor: pointer;
	}

	.message-text {
		height: 100%;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		padding: 0 2px;
		line-height: 1.2;
	}

	.message-text > span {
		max-width: 100%;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.message .hit {
		fill: transparent;
	}

	.message:hover .hit {
		fill: rgba(128, 128, 128, 0.15);
	}

	.message.selected .hit {
		fill: rgba(74, 89, 226, 0.3);
	}

	.device {
		background-color: #4a59e2;
		width: fit-content;
		border-radius: 4px;
		padding: 0rem 0.4rem;
		color: white;
	}

	.sniffer:focus {
		outline: none;
	}

	.sniffer {
		display: flex;
		flex-direction: column;
		height: 100%;
	}

	.tlsBar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		padding: 0.25rem 0.5rem;
		border-bottom: 1px solid #45475a;
		flex-shrink: 0;
	}

	.tlsBadge {
		background-color: #00838f;
		color: white;
		border-radius: 0.25rem;
		padding: 0 0.35rem;
		font-weight: bold;
	}

	.keyChip {
		border: 1px solid #00838f;
		border-radius: 1rem;
		padding: 0 0.2rem 0 0.5rem;
	}

	.keyChip button {
		border: none;
		background: transparent;
		color: rgb(255, 54, 54);
		padding: 0 0.25rem;
		border-radius: 50%;
		height: 1.2rem;
		width: 1.2rem;
		line-height: 1.2rem;
	}

	.keyChip button:hover {
		color: rgb(255, 255, 255);
		background-color: rgb(255, 54, 54);
	}

	.keyInput {
		width: 4.5rem;
		padding-block: 0;
	}

	.table-scroll {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}

	.lower {
		flex: none;
		display: flex;
		flex-direction: row;
		min-height: 0;
	}

	.details {
		font-size: 0.9rem;
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow: auto;
		padding: 0.25rem 0.5rem;
		user-select: text;
	}

	.details-grid {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		column-gap: 0.75rem;
		margin-top: 0.25rem;
	}

	.section-title {
		grid-column: 1 / -1;
		font-weight: bold;
	}

	.row-label {
		grid-column: 1;
		padding-left: 1rem;
	}

	.row-divider {
		grid-column: 1 / -1;
		margin: 0.2rem 0 0.2rem 1rem;
		border-top: 1px dashed #6c7086;
	}

	.row-value {
		grid-column: 2;
		min-width: 0;
		margin: 0;
		overflow-wrap: anywhere;
	}

	.details-handle {
		flex: none;
		height: 6px;
		background: #45475a;
		cursor: row-resize;
		touch-action: none;
	}

	th,
	td {
		font-size: 0.85rem;
		padding: 0.1rem 0.1rem;
	}

	th {
		border-right: 1px solid #bec3c7c7;
	}

	tr {
		color: white;
	}

	tr.selected {
		outline: 3px solid rgb(0, 102, 255);
	}

	td {
		background-color: inherit;
		text-wrap: nowrap;
		border-right: 1px solid #dee2e659;
		color: inherit;
		cursor: pointer;
	}

	table {
		background-color: white;
		width: 100%;
		min-width: max-content;
	}

	/* 1% + nowrap: Spalte schrumpft auf Inhaltsbreite, die letzte nimmt den Rest */
	th:not(:last-child),
	td:not(:last-child) {
		width: 1%;
		white-space: nowrap;
	}
	.packagePreview {
		flex: none;
		overflow: auto;
		padding: 0.25rem 0.5rem;
		font-size: 0.85rem;
		max-width: 70%;
		/* Werte werden auch für die Ausrichtung der Endpunkte verwendet */
		--p-border: 3px;
		--p-body-pad: 0.2rem;
		user-select: text;
	}

	.preview-handle {
		flex: none;
		width: 6px;
		background: #45475a;
		cursor: col-resize;
		touch-action: none;
	}

	.package {
		border: var(--p-border) solid;
		border-radius: 4px;
		background-color: #ffffff;
		color: #11111b;
	}

	.p-header {
		color: #fff;
		font-weight: bold;
		padding: 0 0.4rem;
	}

	.p-info {
		font-weight: normal;
		margin-left: 0.5rem;
	}

	.p-body {
		display: flex;
		flex-direction: row;
		padding: var(--p-body-pad) 0.1rem;
	}

	.endpoints {
		display: flex;
		justify-content: end;
		flex-direction: column;
		padding: 0.1rem 0rem;
	}

	/* Innerste Schicht mit Ports und eigenem Text (z. B. TCP ohne Nutzdaten): Trennlinie zum Text */
	.endpoints.separated {
		border-right: 1px solid #45475a;
		margin-right: 0.25rem;
	}

	.endpoints .divider {
		border-bottom: 1px solid #45475a;
	}

	.endpoints span {
		margin: 0 0.25rem;
		text-align: center;
	}

	.p-payload {
		margin: 0;
		max-height: 4rem;
		max-width: 15rem;
		overflow: auto;
		white-space: pre-wrap;
		word-break: break-all;
		word-wrap: anywhere;
		font-size: 0.8rem;
		align-self: center;
	}

	.details .p-payload {
		padding: 0.25rem;
		border-radius: 4px;
		background-color: #353535;
	}

	:global([data-bs-theme='light']) .details .p-payload {
		background-color: #dddddd;
	}
</style>
