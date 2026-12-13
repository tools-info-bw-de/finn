import { afterEach, describe, expect, it } from 'vitest';
import { NetworkBuilder, host, notices, ping, stopAll, waitFor } from './network';

afterEach(stopAll);

const server = {
	enabled: true,
	rangeStart: '192.168.1.100',
	rangeEnd: '192.168.1.101',
	gateway: '192.168.1.1',
	dns: '192.168.1.53',
	staticLeases: []
};

function dhcpNet(clients: number, dhcpServer = server) {
	const net = new NetworkBuilder()
		.host({ name: 'Server', ip: '192.168.1.10', dhcpServer })
		.switch('S1')
		.cable('Server', 'S1');
	for (let i = 1; i <= clients; i++) {
		net.host({ name: `C${i}`, useDHCP: true }).cable(`C${i}`, 'S1');
	}
	return net;
}

describe('DHCP', () => {
	it('vergibt Adresse, Netzmaske, Gateway und DNS-Server', async () => {
		dhcpNet(1).start();
		const c1 = host('C1');
		await waitFor(() => c1.dhcp.clientState === 'bound', 5000, 'keine Adresse erhalten');
		expect(c1.config.ipAddress).toBe('192.168.1.100');
		expect(c1.config.netmask).toBe('255.255.255.0');
		expect(c1.config.gateway).toBe('192.168.1.1');
		expect(c1.config.dns).toBe('192.168.1.53');
		expect(host('Server').dhcp.leases.get(c1.config.macAddress)).toEqual({
			ip: '192.168.1.100',
			state: 'bound'
		});
		// Mit der Adresse ist der Client auch erreichbar
		expect((await ping(host('Server'), '192.168.1.100')).kind).toBe('reply');
	});

	it('vergibt an mehrere Clients unterschiedliche Adressen', async () => {
		dhcpNet(2).start();
		await waitFor(
			() => host('C1').dhcp.clientState === 'bound' && host('C2').dhcp.clientState === 'bound',
			5000
		);
		expect([host('C1').config.ipAddress, host('C2').config.ipAddress].sort()).toEqual([
			'192.168.1.100',
			'192.168.1.101'
		]);
	});

	it('meldet, wenn der Adressbereich erschöpft ist', async () => {
		dhcpNet(3).start();
		const clients = [host('C1'), host('C2'), host('C3')];
		await waitFor(
			() => clients.every((c) => ['bound', 'failed'].includes(c.dhcp.clientState)),
			8000
		);
		expect(clients.filter((c) => c.dhcp.clientState === 'bound')).toHaveLength(2);
		const failed = clients.find((c) => c.dhcp.clientState === 'failed')!;
		expect(failed.config.ipAddress).toBe('');
		expect(notices.some((n) => n.includes('Keine freie Adresse'))).toBe(true);
		expect(notices.some((n) => n.includes('Kein DHCP-Server hat geantwortet'))).toBe(true);
	});

	it('scheitert ohne DHCP-Server mit Hinweis', async () => {
		new NetworkBuilder()
			.host({ name: 'C1', useDHCP: true })
			.host({ name: 'Other', ip: '192.168.1.10' })
			.switch('S1')
			.cable('C1', 'S1')
			.cable('Other', 'S1')
			.start();
		await waitFor(() => host('C1').dhcp.clientState === 'failed', 8000);
		expect(host('C1').config.ipAddress).toBe('');
		expect(notices).toContain('C1: Kein DHCP-Server hat geantwortet.');
	});

	it('berücksichtigt feste Zuweisungen nach MAC-Adresse', async () => {
		const net = dhcpNet(1);
		net.start();
		const mac = host('C1').config.macAddress;
		host('Server').dhcp.server.staticLeases = [
			{ uuid: 'l1', mac: mac.toLowerCase(), ip: '192.168.1.77' }
		];
		host('C1').startDhcpClient();
		await waitFor(() => host('C1').dhcp.clientState === 'bound', 5000);
		expect(host('C1').config.ipAddress).toBe('192.168.1.77');
	});

	it('überspringt Adressen, die im Netz schon fest vergeben sind (ARP-Probe → DECLINE)', async () => {
		dhcpNet(1).host({ name: 'Fixed', ip: '192.168.1.100' }).cable('Fixed', 'S1').start();
		await waitFor(() => ['bound', 'failed'].includes(host('C1').dhcp.clientState), 8000);
		expect(host('C1').dhcp.clientState).toBe('bound');
		expect(host('C1').config.ipAddress).toBe('192.168.1.101');
	});

	it('vergibt nichts bei ungültiger Server-Konfiguration und nennt den Grund', async () => {
		dhcpNet(1, { ...server, rangeStart: '10.0.0.1', rangeEnd: '10.0.0.5' }).start();
		await waitFor(() => host('C1').dhcp.clientState === 'failed', 8000);
		expect(notices.some((n) => n.includes('Adressbereich muss im Netz'))).toBe(true);
	});

	it('validiert die Server-Konfiguration', () => {
		dhcpNet(0).start();
		const dhcp = host('Server').dhcp;
		expect(dhcp.validateServer()).toBeUndefined();
		dhcp.server.rangeStart = '192.168.1.200';
		dhcp.server.rangeEnd = '192.168.1.100';
		expect(dhcp.validateServer()).toMatch(/Untergrenze/);
		dhcp.server.rangeStart = 'abc';
		expect(dhcp.validateServer()).toMatch(/gültige IP/);
		dhcp.server.rangeStart = '192.168.1.100';
		dhcp.server.rangeEnd = '192.168.1.110';
		dhcp.server.gateway = '999.1.1.1';
		expect(dhcp.validateServer()).toMatch(/Gateway/);
		dhcp.server.gateway = '192.168.1.1';
		dhcp.server.staticLeases = [{ uuid: 'l1', mac: 'AA', ip: '192.168.1.1' }];
		expect(dhcp.validateServer()).toMatch(/bereits Server, Gateway oder DNS/);
		dhcp.server.staticLeases = [{ uuid: 'l1', mac: 'AA', ip: '10.1.1.1' }];
		expect(dhcp.validateServer()).toMatch(/nicht im Netz/);
	});

	it('schlägt einen sinnvollen Adressbereich vor', () => {
		new NetworkBuilder()
			.host({ name: 'A', ip: '10.0.0.5', netmask: '255.255.255.0', gateway: '10.0.0.1' })
			.host({ name: 'B', ip: '10.0.0.5', netmask: '255.255.255.252' })
			.start();
		host('A').dhcp.suggestRange();
		expect(host('A').dhcp.server).toMatchObject({
			rangeStart: '10.0.0.100',
			rangeEnd: '10.0.0.199',
			gateway: '10.0.0.1'
		});
		host('B').dhcp.suggestRange();
		expect(host('B').dhcp.server).toMatchObject({ rangeStart: '10.0.0.5', rangeEnd: '10.0.0.6' });
	});
});
