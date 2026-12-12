import type { NetworkNode, WindowData } from '$lib/engine/types';

export const nodes = $state<NetworkNode[]>([]);

export const editNode = $state<{ uuid: string }>({ uuid: '' });
export const nodeToSniff = $state<{ nodeUuid: string; dataLinkLayerUuid: string }>({
	nodeUuid: '',
	dataLinkLayerUuid: ''
});

export const nodeSpawn = $state<{ x: number; y: number }>({ x: 0, y: 0 });

/** Zufälliger Versatz in [-range, range] (ganze Pixel), damit Neues nicht exakt aufeinander liegt. */
export function jitter(range: number): number {
	return Math.round((Math.random() * 2 - 1) * range);
}

/** Startposition für einen neuen Knoten: nodeSpawn, leicht zufällig versetzt. */
export function spawnPosition(): { x: number; y: number } {
	return { x: nodeSpawn.x + jitter(30), y: nodeSpawn.y + jitter(30) };
}

export const windows = $state<WindowData[]>([]);

/**
 * Wird bei jedem Fokussieren eines Fensters (Klick ins Fenster, Klick auf den Knoten) hochgezählt,
 * damit der Fensterinhalt reagieren kann (z. B. Terminal setzt den Cursor-Fokus).
 */
export const windowFocus = $state<{ nodeUuid: string; count: number }>({ nodeUuid: '', count: 0 });
