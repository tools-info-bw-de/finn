import { afterEach, describe, expect, it } from 'vitest';
import { NetworkBuilder, host, ping, router, stopAll, switchNode, waitFor } from './network';

afterEach(stopAll);

/** PC1 – Switch – PC2 im selben Subnetz */
function lan() {
	return new NetworkBuilder()
		.host({ name: 'PC1', ip: '192.168.1.1' })
		.host({ name: 'PC2', ip: '192.168.1.2' })
		.switch('S1')
		.cable('PC1', 'S1')
		.cable('PC2', 'S1');
}

/** PC1 (10.0.1.0/24) – R1 – (10.0.12.0/24) – R2 – PC2 (10.0.2.0/24) */
function twoRouters() {
	return new NetworkBuilder()
		.host({ name: 'PC1', ip: '10.0.1.10', gateway: '10.0.1.1' })
		.host({ name: 'PC2', ip: '10.0.2.10', gateway: '10.0.2.1' })
		.router({
			name: 'R1',
			interfaces: [{ ip: '10.0.1.1' }, { ip: '10.0.12.1' }],
			routes: [
				{ subnet: '10.0.1.0', netmask: '255.255.255.0', nextHop: null, iface: 0 },
				{ subnet: '10.0.12.0', netmask: '255.255.255.0', nextHop: null, iface: 1 },
				{ subnet: '10.0.2.0', netmask: '255.255.255.0', nextHop: '10.0.12.2', iface: 1 }
			]
		})
		.router({
			name: 'R2',
			interfaces: [{ ip: '10.0.12.2' }, { ip: '10.0.2.1' }],
			routes: [
				{ subnet: '10.0.12.0', netmask: '255.255.255.0', nextHop: null, iface: 0 },
				{ subnet: '10.0.2.0', netmask: '255.255.255.0', nextHop: null, iface: 1 },
				{ subnet: '10.0.1.0', netmask: '255.255.255.0', nextHop: '10.0.12.1', iface: 0 }
			]
		})
		.cable('PC1', 'R1:0')
		.cable('R1:1', 'R2:0')
		.cable('R2:1', 'PC2');
}

describe('Ping im lokalen Netz', () => {
	it('erreicht einen Rechner hinter einem Switch und lernt ARP-Einträge', async () => {
		lan().start();
		const result = await ping(host('PC1'), '192.168.1.2');
		expect(result).toMatchObject({ kind: 'reply', srcIp: '192.168.1.2', ttl: 64 });
		expect(host('PC1').networkLayer.arpService.table['192.168.1.2']).toBe(
			host('PC2').config.macAddress
		);
		expect(host('PC2').networkLayer.arpService.table['192.168.1.1']).toBe(
			host('PC1').config.macAddress
		);
	});

	it('kann sich selbst anpingen', async () => {
		lan().start();
		const result = await ping(host('PC1'), '192.168.1.1');
		expect(result.kind).toBe('reply');
	});

	it('meldet Zeitüberschreitung für eine nicht vergebene Adresse im Subnetz', async () => {
		lan().start();
		const result = await ping(host('PC1'), '192.168.1.99', { timeout: 15000 });
		expect(result.kind).toBe('timeout');
	});

	it('bekommt keine Antwort, wenn das Kabel fehlt', async () => {
		new NetworkBuilder()
			.host({ name: 'PC1', ip: '192.168.1.1' })
			.host({ name: 'PC2', ip: '192.168.1.2' })
			.start();
		const result = await ping(host('PC1'), '192.168.1.2', { timeout: 15000 });
		expect(result.kind).toBe('timeout');
	});

	it('lernt im Switch die MAC-Adressen beider Rechner', async () => {
		lan().start();
		await ping(host('PC1'), '192.168.1.2');
		const macs = Object.keys(switchNode('S1').macTable).map((m) => m.toUpperCase());
		expect(macs).toContain(host('PC1').config.macAddress.toUpperCase());
		expect(macs).toContain(host('PC2').config.macAddress.toUpperCase());
	});

	it('erreicht keinen Rechner in einem anderen Subnetz ohne Router', async () => {
		new NetworkBuilder()
			.host({ name: 'PC1', ip: '192.168.1.1' })
			.host({ name: 'PC2', ip: '192.168.2.2' })
			.switch('S1')
			.cable('PC1', 'S1')
			.cable('PC2', 'S1')
			.start();
		const result = await ping(host('PC1'), '192.168.2.2', { timeout: 15000 });
		expect(result.kind).not.toBe('reply');
	});
});

describe('Ping über Router', () => {
	it('erreicht ein entferntes Netz über zwei Router (TTL sinkt pro Router)', async () => {
		twoRouters().start();
		const result = await ping(host('PC1'), '10.0.2.10');
		expect(result).toMatchObject({ kind: 'reply', srcIp: '10.0.2.10', ttl: 62 });
	});

	it('kann die Router-Schnittstellen anpingen', async () => {
		twoRouters().start();
		expect(await ping(host('PC1'), '10.0.1.1')).toMatchObject({ kind: 'reply', ttl: 64 });
		expect(await ping(host('PC1'), '10.0.12.2')).toMatchObject({ kind: 'reply', ttl: 63 });
		expect(await ping(host('PC1'), '10.0.2.1')).toMatchObject({ kind: 'reply', ttl: 63 });
	});

	it('meldet „Time Exceeded“ vom ersten Router bei TTL=1', async () => {
		twoRouters().start();
		const result = await ping(host('PC1'), '10.0.2.10', { ttl: 1 });
		expect(result).toMatchObject({ kind: 'error', srcIp: '10.0.1.1', type: 'time-exceeded' });
	});

	it('meldet „Time Exceeded“ vom zweiten Router bei TTL=2 und erreicht das Ziel bei TTL=3', async () => {
		twoRouters().start();
		expect(await ping(host('PC1'), '10.0.2.10', { ttl: 2 })).toMatchObject({
			kind: 'error',
			srcIp: '10.0.12.2',
			type: 'time-exceeded'
		});
		expect(await ping(host('PC1'), '10.0.2.10', { ttl: 3 })).toMatchObject({
			kind: 'reply',
			srcIp: '10.0.2.10'
		});
	});

	it('meldet „Destination Unreachable“, wenn der Router keine Route kennt', async () => {
		twoRouters().start();
		const result = await ping(host('PC1'), '172.16.0.1');
		expect(result).toMatchObject({
			kind: 'error',
			srcIp: '10.0.1.1',
			type: 'destination-unreachable'
		});
	});

	it('bekommt keine Antwort, wenn die Rückroute fehlt', async () => {
		const net = twoRouters();
		net.start();
		// Rückroute im zweiten Router löschen
		const r2 = router('R2');
		const back = r2.routingTable.find((r) => r.subnet === '10.0.1.0')!;
		r2.removeRoute(back);
		const result = await ping(host('PC1'), '10.0.2.10', { timeout: 15000 });
		expect(result.kind).not.toBe('reply');
	});

	it('lässt sich mit falsch eingetragenem Gateway nicht routen', async () => {
		new NetworkBuilder()
			.host({ name: 'PC1', ip: '10.0.1.10', gateway: '10.0.1.254' })
			.host({ name: 'PC2', ip: '10.0.2.10', gateway: '10.0.2.1' })
			.router({ name: 'R1', interfaces: [{ ip: '10.0.1.1' }, { ip: '10.0.2.1' }] })
			.cable('PC1', 'R1:0')
			.cable('R1:1', 'PC2')
			.start();
		const result = await ping(host('PC1'), '10.0.2.10', { timeout: 15000 });
		expect(result.kind).toBe('timeout');
	});

	it('routet mit automatisch erzeugten Routen direkt verbundener Netze', async () => {
		new NetworkBuilder()
			.host({ name: 'PC1', ip: '10.0.1.10', gateway: '10.0.1.1' })
			.host({ name: 'PC2', ip: '10.0.2.10', gateway: '10.0.2.1' })
			.router({ name: 'R1', interfaces: [{ ip: '10.0.1.1' }, { ip: '10.0.2.1' }] })
			.cable('PC1', 'R1:0')
			.cable('R1:1', 'PC2')
			.start();
		await waitFor(() => router('R1').routingTable.length >= 2, 1000, 'keine Routen');
		expect(await ping(host('PC1'), '10.0.2.10')).toMatchObject({ kind: 'reply', ttl: 63 });
	});
});
