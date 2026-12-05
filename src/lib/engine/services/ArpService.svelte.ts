import type { DataLinkLayer } from '../DataLinkLayer.svelte';
import type { ARPPacket, IPPacket } from '../types';
import { SvelteMap } from 'svelte/reactivity';
import { NetworkConfig } from '../NetworkConfig.svelte';
import { SimulationEventBus } from '../SimulationEventBus';

// ARP-Services für ein Gerät inkl. ARP-Cache und Warteschlange für ausstehende IP-Pakete, die auf die Auflösung warten

interface PendingArpEntry {
	uuid: string;
	packets: { packet: IPPacket; onTimeout?: (ipPacket: IPPacket) => void }[];
}

export class ArpService {
	private config: NetworkConfig;
	public dataLink: DataLinkLayer;

	public table = $state<Record<string, string>>({}); // Maps IP addresses to MAC addresses
	private pendingQueue: Map<string, PendingArpEntry> = new SvelteMap(); // Maps IP addresses to ausstehende Anfragen
	// Laufende Adressprüfungen (ARP-Probe, z. B. nach DHCP): geprüfte IP -> Kennung + Ergebnis-Callback
	private probes = new SvelteMap<string, { uuid: string; onResult: (inUse: boolean) => void }>();

	constructor(config: NetworkConfig, dataLink: DataLinkLayer) {
		this.config = config;
		this.dataLink = dataLink;
	}

	public emptyTable(): void {
		for (const entry of this.pendingQueue.values()) {
			SimulationEventBus.getInstance().offExtinct(entry.uuid);
			SimulationEventBus.getInstance().clearBranch(entry.uuid);
		}
		for (const probe of this.probes.values()) {
			SimulationEventBus.getInstance().offExtinct(probe.uuid);
			SimulationEventBus.getInstance().clearBranch(probe.uuid);
		}
		this.table = {};
		this.pendingQueue = new SvelteMap();
		this.probes.clear();
	}

	/**
	 * ARP-Probe: Fragt (mit Absender-IP 0.0.0.0), ob ein anderes Gerät die IP bereits nutzt.
	 * onResult(true) bei einer Antwort, onResult(false), wenn alle Kopien der Anfrage unbeantwortet enden.
	 */
	public probe(ip: string, onResult: (inUse: boolean) => void): void {
		const uuid = crypto.randomUUID();
		this.probes.set(ip, { uuid, onResult });

		const eventBus = SimulationEventBus.getInstance();
		eventBus.registerBranch(uuid, 1);
		eventBus.onExtinct(uuid, () => {
			if (this.probes.get(ip)?.uuid !== uuid) return;
			this.probes.delete(ip);
			onResult(false);
		});

		const request: ARPPacket = {
			type: 'request',
			senderIP: '0.0.0.0',
			senderMac: this.config.macAddress,
			targetIP: ip,
			uuid
		};
		this.dataLink.send(request, 'FF:FF:FF:FF:FF:FF', 'ARP');
	}

	public resolve(
		dstIp: string,
		ipPacket: IPPacket,
		onResolved: (mac: string) => void,
		onTimeout?: (ipPacket: IPPacket) => void
	): void {
		const cachedMac = this.table[dstIp];
		if (cachedMac) {
			onResolved(cachedMac);
			return;
		}

		// Not in cache
		// check if there's already a pending request for this IP
		if (this.pendingQueue.has(dstIp)) {
			this.pendingQueue.get(dstIp)!.packets.push({ packet: ipPacket, onTimeout });
			return;
		}

		const uuid = crypto.randomUUID();
		this.pendingQueue.set(dstIp, { uuid, packets: [{ packet: ipPacket, onTimeout }] });
		this.sendRequest(dstIp, uuid);
	}

	public handlePacket(
		arpPacket: ARPPacket,
		onPacketReadyToDeliver: (pendingPacket: IPPacket, mac: string) => void
	): void {
		// Update ARP table with the sender's MAC address (nicht bei einer Probe ohne eigene Adresse)
		if (arpPacket.senderIP !== '0.0.0.0') this.table[arpPacket.senderIP] = arpPacket.senderMac;

		// Antwort auf eine eigene ARP-Probe -> die geprüfte Adresse ist bereits vergeben
		const probe =
			arpPacket.type === 'reply' && arpPacket.targetMac === this.config.macAddress
				? this.probes.get(arpPacket.senderIP)
				: undefined;
		if (probe) {
			const eventBus = SimulationEventBus.getInstance();
			eventBus.suppressBranchExtinction(probe.uuid);
			eventBus.offExtinct(probe.uuid);
			this.probes.delete(arpPacket.senderIP);
			probe.onResult(true);
			return;
		}

		// answer request
		if (arpPacket.type === 'request') {
			const isForMe = arpPacket.targetIP === this.config.ipAddress;

			if (isForMe) {
				const arpReply: ARPPacket = {
					type: 'reply',
					senderIP: this.config.ipAddress,
					senderMac: this.config.macAddress,
					targetIP: arpPacket.senderIP,
					targetMac: arpPacket.senderMac
				};
				this.dataLink.send(arpReply, arpPacket.senderMac, 'ARP');
			}

			if (arpPacket.uuid) {
				if (isForMe) {
					// Diese Kopie war erfolgreich; übrige Kopien dürfen keinen Timeout mehr auslösen.
					const eventBus = SimulationEventBus.getInstance();
					eventBus.suppressBranchExtinction(arpPacket.uuid);
					eventBus.resolveBranch(arpPacket.uuid);
				} else {
					// Diese Anfrage-Kopie endet hier (kein Weiterleiten durch ARP-Services möglich)
					SimulationEventBus.getInstance().resolveBranch(arpPacket.uuid);
				}
			}
		}

		// otherwise it's a reply, so we can send any queued packets
		if (arpPacket.type === 'reply' && arpPacket.targetIP === this.config.ipAddress) {
			const entry = this.pendingQueue.get(arpPacket.senderIP);
			if (entry) {
				const eventBus = SimulationEventBus.getInstance();
				eventBus.suppressBranchExtinction(entry.uuid);
				eventBus.offExtinct(entry.uuid);
				this.pendingQueue.delete(arpPacket.senderIP);
				for (const pendingPacket of entry.packets) {
					onPacketReadyToDeliver(pendingPacket.packet, arpPacket.senderMac);
				}
			}
		}
	}

	private sendRequest(targetIp: string, uuid: string): void {
		const arpRequest: ARPPacket = {
			type: 'request',
			senderIP: this.config.ipAddress,
			senderMac: this.config.macAddress,
			targetIP: targetIp,
			uuid
		};

		// Startet mit einer lebenden Kopie; der Switch erhöht/verringert die Zahl beim Aufsplitten
		SimulationEventBus.getInstance().registerBranch(uuid, 1);
		SimulationEventBus.getInstance().onExtinct(uuid, () => this.handleTimeout(targetIp));

		this.dataLink.send(arpRequest, 'FF:FF:FF:FF:FF:FF', 'ARP'); // Broadcast MAC address
	}

	// Wird aufgerufen, wenn alle Kopien der Anfrage verworfen wurden, ohne dass eine Antwort kam
	private handleTimeout(targetIp: string): void {
		const entry = this.pendingQueue.get(targetIp);
		if (!entry) return;
		this.pendingQueue.delete(targetIp);
		entry.packets.forEach(({ packet, onTimeout }) => onTimeout?.(packet));
	}
}
