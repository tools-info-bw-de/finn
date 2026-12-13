import { nodes } from '$lib/states/nodes.svelte';
import { cables } from '$lib/states/cables.svelte';
import type { Host } from '$lib/engine/Host.svelte';
import notebook from '$lib/assets/laptop.png';
import desktop from '$lib/assets/desktop.png';
import switchWifi from '$lib/assets/switch-wifi.png';
import router from '$lib/assets/router.png';
import { getCablePath, NODE_SIZE } from '../cableGeometry';
import { badgeColor, getServiceBadges, type ServiceBadge } from '../serviceBadges';

export interface ScreenshotOptions {
	/** Rand um das Netz in Canvas-Pixeln */
	margin: number;
	theme: 'light' | 'dark';
	dots: boolean;
	names: boolean;
	ips: boolean;
	services: boolean;
	/** Pixel pro Canvas-Pixel (2 = doppelte Auflösung für gestochen scharfe Bilder) */
	scale: number;
	/** Farbschema der Dienst-Badges (Entwurf: neutral, Simulation: grün/rot) */
	mode: 'edit' | 'play';
}

// Maße und Farben wie auf dem Canvas (NetworkCanvas.svelte / ServersOnHost.svelte)
const COLORS = {
	dark: { background: '#161622', dot: '#353749', text: '#cdd6f4' },
	light: { background: '#ffffff', dot: '#999999', text: '#353535' }
};
const CABLE_COLOR = '#89b4fa';
const CABLE_WIDTH = 3;
const GRID = 24; // Abstand der Hintergrundpunkte
const IMAGE_TOP = 2; // Icon sitzt unter dem 2-px-Rahmen des Knotens
const LABEL_FONT_SIZE = 16;
const LABEL_LINE_HEIGHT = 24;
const LABEL_MAX_WIDTH = NODE_SIZE - 4; // Innenbreite des Knotens: längere Beschriftungen brechen um
const BADGE_FONT_SIZE = 9.6;
const BADGE_PADDING_X = 6.24;
const BADGE_HEIGHT = 16.32;
const BADGE_GAP = 4;
const BADGE_RADIUS = 6;
const BADGE_RIGHT = NODE_SIZE - 2; // rechter Rand der Badge-Spalte (Innenkante des Rahmens)

const IMAGES: Record<string, string> = {
	notebook,
	desktop,
	switch: switchWifi,
	router
};

const imageCache = new Map<string, Promise<HTMLImageElement>>();

function loadImage(src: string): Promise<HTMLImageElement> {
	let promise = imageCache.get(src);
	if (!promise) {
		promise = new Promise((resolve, reject) => {
			const img = new Image();
			img.onload = () => resolve(img);
			img.onerror = () => reject(new Error(`Bild ${src} konnte nicht geladen werden.`));
			img.src = src;
		});
		imageCache.set(src, promise);
	}
	return promise;
}

interface NodeDrawing {
	x: number;
	y: number;
	image: string;
	/** Beschriftungen (Name, IP), jeweils in Zeilen umbrochen */
	labels: string[][];
	badges: ServiceBadge[];
}

/**
 * Bricht eine Beschriftung wie der Browser im Knoten um: nach Bindestrichen und an Leerzeichen,
 * sobald die Zeile breiter als der Knoten wird. Einzelne zu lange Wörter ragen über den Rand.
 */
function wrapLabel(ctx: CanvasRenderingContext2D, text: string): string[] {
	const pieces: { text: string; space: boolean }[] = [];
	text
		.trim()
		.split(/\s+/)
		.forEach((word) =>
			word
				.split(/(?<=-)/)
				.forEach((part, i) => pieces.push({ text: part, space: i === 0 && pieces.length > 0 }))
		);
	const lines: string[] = [];
	let line = '';
	for (const piece of pieces) {
		const candidate = line + (piece.space ? ' ' : '') + piece.text;
		if (line && ctx.measureText(candidate).width > LABEL_MAX_WIDTH) {
			lines.push(line);
			line = piece.text;
		} else {
			line = candidate;
		}
	}
	if (line) lines.push(line);
	return lines;
}

function blockWidth(ctx: CanvasRenderingContext2D, lines: string[]): number {
	return Math.max(...lines.map((line) => ctx.measureText(line).width));
}

function fontFamily(): string {
	return getComputedStyle(document.body).fontFamily || 'sans-serif';
}

/** Zeichnet das ganze Netz (alle Knoten und Kabel) in ein neues Canvas. */
export async function renderNetwork(options: ScreenshotOptions): Promise<HTMLCanvasElement> {
	const family = fontFamily();
	const labelFont = `${LABEL_FONT_SIZE}px ${family}`;
	const badgeFont = `700 ${BADGE_FONT_SIZE}px ${family}`;
	const measure = document.createElement('canvas').getContext('2d')!;
	measure.font = labelFont;

	const drawings: NodeDrawing[] = nodes.map((node) => {
		const isHost = node.type === 'notebook' || node.type === 'desktop';
		const labels: string[][] = [];
		// Leere Beschriftungen nehmen auf dem Canvas keinen Platz ein
		if (options.names && node.name) labels.push(wrapLabel(measure, node.name));
		if (options.ips && isHost && (node as Host).config.ipAddress)
			labels.push(wrapLabel(measure, (node as Host).config.ipAddress));
		return {
			x: node.x,
			y: node.y,
			image: IMAGES[node.type] ?? '',
			labels,
			badges: options.services && isHost ? getServiceBadges(node as Host) : []
		};
	});

	// Begrenzungsrahmen aller Knoten inklusive Beschriftung (Kabel liegen immer dazwischen)
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const d of drawings) {
		const center = d.x + NODE_SIZE / 2;
		let left = d.x;
		let right = d.x + NODE_SIZE;
		for (const lines of d.labels) {
			const half = blockWidth(measure, lines) / 2;
			left = Math.min(left, center - half);
			right = Math.max(right, center + half);
		}
		minX = Math.min(minX, left);
		maxX = Math.max(maxX, right);
		minY = Math.min(minY, d.y);
		maxY = Math.max(maxY, d.y + IMAGE_TOP + NODE_SIZE + d.labels.flat().length * LABEL_LINE_HEIGHT);
	}

	const originX = Math.floor(minX - options.margin);
	const originY = Math.floor(minY - options.margin);
	const width = Math.ceil(maxX + options.margin) - originX;
	const height = Math.ceil(maxY + options.margin) - originY;

	const canvas = document.createElement('canvas');
	canvas.width = Math.round(width * options.scale);
	canvas.height = Math.round(height * options.scale);
	const ctx = canvas.getContext('2d')!;
	ctx.scale(options.scale, options.scale);
	ctx.translate(-originX, -originY);

	const colors = COLORS[options.theme];
	ctx.fillStyle = colors.background;
	ctx.fillRect(originX, originY, width, height);

	if (options.dots) {
		// Punkte sitzen wie auf dem Canvas in der Mitte jeder 24-px-Kachel (Weltkoordinaten)
		ctx.fillStyle = colors.dot;
		const startX = Math.floor(originX / GRID) * GRID + GRID / 2;
		const startY = Math.floor(originY / GRID) * GRID + GRID / 2;
		for (let y = startY; y < originY + height + GRID; y += GRID) {
			for (let x = startX; x < originX + width + GRID; x += GRID) {
				ctx.beginPath();
				ctx.arc(x, y, 1, 0, Math.PI * 2);
				ctx.fill();
			}
		}
	}

	// Kabel unter den Knoten
	ctx.strokeStyle = CABLE_COLOR;
	ctx.lineWidth = CABLE_WIDTH;
	const byUuid = new Map(nodes.map((n) => [n.uuid, n]));
	for (const c of cables) {
		const from = byUuid.get(c.from);
		const to = byUuid.get(c.to);
		if (!from || !to) continue;
		const half = NODE_SIZE / 2;
		ctx.stroke(new Path2D(getCablePath(from.x + half, from.y + half, to.x + half, to.y + half)));
	}

	const images = new Map<string, HTMLImageElement>();
	await Promise.all(
		[...new Set(drawings.map((d) => d.image).filter(Boolean))].map(async (src) =>
			images.set(src, await loadImage(src))
		)
	);

	for (const d of drawings) {
		const image = images.get(d.image);
		if (image) ctx.drawImage(image, d.x, d.y + IMAGE_TOP, NODE_SIZE, NODE_SIZE);

		ctx.font = labelFont;
		ctx.fillStyle = colors.text;
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		// Wie auf dem Canvas: jede Beschriftung als zentrierter Block, ihre Zeilen darin linksbündig
		let lineTop = d.y + IMAGE_TOP + NODE_SIZE;
		for (const lines of d.labels) {
			const left = d.x + NODE_SIZE / 2 - blockWidth(ctx, lines) / 2;
			for (const line of lines) {
				ctx.fillText(line, left, lineTop + LABEL_LINE_HEIGHT / 2);
				lineTop += LABEL_LINE_HEIGHT;
			}
		}

		drawBadges(ctx, d, badgeFont, options.mode);
	}

	return canvas;
}

/** Dienst-Badges rechts oben am Knoten, untereinander und linksbündig in einer Spalte. */
function drawBadges(
	ctx: CanvasRenderingContext2D,
	d: NodeDrawing,
	font: string,
	mode: 'edit' | 'play'
): void {
	if (d.badges.length === 0) return;
	ctx.font = font;
	const widths = d.badges.map((b) => ctx.measureText(b.label).width + 2 * BADGE_PADDING_X);
	const left = d.x + BADGE_RIGHT - Math.max(...widths);
	d.badges.forEach((badge, i) => {
		const top = d.y + IMAGE_TOP + i * (BADGE_HEIGHT + BADGE_GAP);
		ctx.fillStyle = badgeColor(badge, mode);
		ctx.beginPath();
		ctx.roundRect(left, top, widths[i], BADGE_HEIGHT, BADGE_RADIUS);
		ctx.fill();
		ctx.fillStyle = '#ffffff';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(badge.label, left + widths[i] / 2, top + BADGE_HEIGHT / 2 + 0.5);
	});
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error('PNG konnte nicht erzeugt werden.'))),
			'image/png'
		)
	);
}
