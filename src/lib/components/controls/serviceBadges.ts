import type { Host } from '$lib/engine/Host.svelte';

/** Server-Dienst eines Hosts, der als Badge am Knoten angezeigt wird. */
export interface ServiceBadge {
	label: string;
	running: boolean;
}

const RELEVANT_APPS: Record<string, string> = {
	dns: 'DNS',
	'web-server': 'WWW',
	'echo-server': 'Echo',
	'email-server': 'Mail'
};

function isAppRunning(host: Host, type: string): boolean {
	if (type === 'dns') return host.dnsState().serverRunning;
	if (type === 'web-server') return host.webServer.serverRunning;
	if (type === 'echo-server') return host.echoServer.serverRunning;
	if (type === 'email-server') return host.emailServer.serverRunning;
	return false;
}

/** Alle Server-Dienste des Hosts in Anzeigereihenfolge. */
export function getServiceBadges(host: Host): ServiceBadge[] {
	const badges: ServiceBadge[] = host.apps
		.filter((app) => Object.hasOwn(RELEVANT_APPS, app.type))
		.map((app) => ({
			label:
				app.type === 'web-server' && host.webServer.httpsEnabled
					? 'HTTPS'
					: RELEVANT_APPS[app.type],
			running: isAppRunning(host, app.type)
		}));
	// DHCP-Server ist keine App, sondern wird in den Host-Einstellungen eingeschaltet; läuft dann immer
	if (host.dhcp.server.enabled) badges.push({ label: 'DHCP', running: true });
	return badges;
}

/** Hintergrundfarbe eines Badges: im Entwurf neutral, in der Simulation grün/rot je nach Zustand. */
export function badgeColor(badge: ServiceBadge, mode: 'edit' | 'play'): string {
	if (mode === 'edit') return '#3c709e90';
	return badge.running ? '#57c56980' : '#c5575780';
}

export function badgeBorderColor(badge: ServiceBadge, mode: 'edit' | 'play'): string {
	if (mode === 'edit') return '';
	return badge.running ? '#57c589' : '#c55787';
}
