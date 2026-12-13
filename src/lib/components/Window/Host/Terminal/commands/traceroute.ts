import { isSameSubnet, isValidIPv4 } from '$lib/engine/helpers';
import { simTimeout, clearSimTimeout } from '$lib/engine/simulationTimers';
import type { Host } from '$lib/engine/Host.svelte';
import type { CommandHandler } from '../types';
import { GREEN, RED, RESET, dnsErrorText } from './format';

const MAX_HOPS = 30;
// Falls ein Paket spurlos verschwindet: nach dieser Zeit gilt der Sprung als unbeantwortet
const PROBE_TIMEOUT_MS = 15000;

type ProbeResult =
	| { kind: 'time-exceeded' | 'reply' | 'unreachable'; from: string; timeMs: number }
	| { kind: 'timeout' }
	| { kind: 'aborted' };

/**
 * Schickt ein Echo-Request mit der angegebenen TTL und wartet auf die Antwort: Time Exceeded von
 * einem Router unterwegs, Echo Reply vom Ziel, Destination Unreachable oder nichts (Timeout).
 */
function probe(
	node: Host,
	targetIp: string,
	ttl: number,
	seq: number,
	signal: AbortSignal
): Promise<ProbeResult> {
	return new Promise((resolve) => {
		const start = performance.now();

		const finish = (result: ProbeResult) => {
			node.icmp.off('reply', onReply);
			node.icmp.off('error', onError);
			node.icmp.off('timeout', onTimeout);
			signal.removeEventListener('abort', onAbort);
			clearSimTimeout(fallback);
			resolve(result);
		};
		const onReply = (data: { srcIp: string; seq: number }) => {
			if (data.seq === seq)
				finish({ kind: 'reply', from: data.srcIp, timeMs: performance.now() - start });
		};
		const onError = (data: {
			srcIp: string;
			seq: number;
			type: 'time-exceeded' | 'destination-unreachable';
		}) => {
			if (data.seq !== seq) return;
			finish({
				kind: data.type === 'time-exceeded' ? 'time-exceeded' : 'unreachable',
				from: data.srcIp,
				timeMs: performance.now() - start
			});
		};
		const onTimeout = (data: { seq: number }) => {
			if (data.seq === seq) finish({ kind: 'timeout' });
		};
		const onAbort = () => finish({ kind: 'aborted' });

		node.icmp.on('reply', onReply);
		node.icmp.on('error', onError);
		node.icmp.on('timeout', onTimeout);
		signal.addEventListener('abort', onAbort);
		const fallback = simTimeout(() => finish({ kind: 'timeout' }), PROBE_TIMEOUT_MS);

		node.icmp.sendPing(targetIp, seq, { ttl, traceroute: true });
	});
}

/** traceroute: zeigt alle Router auf dem Weg zum Ziel (TTL wird Sprung für Sprung erhöht). */
export const tracerouteCommand: CommandHandler = async ({ term, args, currentNode, signal }) => {
	const target = args[0];
	if (!target) {
		term.writeln(`${RED}Fehler: IP-Adresse oder Domain angeben (z.B. traceroute 10.0.0.5)${RESET}`);
		return;
	}

	let targetIp: string;
	try {
		targetIp = await currentNode.dns.resolveAddress(target);
	} catch (error) {
		term.writeln(`${RED}${dnsErrorText(error)}${RESET}`);
		return;
	}
	if (signal.aborted) return;

	const isLocal =
		isValidIPv4(targetIp) &&
		isSameSubnet(currentNode.config.ipAddress, targetIp, currentNode.config.netmask);
	if (!isLocal && !currentNode.config.gateway) {
		term.writeln(`${RED}Fehler: Ziel-Adresse nicht erreichbar (kein Standardgateway).${RESET}`);
		return;
	}

	term.writeln(
		`traceroute zu ${target}${target !== targetIp ? ` (${targetIp})` : ''}, max. ${MAX_HOPS} Sprünge:`
	);
	// Eigener Bereich für die Sequenznummern, damit sich Antworten eindeutig zuordnen lassen
	const seqBase = 1000 + Math.floor(Math.random() * 50000);

	for (let ttl = 1; ttl <= MAX_HOPS; ttl++) {
		const result = await probe(currentNode, targetIp, ttl, seqBase + ttl, signal);
		const hop = String(ttl).padStart(2);
		if (result.kind === 'aborted') return;
		if (result.kind === 'timeout') {
			term.writeln(`${hop}  *  (keine Antwort)`);
			continue;
		}
		const time = `${GREEN}${result.timeMs.toFixed(2)} ms${RESET}`;
		if (result.kind === 'unreachable') {
			term.writeln(`${hop}  ${result.from}  ${time}  ${RED}Ziel nicht erreichbar${RESET}`);
			return;
		}
		term.writeln(`${hop}  ${result.from}  ${time}`);
		if (result.kind === 'reply') {
			term.writeln('Ziel erreicht.');
			return;
		}
	}
	term.writeln(`${RED}Ziel nach ${MAX_HOPS} Sprüngen nicht erreicht.${RESET}`);
};
