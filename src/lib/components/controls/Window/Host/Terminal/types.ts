import type { Terminal } from '@xterm/xterm';
import type { Host } from '$lib/engine/Host.svelte';

export interface CommandContext {
	term: Terminal;
	args: string[];
	currentNode: Host;
	signal: AbortSignal; // Erlaubt Abbruch per Strg+C
}

export type CommandHandler = (ctx: CommandContext) => Promise<void>;

/** Ein Terminal-Befehl mit Kurzhilfe (für help). */
export interface CommandDefinition {
	run: CommandHandler;
	usage: string; // Aufruf, z. B. "ping <Ziel>"
	description: string;
}
