import type { CommandHandler } from '../types';
import { BOLD, RESET } from './format';
import { commandRegistry } from './index';

/** help: Übersicht aller Befehle mit Kurzbeschreibung. */
export const helpCommand: CommandHandler = async ({ term }) => {
	const commands = Object.values(commandRegistry).sort((a, b) => a.usage.localeCompare(b.usage));
	const width = Math.max(...commands.map((command) => command.usage.length));
	term.writeln('Verfügbare Befehle:');
	for (const command of commands) {
		term.writeln(`  ${BOLD}${command.usage.padEnd(width)}${RESET}   ${command.description}`);
	}
	term.writeln('Laufende Befehle (z. B. ping) brechen Sie mit Strg+C ab.');
};
