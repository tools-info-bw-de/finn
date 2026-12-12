import type { Attachment } from 'svelte/attachments';

/** Zoomstufen eines Fensterinhalts (wie beim Browser-Zoom). */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

// Mausrad: eine Raste ≈ 100. Touchpads (Pinch-Geste = Strg+Rad) liefern viele kleine Werte,
// die gesammelt werden, damit nicht jedes Ereignis eine ganze Stufe springt.
const WHEEL_THRESHOLD = 50;

/** Nächste Zoomstufe in Richtung `direction` (+1 größer, −1 kleiner). */
export function nextZoom(zoom: number, direction: 1 | -1): number {
	if (direction > 0) return ZOOM_STEPS.find((step) => step > zoom + 0.001) ?? zoom;
	return ZOOM_STEPS.findLast((step) => step < zoom - 0.001) ?? zoom;
}

/**
 * Strg+Mausrad über dem Element zoomt dessen Inhalt statt der ganzen Seite.
 * Der Listener ist bewusst nicht passiv, damit der Browser-Zoom verhindert werden kann, und
 * lauscht in der Capture-Phase: Inhalte wie das Terminal (xterm) sollen Strg+Rad nicht selbst
 * verarbeiten (scrollen) oder abfangen.
 */
export function ctrlWheelZoom(get: () => number, set: (zoom: number) => void): Attachment<Element> {
	return (element) => {
		let accumulated = 0;
		const onWheel = (event: Event) => {
			const wheel = event as WheelEvent;
			if (!wheel.ctrlKey) return;
			wheel.preventDefault();
			wheel.stopPropagation();
			// Zeilen-/Seitenmodus (z. B. Firefox) grob in Pixel umrechnen
			const factor = wheel.deltaMode === 1 ? 40 : wheel.deltaMode === 2 ? 800 : 1;
			accumulated += wheel.deltaY * factor;
			if (Math.abs(accumulated) < WHEEL_THRESHOLD) return;
			set(nextZoom(get(), accumulated < 0 ? 1 : -1));
			accumulated = 0;
		};
		element.addEventListener('wheel', onWheel, { passive: false, capture: true });
		return () => element.removeEventListener('wheel', onWheel, { capture: true });
	};
}

/**
 * Wirksamer CSS-Zoom eines Elements (inkl. Zoom der Vorfahren). Bildschirmkoordinaten
 * (clientX, getBoundingClientRect) sind damit skaliert, CSS-Größen und scrollTop nicht:
 * Abstände aus Mauskoordinaten müssen vor der Verwendung als CSS-Größe durch diesen Wert geteilt werden.
 */
export function cssZoomOf(element: Element): number {
	return (element as Element & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
}
