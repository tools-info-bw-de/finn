import type { Host } from '$lib/engine/Host.svelte';
import type { Router } from '$lib/engine/Router.svelte';
import type { WindowData } from '$lib/engine/types';
import { nodes } from '$lib/states/nodes.svelte';
import { CA_WINDOW_ID } from '$lib/states/certificateAuthority.svelte';
import { CA_NAME } from '$lib/engine/tls';

/** IP-Adresse der beobachteten Schnittstelle eines Sniffer-Fensters. */
export function sniffedIp(win: Pick<WindowData, 'nodeUuid' | 'sniffedNode'>): string | undefined {
	const node = nodes.find((n) => n.uuid === win.sniffedNode);
	if (node?.type === 'router') {
		return (node as Router).interfaces.find((i) => i.dataLinkLayer.uuid === win.nodeUuid)?.config
			.ipAddress;
	}
	return (node as Host | undefined)?.config.ipAddress;
}

/** Titel eines Fensters als Text (Titelleiste bzw. Titel des herausgelösten Browserfensters). */
export function windowTitle(
	win: Pick<WindowData, 'nodeUuid' | 'isSniffer' | 'sniffedNode'>
): string {
	if (win.isSniffer) {
		const node = nodes.find((n) => n.uuid === win.sniffedNode);
		return `Datenaustausch: ${node?.name ?? ''} (${sniffedIp(win) ?? ''})`;
	}
	if (win.nodeUuid === CA_WINDOW_ID) return `Zertifizierungsstelle: ${CA_NAME}`;
	const node = nodes.find((n) => n.uuid === win.nodeUuid);
	if (!node) return 'Unknown Node';
	if (node.type === 'notebook' || node.type === 'desktop') {
		return `${node.name} (${(node as Host).config.ipAddress})`;
	} else if (node.type === 'switch') {
		return `${node.name} (Switch SAT Tabelle)`;
	}
	return node.name;
}
