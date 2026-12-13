import { afterEach, describe, expect, it } from 'vitest';
import { commandRegistry } from '$lib/components/Window/Host/Terminal/commands';
import type { DNSRecord } from '$lib/engine/types';
import { NetworkBuilder, host, ping, runCommand, stopAll } from './network';

afterEach(stopAll);

const records: DNSRecord[] = [
	{ uuid: '1', type: 'A', domain: 'pc2.schule.de', ip: '10.0.2.10' },
	{ uuid: '2', type: 'MX', domain: 'schule.de', mxDomain: 'mail.schule.de' },
	{ uuid: '3', type: 'A', domain: 'mail.schule.de', ip: '10.0.1.25' },
	{ uuid: '4', type: 'A', domain: 'schule.de', ip: '10.0.1.80' }
];

/** PC1 + DNS (10.0.1.0/24) – R1 – R2 – PC2 (10.0.2.0/24) */
function net() {
	return new NetworkBuilder()
		.host({
			name: 'PC1',
			ip: '10.0.1.10',
			gateway: '10.0.1.1',
			dns: '10.0.1.53',
			apps: [{ type: 'terminal', content: {} }]
		})
		.host({
			name: 'DNS',
			ip: '10.0.1.53',
			gateway: '10.0.1.1',
			apps: [{ type: 'dns', content: { serverRunning: true, recursiveResolution: false, records } }]
		})
		.host({ name: 'PC2', ip: '10.0.2.10', gateway: '10.0.2.1' })
		.host({ name: 'Solo', ip: '10.0.1.20' })
		.host({ name: 'Leer', useDHCP: true })
		.switch('S1')
		.router({
			name: 'R1',
			interfaces: [{ ip: '10.0.1.1' }, { ip: '10.0.12.1' }],
			routes: [{ subnet: '10.0.2.0', netmask: '255.255.255.0', nextHop: '10.0.12.2', iface: 1 }]
		})
		.router({
			name: 'R2',
			interfaces: [{ ip: '10.0.12.2' }, { ip: '10.0.2.1' }],
			routes: [{ subnet: '10.0.1.0', netmask: '255.255.255.0', nextHop: '10.0.12.1', iface: 0 }]
		})
		.cable('PC1', 'S1')
		.cable('DNS', 'S1')
		.cable('Solo', 'S1')
		.cable('S1', 'R1:0')
		.cable('R1:1', 'R2:0')
		.cable('R2:1', 'PC2');
}

describe('Terminal-Befehle', () => {
	it('help listet alle Befehle', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'help');
		for (const command of Object.values(commandRegistry)) {
			expect(out).toContain(command.usage);
			expect(out).toContain(command.description);
		}
	});

	it('ipconfig zeigt die Konfiguration (auch ohne Adresse)', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'ipconfig');
		expect(out).toContain('Netzwerkkonfiguration von PC1');
		expect(out).toMatch(/IPv4-Adresse \.+ : 10\.0\.1\.10/);
		expect(out).toMatch(/Standardgateway \.+ : 10\.0\.1\.1\n/);
		expect(out).toMatch(/Adressvergabe \.+ : statisch/);
		const solo = await runCommand(host('Solo'), 'ipconfig');
		expect(solo).toMatch(/Standardgateway \.+ : \(nicht gesetzt\)/);
		const leer = await runCommand(host('Leer'), 'ipconfig');
		expect(leer).toMatch(/automatisch \(DHCP\)/);
		expect(leer).toContain('(noch keine Adresse per DHCP erhalten)');
	});

	it('route zeigt eigenes Netz und Standardroute', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'route');
		expect(out).toMatch(/10\.0\.1\.0\s+255\.255\.255\.0\s+direkt verbunden\s+10\.0\.1\.10/);
		expect(out).toMatch(/0\.0\.0\.0\s+0\.0\.0\.0\s+10\.0\.1\.1/);
		expect(await runCommand(host('Solo'), 'route')).toContain('Kein Standardgateway');
		expect(await runCommand(host('Leer'), 'route')).toContain('Keine Routen');
	});

	it('arp ist zuerst leer und zeigt nach einem Ping den Eintrag', async () => {
		net().start();
		expect(await runCommand(host('Solo'), 'arp')).toContain('Die ARP-Tabelle ist leer');
		await ping(host('Solo'), '10.0.1.10');
		const out = await runCommand(host('Solo'), 'arp');
		expect(out).toContain('10.0.1.10');
		expect(out).toContain(host('PC1').config.macAddress);
		expect(await runCommand(host('Leer'), 'arp')).toContain('(keine IP-Adresse)');
	});

	it('ping schickt vier Pakete und zeigt die Statistik', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'ping 10.0.2.10');
		expect(out).toContain('PING 10.0.2.10 (10.0.2.10):');
		expect(out.match(/From 10\.0\.2\.10: icmp_seq=\d ttl=62/g)).toHaveLength(4);
		expect(out).toContain('4 packets transmitted, 4 received, 0.00% lost');
	});

	it('ping löst Namen per DNS auf', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'ping pc2.schule.de');
		expect(out).toContain('PING pc2.schule.de (10.0.2.10):');
		expect(out).toContain('4 received');
	});

	it('ping meldet fehlende Eingabe, unbekannte Namen und fehlendes Gateway', async () => {
		net().start();
		expect(await runCommand(host('PC1'), 'ping')).toContain(
			'Fehler: IP-Adresse oder Domain angeben'
		);
		expect(await runCommand(host('PC1'), 'ping nix.schule.de')).toContain(
			'DNS-Auflösung fehlgeschlagen'
		);
		expect(await runCommand(host('Solo'), 'ping 10.0.2.10')).toContain(
			'Fehler: Ziel-Adresse nicht erreichbar.'
		);
	});

	it('ping meldet Zeitüberschreitung bei nicht vorhandenem Ziel', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'ping 10.0.1.99');
		expect(out).toContain('Zeitüberschreitung der Anforderung (seq=1).');
		expect(out).toContain('1 packets transmitted, 0 received, 100.00% lost');
	});

	it('ping meldet „Destination Host Unreachable“, wenn der Router keine Route hat', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'ping 172.16.0.1');
		expect(out).toContain('From 10.0.1.1: icmp_seq=1 Destination Host Unreachable');
		expect(out).toContain('4 packets transmitted, 0 received, 100.00% lost');
	});

	it('ping lässt sich mit Strg+C abbrechen', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'ping 10.0.2.10', { abortAfter: 150 });
		expect(out).toContain('ping statistics');
		expect(out).not.toContain('4 packets transmitted');
	});

	it('traceroute zeigt alle Router bis zum Ziel', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'traceroute pc2.schule.de');
		expect(out).toContain('traceroute zu pc2.schule.de (10.0.2.10), max. 30 Sprünge:');
		expect(out).toMatch(/ 1 {2}10\.0\.1\.1 /);
		expect(out).toMatch(/ 2 {2}10\.0\.12\.2 /);
		expect(out).toMatch(/ 3 {2}10\.0\.2\.10 /);
		expect(out).toContain('Ziel erreicht.');
	});

	it('traceroute zum direkten Nachbarn braucht nur einen Sprung', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'traceroute 10.0.1.20');
		expect(out).toMatch(/ 1 {2}10\.0\.1\.20 /);
		expect(out).not.toMatch(/ 2 {2}/);
	});

	it('traceroute meldet unerreichbare Ziele und Eingabefehler', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'traceroute 172.16.0.1');
		// Sprung 1: TTL läuft im Router ab (vor der Routensuche); Sprung 2: keine Route
		expect(out).toMatch(/ 1 {2}10\.0\.1\.1 {2}[\d.]+ ms\n/);
		expect(out).toMatch(/ 2 {2}10\.0\.1\.1 .*Ziel nicht erreichbar/);
		expect(await runCommand(host('PC1'), 'traceroute')).toContain('Fehler: IP-Adresse oder Domain');
		expect(await runCommand(host('Solo'), 'traceroute 10.0.2.10')).toContain(
			'kein Standardgateway'
		);
	});

	it('host zeigt Adresse und Mailserver', async () => {
		net().start();
		const out = await runCommand(host('PC1'), 'host schule.de');
		expect(out).toContain('schule.de hat die Adresse 10.0.1.80');
		expect(out).toContain('E-Mails für schule.de verarbeitet mail.schule.de (10.0.1.25)');
		const only = await runCommand(host('PC1'), 'host pc2.schule.de');
		expect(only).toContain('pc2.schule.de hat die Adresse 10.0.2.10');
		expect(only).not.toContain('E-Mails');
	});

	it('host meldet Fehler und erkennt IP-Adressen', async () => {
		net().start();
		expect(await runCommand(host('PC1'), 'host')).toContain('Fehler: Namen angeben');
		expect(await runCommand(host('PC1'), 'host 10.0.0.1')).toContain('bereits eine IP-Adresse');
		expect(await runCommand(host('PC1'), 'host nix.schule.de')).toContain(
			'DNS-Auflösung fehlgeschlagen'
		);
		expect(await runCommand(host('Solo'), 'host schule.de')).toContain('Kein gültiger DNS-Server');
	});

	it('clear leert und exit schließt das Terminal', async () => {
		net().start();
		const pc = host('PC1');
		expect(await runCommand(pc, 'clear')).toBe('');
		pc.currentApp = 'terminal';
		await runCommand(pc, 'exit');
		expect(pc.apps.some((a) => a.type === 'terminal')).toBe(false);
		expect(pc.currentApp).toBe('');
	});
});
