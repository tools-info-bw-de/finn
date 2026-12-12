import { DNSLookupError } from '$lib/engine/services/DNSService.svelte';

export const RED = '\x1b[31m';
export const GREEN = '\x1b[32m';
export const BOLD = '\x1b[1m';
export const RESET = '\x1b[0m';

/** Tabelle mit linksbündigen Spalten (Breite nach dem längsten Eintrag) als Zeilen. */
export function formatTable(header: string[], rows: string[][]): string[] {
	const widths = header.map((title, column) =>
		Math.max(title.length, ...rows.map((row) => (row[column] ?? '').length))
	);
	const line = (cells: string[]) =>
		cells
			.map((cell, column) => (column < cells.length - 1 ? cell.padEnd(widths[column]) : cell))
			.join('   ');
	return [BOLD + line(header) + RESET, ...rows.map(line)];
}

/** Verständliche Meldung für eine fehlgeschlagene DNS-Auflösung. */
export function dnsErrorText(error: unknown): string {
	if (error instanceof DNSLookupError && error.kind === 'icmp-unreachable') {
		return `DNS-Server nicht erreichbar: ${error.message}`;
	}
	if (error instanceof DNSLookupError && error.kind === 'packet-lost') {
		return `DNS-Anfrage ohne Antwort verloren gegangen: ${error.message}`;
	}
	const message = error instanceof Error ? error.message : String(error);
	return `DNS-Auflösung fehlgeschlagen: ${message}`;
}
