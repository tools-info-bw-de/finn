import { afterEach, describe, expect, it } from 'vitest';
import { DNSLookupError } from '$lib/engine/services/DNSService.svelte';
import type { DNSRecord } from '$lib/engine/types';
import { NetworkBuilder, host, stopAll } from './network';

afterEach(stopAll);

let n = 0;
const A = (domain: string, ip: string): DNSRecord => ({ uuid: `r${n++}`, type: 'A', domain, ip });
const NS = (domain: string, nsDomain: string): DNSRecord => ({
	uuid: `r${n++}`,
	type: 'NS',
	domain,
	nsDomain
});
const MX = (domain: string, mxDomain: string): DNSRecord => ({
	uuid: `r${n++}`,
	type: 'MX',
	domain,
	mxDomain
});

function dnsApp(records: DNSRecord[], options: { running?: boolean; recursive?: boolean } = {}) {
	return {
		type: 'dns' as const,
		content: {
			serverRunning: options.running ?? true,
			recursiveResolution: options.recursive ?? false,
			records
		}
	};
}

/** Client und DNS-Server im selben Netz */
function lan(records: DNSRecord[], options?: { running?: boolean; recursive?: boolean }) {
	return new NetworkBuilder()
		.host({ name: 'Client', ip: '192.168.1.1', dns: '192.168.1.53' })
		.host({ name: 'DNS', ip: '192.168.1.53', apps: [dnsApp(records, options)] })
		.host({ name: 'Web', ip: '192.168.1.80' })
		.switch('S1')
		.cable('Client', 'S1')
		.cable('DNS', 'S1')
		.cable('Web', 'S1');
}

describe('DNS', () => {
	it('löst A-Einträge auf (Groß-/Kleinschreibung und Punkt am Ende egal)', async () => {
		lan([A('www.schule.de', '192.168.1.80')]).start();
		const dns = host('Client').dns;
		expect(await dns.resolveA('www.schule.de')).toBe('192.168.1.80');
		expect(await dns.resolveA('WWW.Schule.DE.')).toBe('192.168.1.80');
		expect(await dns.resolveA('  www.schule.de ')).toBe('192.168.1.80');
	});

	it('liefert IP-Adressen und localhost ohne Anfrage zurück', async () => {
		lan([]).start();
		const dns = host('Client').dns;
		expect(await dns.resolveAddress('10.1.2.3')).toBe('10.1.2.3');
		expect(await dns.resolveA('localhost')).toBe('127.0.0.1');
	});

	it('meldet unbekannte Domains (NXDOMAIN)', async () => {
		lan([A('www.schule.de', '192.168.1.80')]).start();
		await expect(host('Client').dns.resolveA('gibtsnicht.de')).rejects.toThrow(/NXDOMAIN/);
	});

	it('meldet fehlerhafte A-Einträge (keine gültige IP) als NXDOMAIN', async () => {
		lan([A('kaputt.de', '300.1.1.1')]).start();
		await expect(host('Client').dns.resolveA('kaputt.de')).rejects.toThrow(/NXDOMAIN/);
	});

	it('verweigert leere Namen und fehlenden DNS-Server', async () => {
		new NetworkBuilder().host({ name: 'Client', ip: '192.168.1.1' }).start();
		const dns = host('Client').dns;
		await expect(dns.resolveA('')).rejects.toThrow(/leer/);
		await expect(dns.resolveA('   ')).rejects.toThrow(/leer/);
		await expect(dns.resolveA('www.schule.de')).rejects.toThrow(/Kein gültiger DNS-Server/);
		await expect(dns.resolveMX('schule.de')).rejects.toThrow(/Kein gültiger DNS-Server/);
	});

	it('meldet „nicht erreichbar“, wenn der DNS-Dienst gestoppt ist (ICMP Port Unreachable)', async () => {
		lan([A('www.schule.de', '192.168.1.80')], { running: false }).start();
		const error = await host('Client')
			.dns.resolveA('www.schule.de')
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DNSLookupError);
		expect((error as DNSLookupError).kind).toBe('icmp-unreachable');
	});

	it('meldet Zeitüberschreitung, wenn der DNS-Server-Rechner keine DNS-App hat', async () => {
		lan([]).start();
		host('Client').config.dns = '192.168.1.80'; // Web-Rechner ohne DNS-App
		const error = await host('Client')
			.dns.resolveA('www.schule.de')
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DNSLookupError);
	});

	it('meldet einen Fehler, wenn der DNS-Server gar nicht existiert', async () => {
		lan([]).start();
		host('Client').config.dns = '192.168.1.222';
		const error = await host('Client')
			.dns.resolveA('www.schule.de')
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DNSLookupError);
		expect((error as DNSLookupError).kind).toBe('packet-lost');
	});

	it('findet MX-Einträge samt IP des Mailservers', async () => {
		lan([MX('schule.de', 'mail.schule.de'), A('mail.schule.de', '192.168.1.80')]).start();
		expect(await host('Client').dns.resolveMX('schule.de')).toEqual({
			mxDomain: 'mail.schule.de',
			address: '192.168.1.80'
		});
	});

	it('liefert MX ohne IP, wenn kein passender A-Eintrag existiert', async () => {
		lan([MX('schule.de', 'mail.extern.de')]).start();
		expect(await host('Client').dns.resolveMX('schule.de')).toEqual({ mxDomain: 'mail.extern.de' });
	});

	it('meldet fehlenden MX-Eintrag', async () => {
		lan([A('schule.de', '192.168.1.80')]).start();
		await expect(host('Client').dns.resolveMX('schule.de')).rejects.toThrow(/NXDOMAIN/);
	});

	describe('Delegation per NS-Eintrag', () => {
		function delegated(recursive: boolean, withGlue = true) {
			return new NetworkBuilder()
				.host({ name: 'Client', ip: '192.168.1.1', dns: '192.168.1.53' })
				.host({
					name: 'Root',
					ip: '192.168.1.53',
					apps: [
						dnsApp(
							withGlue
								? [NS('schule.de', 'ns.schule.de'), A('ns.schule.de', '192.168.1.54')]
								: [NS('schule.de', 'ns.schule.de')],
							{ recursive }
						)
					]
				})
				.host({
					name: 'SchulDNS',
					ip: '192.168.1.54',
					apps: [
						dnsApp([
							A('www.schule.de', '192.168.1.80'),
							MX('schule.de', 'mail.schule.de'),
							A('mail.schule.de', '192.168.1.25')
						])
					]
				})
				.switch('S1')
				.cable('Client', 'S1')
				.cable('Root', 'S1')
				.cable('SchulDNS', 'S1');
		}

		it('folgt dem Verweis iterativ (Client fragt den zuständigen Server selbst)', async () => {
			delegated(false).start();
			expect(await host('Client').dns.resolveA('www.schule.de')).toBe('192.168.1.80');
			expect(await host('Client').dns.resolveMX('schule.de')).toEqual({
				mxDomain: 'mail.schule.de',
				address: '192.168.1.25'
			});
		});

		it('löst rekursiv auf (der erste Server fragt weiter)', async () => {
			delegated(true).start();
			expect(await host('Client').dns.resolveA('www.schule.de')).toBe('192.168.1.80');
		});

		it('meldet „Domain nicht gefunden“, wenn zum NS keine IP bekannt ist', async () => {
			delegated(false, false).start();
			await expect(host('Client').dns.resolveA('www.schule.de')).rejects.toThrow(
				'Domain nicht gefunden'
			);
		});

		it('meldet Fehler, wenn der zuständige Server die Domain nicht kennt', async () => {
			delegated(true).start();
			await expect(host('Client').dns.resolveA('ftp.schule.de')).rejects.toThrow(/NXDOMAIN/);
		});

		it('meldet Fehler bei rekursiver Auflösung, wenn der zuständige Server gestoppt ist', async () => {
			delegated(true).start();
			host('SchulDNS').dnsState().serverRunning = false;
			await expect(host('Client').dns.resolveA('www.schule.de')).rejects.toThrow();
		});

		it('bricht eine Verweis-Schleife zwischen zwei Servern ab', async () => {
			new NetworkBuilder()
				.host({ name: 'Client', ip: '192.168.1.1', dns: '192.168.1.53' })
				.host({
					name: 'D1',
					ip: '192.168.1.53',
					apps: [dnsApp([NS('schule.de', 'ns2.de'), A('ns2.de', '192.168.1.54')])]
				})
				.host({
					name: 'D2',
					ip: '192.168.1.54',
					apps: [dnsApp([NS('schule.de', 'ns1.de'), A('ns1.de', '192.168.1.53')])]
				})
				.switch('S1')
				.cable('Client', 'S1')
				.cable('D1', 'S1')
				.cable('D2', 'S1')
				.start();
			await expect(host('Client').dns.resolveA('www.schule.de')).rejects.toThrow(/Rekursionstiefe/);
		});

		it('bricht eine Schleife zwischen zwei rekursiv auflösenden Servern ab', async () => {
			new NetworkBuilder()
				.host({ name: 'Client', ip: '192.168.1.1', dns: '192.168.1.53' })
				.host({
					name: 'D1',
					ip: '192.168.1.53',
					apps: [
						dnsApp([NS('schule.de', 'ns2.de'), A('ns2.de', '192.168.1.54')], { recursive: true })
					]
				})
				.host({
					name: 'D2',
					ip: '192.168.1.54',
					apps: [
						dnsApp([NS('schule.de', 'ns1.de'), A('ns1.de', '192.168.1.53')], { recursive: true })
					]
				})
				.switch('S1')
				.cable('Client', 'S1')
				.cable('D1', 'S1')
				.cable('D2', 'S1')
				.start();
			await expect(host('Client').dns.resolveA('www.schule.de')).rejects.toThrow(/Rekursionstiefe/);
		});

		it('delegiert nur echte Subdomains (meineschule.de gehört nicht zu schule.de)', async () => {
			new NetworkBuilder()
				.host({ name: 'Client', ip: '192.168.1.1', dns: '192.168.1.53' })
				.host({
					name: 'D1',
					ip: '192.168.1.53',
					apps: [dnsApp([NS('schule.de', 'ns.schule.de'), A('ns.schule.de', '192.168.1.54')])]
				})
				.host({
					name: 'D2',
					ip: '192.168.1.54',
					apps: [dnsApp([A('meineschule.de', '1.2.3.4'), A('www.schule.de', '5.6.7.8')])]
				})
				.switch('S1')
				.cable('Client', 'S1')
				.cable('D1', 'S1')
				.cable('D2', 'S1')
				.start();
			await expect(host('Client').dns.resolveA('meineschule.de')).rejects.toThrow(/NXDOMAIN/);
			expect(await host('Client').dns.resolveA('www.schule.de')).toBe('5.6.7.8');
		});
	});
});
