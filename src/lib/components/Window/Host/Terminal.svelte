<script lang="ts">
	import { observeSize } from '../ownerWindow';
	import { cssZoomOf } from '../windowZoom';
	import { onMount } from 'svelte';
	import { Terminal } from '@xterm/xterm';
	import { FitAddon } from '@xterm/addon-fit';
	import { SerializeAddon } from '@xterm/addon-serialize';
	import { commandRegistry } from './Terminal/commands';
	import { Host } from '$lib/engine/Host.svelte';
	import { windowFocus } from '$lib/states/nodes.svelte';
	import '@xterm/xterm/css/xterm.css';

	let { host }: { host: Host } = $props();

	// muss auch nach Entfernen der App während der Outro-Animation gültig bleiben:
	// svelte-ignore state_referenced_locally
	const session = host.terminalState();

	let frameEl: HTMLDivElement;
	let containerEl: HTMLDivElement;
	const FONT_SIZE = 13;

	/**
	 * Passt das Terminal an Fenstergröße und Fenster-Zoom an. xterm rechnet Mauspositionen
	 * (Textauswahl) ohne CSS-Zoom. Deshalb wird der Zoom am Terminal aufgehoben und stattdessen die
	 * Schrift entsprechend vergrößert.
	 */
	function fitToWindow(): void {
		const zoom = cssZoomOf(frameEl);
		containerEl.style.zoom = String(1 / zoom);
		const fontSize = Math.round(FONT_SIZE * zoom * 10) / 10;
		if (term.options.fontSize !== fontSize) term.options.fontSize = fontSize;
		fitAddon.fit();
	}
	let term: Terminal;
	let fitAddon: FitAddon;
	let serializeAddon: SerializeAddon;
	let disposed = false;
	let inputBuffer = '';
	let cursorPos = 0; // Position des Cursors innerhalb von inputBuffer
	let activeController: AbortController | null = null;

	function save(): void {
		session.screen = serializeAddon.serialize();
		session.inputBuffer = inputBuffer;
		session.cursorPos = cursorPos;
		session.running = activeController !== null;
	}

	function prompt(): string {
		return `\x1b[1;32m${host.name}\x1b[0m:\x1b[1;34m~\x1b[0m$ `;
	}

	/**
	 * Ersetzt die aktuelle Eingabe im Terminal-Display und setzt den Cursor.
	 */
	function setBuffer(newText: string, newCursor: number = newText.length): void {
		if (!term) return;

		moveCursor(-cursorPos);
		term.write(newText + '\x1b[K');
		moveCursor(newCursor - newText.length);
		inputBuffer = newText;
		cursorPos = newCursor;
	}

	// Relative Cursorbewegung (negativ = links)
	function moveCursor(delta: number): void {
		if (delta < 0) term.write(`\x1b[${-delta}D`);
		else if (delta > 0) term.write(`\x1b[${delta}C`);
	}

	function replaceLine(newText: string): void {
		setBuffer(newText);
	}

	onMount(() => {
		term = new Terminal({
			theme: { background: '#181825', foreground: '#cdd6f4', cursor: '#f5e0dc' },
			fontFamily: 'Consolas, monospace',
			fontSize: FONT_SIZE,
			cursorBlink: true
		});

		fitAddon = new FitAddon();
		serializeAddon = new SerializeAddon();
		term.loadAddon(fitAddon);
		term.loadAddon(serializeAddon);
		term.open(containerEl);
		fitToWindow();

		term.attachCustomKeyEventHandler((e: KeyboardEvent) => {
			// Capture Ctrl+L to clear the terminal
			if (e.key === 'l' && e.ctrlKey) {
				e.preventDefault();
			}

			return true; // Allow other keys to be processed normally
		});

		// Erst nach dem Parsen ist der Puffer aktuell
		term.onWriteParsed(save);

		if (session.screen !== null) {
			const wasRunning = session.running;
			inputBuffer = session.inputBuffer;
			cursorPos = session.cursorPos;
			term.write(session.screen);
			if (wasRunning) {
				// Laufende Befehle lassen sich nicht wiederherstellen
				inputBuffer = '';
				cursorPos = 0;
				term.write('\r\n^C\r\n' + prompt());
			}
		} else {
			// Startmeldung & Begrüßung
			term.writeln(`Willkommen auf \x1b[1m${host.name}\x1b[0m (${host.config.ipAddress})`);
			const commands = Object.keys(commandRegistry).sort().join(', ');
			term.writeln(`Verfügbare Befehle: ${commands}`);
			term.writeln('Eine Erklärung aller Befehle zeigt \x1b[1mhelp\x1b[0m.\r\n');
			term.write(prompt());
		}

		term.onData(async (data) => {
			// Strg + C (Laufenden Befehl abbrechen)
			if (data === '\x03') {
				if (activeController) {
					activeController.abort();
					activeController = null;
				} else {
					term.writeln('^C');
					inputBuffer = '';
					cursorPos = 0;
					term.write(prompt());
				}
				return;
			}

			// Pfeil links
			if (data === '\x1b[D' || data === '\x1bOD') {
				if (cursorPos > 0) {
					cursorPos--;
					moveCursor(-1);
				}
				return;
			}

			// Pfeil rechts
			if (data === '\x1b[C' || data === '\x1bOC') {
				if (cursorPos < inputBuffer.length) {
					cursorPos++;
					moveCursor(1);
				}
				return;
			}

			// Pos1
			if (data === '\x1b[H' || data === '\x1bOH' || data === '\x1b[1~') {
				moveCursor(-cursorPos);
				cursorPos = 0;
				return;
			}

			// Ende
			if (data === '\x1b[F' || data === '\x1bOF' || data === '\x1b[4~') {
				moveCursor(inputBuffer.length - cursorPos);
				cursorPos = inputBuffer.length;
				return;
			}

			// Entf
			if (data === '\x1b[3~') {
				if (cursorPos < inputBuffer.length) {
					setBuffer(inputBuffer.slice(0, cursorPos) + inputBuffer.slice(cursorPos + 1), cursorPos);
				}
				return;
			}

			// Pfeil hoch
			if (data === '\x1b[A') {
				if (session.historyIndex < session.history.length - 1) {
					if (session.historyIndex === -1) {
						session.draftInput = inputBuffer; // Zwischenspeichern des aktuellen Entwurfs
					}
					session.historyIndex++;
					replaceLine(session.history[session.history.length - 1 - session.historyIndex]);
				}
				return;
			}

			// Pfeil runter
			if (data === '\x1b[B') {
				if (session.historyIndex > -1) {
					session.historyIndex--;
					if (session.historyIndex === -1) {
						replaceLine(session.draftInput);
					} else {
						replaceLine(session.history[session.history.length - 1 - session.historyIndex]);
					}
				}
				return;
			}

			// Ctrl+U (Zeile löschen)
			if (data === '\x15') {
				inputBuffer = '';
				cursorPos = 0;
				term.write('\x1b[2K\r'); // Löscht die aktuelle Zeile und setzt den Cursor an den Anfang
				term.write(prompt());
				session.historyIndex = -1; // Reset history index
				return;
			}

			// Ctrl+L (Alles löschen)
			if (data === '\x0c') {
				term.clear();
				inputBuffer = '';
				cursorPos = 0;
				term.write('\x1b[2K\r'); // Löscht die aktuelle Zeile und setzt den Cursor an den Anfang
				term.write(prompt());
				session.historyIndex = -1; // Reset history index
				return;
			}

			// Enter (Befehl absenden)
			if (data === '\r') {
				term.writeln('');
				const trimmed = inputBuffer.trim();
				inputBuffer = '';
				cursorPos = 0;

				if (trimmed.length > 0) {
					session.history.push(trimmed);
				}
				session.historyIndex = -1; // Reset history index

				if (trimmed.length > 0) {
					await dispatchCommand(trimmed);
				} else {
					term.write(prompt());
				}
				return;
			}

			// Backspace
			if (data === '\x7f') {
				if (cursorPos > 0) {
					setBuffer(
						inputBuffer.slice(0, cursorPos - 1) + inputBuffer.slice(cursorPos),
						cursorPos - 1
					);
				}
				return;
			}

			// Eingabe an Cursorposition einfügen
			if (data >= ' ') {
				if (cursorPos === inputBuffer.length) {
					inputBuffer += data;
					cursorPos += data.length;
					term.write(data);
				} else {
					setBuffer(
						inputBuffer.slice(0, cursorPos) + data + inputBuffer.slice(cursorPos),
						cursorPos + data.length
					);
				}
			}
		});

		// ResizeObserver des Fensters, in dem das Terminal liegt (auch bei herausgelösten Fenstern)
		const stopObserving = observeSize(containerEl, fitToWindow);

		// Beim Öffnen gleich lostippen können
		focusTerminal();

		// Herausgelöstes Fenster: Fokus des Browserfensters (Klick hinein, Klick auf den Knoten)
		const ownerWindow = containerEl.ownerDocument.defaultView;
		const isPopout = ownerWindow !== null && ownerWindow !== window;
		if (isPopout) ownerWindow.addEventListener('focus', focusTerminal);

		return () => {
			if (isPopout) ownerWindow.removeEventListener('focus', focusTerminal);
			stopObserving();
			save(); // vor abort(), damit running erhalten bleibt
			activeController?.abort();
			disposed = true;
			term.dispose();
		};
	});

	/**
	 * Setzt den Tastaturfokus ins Terminal. Erst im nächsten Frame: Ein Klick (mousedown) würde den
	 * Fokus sonst direkt wieder auf das angeklickte Element bzw. die Seite legen.
	 */
	function focusTerminal(): void {
		const ownerWindow = containerEl.ownerDocument.defaultView ?? window;
		ownerWindow.requestAnimationFrame(() => {
			if (!disposed) term.focus();
		});
	}

	// Fenster wurde (erneut) in den Vordergrund geholt
	$effect(() => {
		if (windowFocus.nodeUuid !== host.uuid) return;
		void windowFocus.count;
		if (term) focusTerminal();
	});

	async function dispatchCommand(fullCmd: string) {
		const parts = fullCmd.split(' ').filter(Boolean);
		const cmdName = parts[0].toLowerCase();
		const args = parts.slice(1);

		const command = Object.hasOwn(commandRegistry, cmdName) ? commandRegistry[cmdName] : undefined;

		if (command) {
			activeController = new AbortController();
			try {
				// Pausiert die Shell per Promise, bis das Programm beendet ist
				await command.run({
					term,
					args,
					currentNode: host,
					signal: activeController.signal
				});
			} catch (err) {
				term.writeln(`\x1b[31mFehler bei der Ausführung von ${cmdName} (${err})\x1b[0m`);
			} finally {
				activeController = null;
			}
		} else {
			term.writeln(`Befehl nicht gefunden: ${cmdName} (Übersicht mit help)`);
		}

		if (!disposed) term.write(prompt());
	}
</script>

<!-- Padding nur am äußeren Rahmen: Der FitAddon misst das Elternelement von xterm und würde ein
     Padding dort als nutzbare Höhe mitzählen (letzte Zeile ragte dann aus dem Fenster). -->
<div class="terminal-frame" bind:this={frameEl}>
	<div class="terminal-container" bind:this={containerEl}></div>
</div>

<style>
	/* Füllt den Rest des App-Fensters; die Terminalgröße richtet sich danach (nicht umgekehrt) */
	.terminal-frame {
		flex: 1;
		min-height: 0;
		padding: 8px;
		background: #181825;
	}

	.terminal-container {
		width: 100%;
		height: 100%;
		overflow: hidden;
	}
</style>
