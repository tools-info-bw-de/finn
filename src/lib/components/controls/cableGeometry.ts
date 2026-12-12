/** Größe eines Knotens auf dem Canvas (Icon 64 × 64 px). */
export const NODE_SIZE = 64;

/** Kabel als quadratische Bézierkurve zwischen zwei Knotenmittelpunkten (SVG-Pfad). */
export function getCablePath(x1: number, y1: number, x2: number, y2: number): string {
	if ((x1 < x2 && y1 < y2) || (x1 > x2 && y1 > y2)) {
		// Diagonal von links oben nach rechts unten oder umgekehrt
		const qx = Math.min(x1, x2) + Math.abs(x2 - x1) * 0.75;
		const qy = Math.min(y1, y2) + Math.abs(y2 - y1) * 0.25;
		return `M ${x1} ${y1} Q ${qx} ${qy},  ${x2} ${y2}`;
	} else {
		// Diagonal von links unten nach rechts oben oder umgekehrt
		const qx = Math.min(x1, x2) + Math.abs(x2 - x1) * 0.25;
		const qy = Math.min(y1, y2) + Math.abs(y2 - y1) * 0.25;
		return `M ${x1} ${y1} Q ${qx} ${qy},  ${x2} ${y2}`;
	}
}
