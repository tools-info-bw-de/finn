import { SwitchPort } from './SwitchPort';
import type { ARPPacket, EthernetFrame, NetworkNode } from './types';
import { Cable } from './Cable.svelte';
import { SimulationEventBus } from './SimulationEventBus';
import { spawnPosition } from '$lib/states/nodes.svelte';

export interface MacTableEntry {
	mac: string;
	port: number;
	updatedAt: number; // Timestamp of the last update
}

export class SwitchWifi implements NetworkNode {
	public uuid: string = crypto.randomUUID();
	public type: 'switch';
	public name = $state<string>('');
	private portCounter: number = 0; // Counter to assign unique port numbers
	public x = $state<number>(0);
	public y = $state<number>(0);

	public ports = $state<SwitchPort[]>([]);
	public macTable = $state<Record<string, MacTableEntry>>({}); // Maps MAC addresses to MacTableEntry

	constructor(name: string) {
		this.name = name;
		this.type = 'switch';
		const spawn = spawnPosition();
		this.x = spawn.x;
		this.y = spawn.y;
	}

	// Method to add a port to the switch
	public getPort(): SwitchPort {
		const port = new SwitchPort(this.portCounter++, this);
		this.ports.push(port);
		return port;
	}

	public removeCable(cable: Cable): void {
		const portToRemove = this.ports.find((port) => port.cable?.uuid === cable.uuid);
		if (!portToRemove) {
			return;
		}
		const portNumberToRemove: number = portToRemove.portNumber;

		portToRemove.cable = undefined; // Remove the cable reference from the port

		this.macTable = Object.fromEntries(
			// eslint-disable-next-line @typescript-eslint/no-unused-vars
			Object.entries(this.macTable).filter(([_, entry]) => entry.port !== portNumberToRemove)
		);
		this.ports = this.ports.filter((port) => port.cable?.uuid !== cable.uuid);
	}

	public receive(portNumber: number, frame: EthernetFrame): void {
		// Update MAC table with the source MAC address
		this.macTable[frame.header.srcMac] = {
			mac: frame.header.srcMac,
			port: portNumber,
			updatedAt: Date.now()
		};

		// Forward
		const isBroadcast = frame.header.dstMac === 'FF:FF:FF:FF:FF:FF';
		const destinationEntry = this.macTable[frame.header.dstMac];

		// ARP-Requests werden immer per Broadcast verschickt und können hier auf mehrere Ports aufgesplittet werden
		const arpRequestUuid =
			frame.header.type === 'ARP' && (frame.payload as ARPPacket).type === 'request'
				? (frame.payload as ARPPacket).uuid
				: undefined;

		if (isBroadcast || !destinationEntry) {
			// Broadcast or unknown destination: send to all ports except the source port
			const targetPorts = this.ports.filter((port) => port.portNumber !== portNumber);

			if (arpRequestUuid) {
				// Erst die neuen Kopien registrieren, dann die eingehende Kopie als aufgelöst melden
				SimulationEventBus.getInstance().registerBranch(arpRequestUuid, targetPorts.length);
				SimulationEventBus.getInstance().resolveBranch(arpRequestUuid);
			}

			targetPorts.forEach((port) => port.send(frame));
		} else {
			// Known destination: send only to the specific port

			if (destinationEntry.port === portNumber) {
				// The frame is coming from the same port as the destination, so we don't forward it.
				return;
			}

			const destinationPort = this.ports.find((p) => p.portNumber === destinationEntry.port);
			if (destinationPort) {
				destinationPort.send(frame);
			}
		}
	}
}
