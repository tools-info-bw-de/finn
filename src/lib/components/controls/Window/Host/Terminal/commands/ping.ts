import { isSameSubnet, isValidIPv4 } from '$lib/engine/helpers';
import { DNSLookupError } from '$lib/engine/services/DNSService.svelte';
import type { CommandHandler } from '../types';
import { simTimeout } from '$lib/engine/simulationTimers';

export const pingCommand: CommandHandler = async ({ term, args, currentNode, signal }) => {
	const target = args[0];

	if (!target) {
		term.writeln('\x1b[31mFehler: IP-Adresse oder Domain angeben (z.B. ping 192.168.1.10)\x1b[0m');
		return Promise.resolve();
	}

	let targetIp: string;
	try {
		targetIp = await currentNode.dns.resolveAddress(target);
	} catch (error) {
		if (error instanceof DNSLookupError && error.kind === 'icmp-unreachable') {
			term.writeln(`\x1b[31mDNS-Server nicht erreichbar: ${error.message}\x1b[0m`);
		} else if (error instanceof DNSLookupError && error.kind === 'packet-lost') {
			term.writeln(`\x1b[31mDNS-Anfrage ohne Antwort verloren gegangen: ${error.message}\x1b[0m`);
		} else {
			const message = error instanceof Error ? error.message : String(error);
			term.writeln(`\x1b[31mDNS-Auflösung fehlgeschlagen: ${message}\x1b[0m`);
		}
		return;
	}

	//Hier (!) prüfen, ob die Ziel-IP erreicht werden kann!
	const isLocal =
		isValidIPv4(targetIp) &&
		isSameSubnet(currentNode.config.ipAddress, targetIp, currentNode.config.netmask);
	if (!isLocal && !currentNode.config.gateway) {
		term.writeln(`\x1b[31mFehler: Ziel-Adresse nicht erreichbar.\x1b[0m`);
		return Promise.resolve();
	}

	term.writeln(`PING ${target} (${targetIp}):`);

	return new Promise<void>((resolve) => {
		let pingsSent = 0;
		const MAX_PINGS = 4;

		const replies: { srcIp: string; seq: number; timeMs: number; ttl: number }[] = [];

		// Event-Handler für Antworten
		const handleReply = (data: { srcIp: string; seq: number; timeMs: number; ttl: number }) => {
			replies.push(data);
			term.writeln(
				`From ${data.srcIp}: icmp_seq=${data.seq} ttl=${data.ttl} time=\x1b[32m${data.timeMs.toFixed(2)} ms\x1b[0m`
			);

			if (pingsSent >= MAX_PINGS || signal.aborted) {
				cleanup();
				resolve();
				return;
			}

			pingsSent++;
			currentNode.icmp.sendPing(targetIp, pingsSent);
		};

		// ICMP-Fehler (TTL abgelaufen / Ziel nicht erreichbar): wie Linux-ping weiterzählen
		const handleError = (data: {
			srcIp: string;
			seq: number;
			type: 'time-exceeded' | 'destination-unreachable';
		}) => {
			const text =
				data.type === 'time-exceeded' ? 'Time to live exceeded' : 'Destination Host Unreachable';
			term.writeln(`\x1b[31mFrom ${data.srcIp}: icmp_seq=${data.seq} ${text}\x1b[0m`);

			if (pingsSent >= MAX_PINGS || signal.aborted) {
				cleanup();
				resolve();
				return;
			}

			pingsSent++;
			currentNode.icmp.sendPing(targetIp, pingsSent);
		};

		// Event-Handler für Timeouts
		const handleTimeout = (data: { seq: number }) => {
			simTimeout(() => {
				term.writeln(`Zeitüberschreitung der Anforderung (seq=${data.seq}).`);
				cleanup();
				resolve();
			}, 1000);
		};

		const handleMessage = (message: string) => {
			let errorMsg = '';
			if (message === 'ENETUNREACH') {
				// TODO: Prüfen, ob diese Fehlercodes noch stimmen
				errorMsg = 'Zieladresse nicht erreichbar.';
			} else if (message === 'ERROR') {
				errorMsg = 'Unbekannter Fehler beim Senden des Pakets.';
			}
			if (errorMsg !== '') {
				term.writeln(`\x1b[31m${errorMsg}\x1b[0m`);
				cleanup();
				resolve();
			} else {
				term.writeln(message);
			}
		};

		const cleanup = () => {
			currentNode.icmp.off('reply', handleReply);
			currentNode.icmp.off('timeout', handleTimeout);
			currentNode.icmp.off('error', handleError);
			currentNode.icmp.off('message', handleMessage);

			term.writeln(`\n--- ${target} ping statistics ---`);
			term.writeln(
				`${pingsSent} packets transmitted, ${replies.length} received, ${(
					((pingsSent - replies.length) * 100) /
					pingsSent
				).toFixed(2)}% lost`
			);
			term.writeln(
				`rtt min/avg/max = ${replies.length > 0 ? Math.min(...replies.map((r) => r.timeMs)).toFixed(2) : 0}/${replies.length > 0 ? (replies.reduce((sum, r) => sum + r.timeMs, 0) / replies.length).toFixed(2) : 0}/${replies.length > 0 ? Math.max(...replies.map((r) => r.timeMs)).toFixed(2) : 0} ms`
			);
		};

		signal.addEventListener('abort', () => {
			cleanup();
			resolve();
		});

		currentNode.icmp.on('reply', handleReply);
		currentNode.icmp.on('timeout', handleTimeout);
		currentNode.icmp.on('error', handleError);
		currentNode.icmp.on('message', handleMessage);

		// Erstes Paket sofort senden
		pingsSent++;
		currentNode.icmp.sendPing(targetIp, pingsSent);
	});
};
