import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	LoadStateError,
	autosave,
	loadError,
	loadState,
	restoreAutosave,
	saveState,
	stopSimulation
} from '$lib/engine/saveLoadState.svelte';
import { nodes } from '$lib/states/nodes.svelte';
import { cables } from '$lib/states/cables.svelte';
import { certificateAuthority } from '$lib/states/certificateAuthority.svelte';
import { NetworkBuilder, host, ping, router, startSimulation, stopAll } from './network';

afterEach(stopAll);

/** Ein Netz mit allen Apps und möglichst vielen Einstellungen */
function fullNetwork() {
	new NetworkBuilder()
		.host({
			name: 'Server',
			ip: '10.0.1.10',
			gateway: '10.0.1.1',
			dns: '10.0.1.10',
			dhcpServer: {
				enabled: true,
				rangeStart: '10.0.1.100',
				rangeEnd: '10.0.1.150',
				gateway: '10.0.1.1',
				dns: '10.0.1.10',
				staticLeases: [{ mac: 'AA:BB:CC:DD:EE:FF', ip: '10.0.1.99' }]
			},
			apps: [
				{
					type: 'dns',
					content: {
						serverRunning: true,
						recursiveResolution: true,
						records: [
							{ uuid: 'r1', type: 'A', domain: 'www.schule.de', ip: '10.0.1.10' },
							{ uuid: 'r2', type: 'MX', domain: 'schule.de', mxDomain: 'www.schule.de' }
						]
					}
				},
				{ type: 'web-server', content: { serverRunning: true } },
				{ type: 'echo-server', content: { port: 4711, serverRunning: true } },
				{
					type: 'email-server',
					content: {
						domain: 'schule.de',
						serverRunning: true,
						accounts: [{ uuid: 'a1', username: 'anna', password: 'geheim' }]
					}
				}
			]
		})
		.host({
			name: 'Client',
			type: 'notebook',
			useDHCP: true,
			apps: [
				{ type: 'terminal', content: {} },
				{ type: 'web-browser', content: { url: 'https://www.schule.de/', trustRootCA: false } },
				{ type: 'simple-client', content: { serverAddress: 'www.schule.de', serverPort: 4711 } },
				{
					type: 'email-client',
					content: {
						account: {
							name: 'Anna',
							email: 'anna@schule.de',
							server: 'www.schule.de',
							username: 'anna',
							password: 'geheim'
						}
					}
				},
				{ type: 'editor', content: { path: '/home/notiz.txt', draft: 'Entwurf' } }
			]
		})
		.host({ name: 'Remote', ip: '10.0.2.10', gateway: '10.0.2.1' })
		.switch('S1')
		.router({
			name: 'R1',
			interfaces: [
				{ ip: '10.0.1.1' },
				{ ip: '10.0.2.1' },
				{ ip: '172.16.0.1', netmask: '255.255.0.0' }
			],
			routes: [{ subnet: '192.168.0.0', netmask: '255.255.0.0', nextHop: '172.16.0.2', iface: 2 }]
		})
		.cable('Server', 'S1')
		.cable('Client', 'S1')
		.cable('S1', 'R1:0')
		.cable('R1:1', 'Remote')
		.start();

	const server = host('Server');
	server.webServer.useVHosts = true;
	server.webServer.addVHost('blog.schule.de', 'blog');
	server.webServer.enableHttps('www.schule.de, blog.schule.de');
	server.fileSystem.writeFile('/var/www/html/index.html', '<h1>Eigene Seite</h1>');
	server.fileSystem.writeFile('/var/www/html/bild.bin', new Uint8Array([0, 1, 2, 255]));
	server.fileSystem.deleteFile('/var/www/html/style.css');
	server.fileSystem.mkdir('/home/leer');
	host('Client').fileSystem.writeFile('/home/notiz.txt', 'Text');
	host('Client').currentApp = 'web-browser';
}

describe('Speichern und Laden', () => {
	it('liefert nach Speichern → Laden → Speichern denselben Zustand', () => {
		fullNetwork();
		const first = saveState();
		loadState(first);
		const second = saveState();
		expect(JSON.parse(second)).toEqual(JSON.parse(first));
	});

	it('stellt alle Einstellungen der Geräte und Apps wieder her', () => {
		fullNetwork();
		const saved = saveState();
		stopAll();
		expect(nodes).toHaveLength(0);
		loadState(saved);
		startSimulation();

		expect(nodes).toHaveLength(5);
		expect(cables).toHaveLength(4);
		const server = host('Server');
		expect(server.dnsState().records).toHaveLength(2);
		expect(server.dnsState().recursiveResolution).toBe(true);
		expect(server.webServer.serverRunning).toBe(true);
		expect(server.webServer.httpsEnabled).toBe(true);
		expect(server.webServer.vhosts.map((v) => v.hostname)).toEqual(['blog.schule.de']);
		expect(server.webServer.certificateNames).toEqual(['www.schule.de', 'blog.schule.de']);
		expect(server.echoServer.port).toBe(4711);
		expect(server.echoServer.serverRunning).toBe(true);
		expect(server.emailServer.serverRunning).toBe(true);
		expect(server.emailServer.accounts.map((a) => a.username)).toEqual(['anna']);
		expect(server.dhcp.server.staticLeases).toEqual([
			{ mac: 'AA:BB:CC:DD:EE:FF', ip: '10.0.1.99' }
		]);
		expect(server.fileSystem.readFile('/var/www/html/index.html')).toBe('<h1>Eigene Seite</h1>');
		expect(server.fileSystem.readFile('/var/www/html/bild.bin')).toEqual(
			new Uint8Array([0, 1, 2, 255])
		);
		expect(server.fileSystem.isFile('/var/www/html/style.css')).toBe(false);
		expect(server.fileSystem.isFile('/var/www/html/finn-network.jpg')).toBe(true);
		expect(server.fileSystem.isDirectory('/home/leer')).toBe(true);

		const client = host('Client');
		expect(client.type).toBe('notebook');
		expect(client.useDHCP).toBe(true);
		expect(client.currentApp).toBe('web-browser');
		expect(client.webBrowser.url).toBe('https://www.schule.de/');
		expect(client.webBrowser.trustRootCA).toBe(false);
		expect(client.simpleClientState().serverPort).toBe(4711);
		expect(client.emailClient.account?.email).toBe('anna@schule.de');
		expect(client.editorState()).toEqual({ path: '/home/notiz.txt', draft: 'Entwurf' });

		const r1 = router('R1');
		expect(r1.interfaces.map((i) => i.networkLayer.config.ipAddress)).toEqual([
			'10.0.1.1',
			'10.0.2.1',
			'172.16.0.1'
		]);
		expect(
			r1.routingTable.some((r) => r.subnet === '192.168.0.0' && r.nextHop === '172.16.0.2')
		).toBe(true);
	});

	it('übernimmt Zertifikat und CA, sodass HTTPS ohne Warnung weiterläuft', () => {
		fullNetwork();
		const ca = { ...certificateAuthority.key! };
		const certificate = host('Server').webServer.certificate;
		const saved = saveState();
		stopAll();
		expect(certificateAuthority.key).toBeNull();
		loadState(saved);
		expect(certificateAuthority.key).toEqual(ca);
		expect(host('Server').webServer.certificate).toEqual(certificate);
	});

	it('funktioniert das Netz nach dem Laden (DHCP, Routing)', async () => {
		fullNetwork();
		loadState(saveState());
		startSimulation();
		expect((await ping(host('Server'), '10.0.2.10')).kind).toBe('reply');
	});

	it('speichert automatisch erzeugte Routingtabellen nicht mit', () => {
		new NetworkBuilder()
			.router({ name: 'R', interfaces: [{ ip: '10.0.0.1' }, { ip: '10.0.1.1' }] })
			.start();
		const saved = JSON.parse(saveState());
		expect(saved.nodes[0].routingTable).toBeUndefined();
	});

	it.each([
		['{kaputt', /kein gültiges JSON/],
		['', /kein gültiges JSON/],
		['null', /keine finn-Datei/],
		['[]', /keine finn-Datei/],
		['{"nodes": []}', /keine finn-Datei/],
		['{"nodes": [42], "cables": []}', /Gerät Nr\. 1 ist ungültig/],
		[
			'{"nodes": [{"uuid": "x", "name": "Toaster", "type": "toaster"}], "cables": []}',
			/„Toaster“ hat den unbekannten Typ „toaster“/
		],
		[
			'{"nodes": [{"uuid": "x", "name": "PC", "type": "desktop"}], "cables": []}',
			/Bei Rechner „PC“ fehlt „mac“/
		],
		[
			'{"nodes": [{"uuid": "r", "name": "R", "type": "router"}], "cables": []}',
			/Router „R“ fehlen die Schnittstellen/
		],
		[
			'{"nodes": [{"uuid": "s", "name": "S", "type": "switch"}, {"uuid": "s", "name": "S2", "type": "switch"}], "cables": []}',
			/„S2“ ist doppelt vergeben/
		],
		[
			'{"nodes": [{"uuid": "s", "name": "S", "type": "switch"}], "cables": [{"fromNodeUuid": "s", "toNodeUuid": "weg"}]}',
			/Kabel Nr\. 1 ist mit einem Gerät verbunden, das es nicht gibt/
		],
		[
			'{"nodes": [{"uuid": "s", "name": "S", "type": "switch"}], "cables": [{"fromNodeUuid": "s", "toNodeUuid": "s"}]}',
			/verbindet „S“ mit sich selbst/
		]
	])('meldet fehlerhafte Datei %s verständlich und behält das aktuelle Netz', (file, message) => {
		fullNetwork();
		const before = saveState();
		const error = (() => {
			try {
				loadState(file);
			} catch (e) {
				return e;
			}
		})();
		expect(error).toBeInstanceOf(LoadStateError);
		expect((error as Error).message).toMatch(message);
		expect(JSON.parse(saveState())).toEqual(JSON.parse(before));
	});

	it('meldet Kabel an nicht vorhandenen oder doppelt belegten Anschlüssen', () => {
		const pc = (uuid: string) => ({
			uuid,
			name: uuid,
			type: 'desktop',
			mac: 'AA:00:00:00:00:01',
			ip: '',
			netmask: '',
			dataLinkLayerUuid: `${uuid}-dl`
		});
		const file = (cables: object[]) =>
			JSON.stringify({ nodes: [pc('A'), pc('B'), pc('C')], cables });
		expect(() =>
			loadState(file([{ fromNodeUuid: 'A', fromEndpointUuid: 'falsch', toNodeUuid: 'B' }]))
		).toThrow(/Anschluss von „A“, den es nicht gibt/);
		expect(() =>
			loadState(
				file([
					{ fromNodeUuid: 'A', toNodeUuid: 'B' },
					{ fromNodeUuid: 'A', toNodeUuid: 'C' }
				])
			)
		).toThrow(/An einem Anschluss von „A“ stecken mehrere Kabel/);
		expect(nodes).toHaveLength(0);
	});

	it('stellt das bisherige Netz wieder her, wenn der Aufbau trotz Prüfung scheitert', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		fullNetwork();
		const before = saveState();
		// Dateisystem mit ungültiger Liste gelöschter Dateien -> Aufbau scheitert erst unterwegs
		const file = JSON.stringify({
			nodes: [
				{ uuid: 's', name: 'S', type: 'switch' },
				{
					uuid: 'p',
					name: 'PC',
					type: 'desktop',
					mac: 'AA:00:00:00:00:01',
					ip: '',
					netmask: '',
					dataLinkLayerUuid: 'p-dl',
					fileSystem: { deleted: 5 }
				}
			],
			cables: []
		});
		expect(() => loadState(file)).toThrow(/bisherige Netz bleibt erhalten/);
		expect(JSON.parse(saveState())).toEqual(JSON.parse(before));
		error.mockRestore();
	});

	it('lädt Dateien ohne Ansicht (canvas) mit Standardansicht', () => {
		loadState('{"nodes": [{"uuid": "s", "name": "S", "type": "switch"}], "cables": []}');
		expect(nodes).toHaveLength(1);
	});

	it('lädt Hosts auch ohne optionale Felder (ältere Dateien)', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		loadState(
			JSON.stringify({
				canvas: { pan: { x: 0, y: 0 }, zoom: 1 },
				nodes: [
					{
						uuid: 'h1',
						type: 'desktop',
						name: 'Alt',
						x: 1,
						y: 2,
						mac: 'AA:00:00:00:00:01',
						ip: '10.0.0.1',
						netmask: '255.255.255.0',
						gateway: '',
						dataLinkLayerUuid: 'd1'
					},
					{ uuid: 's1', type: 'switch', name: 'S', x: 0, y: 0 }
				],
				cables: [{ cableuuid: 'c1', fromNodeUuid: 'h1', fromEndpointUuid: 'd1', toNodeUuid: 's1' }]
			})
		);
		expect(error).not.toHaveBeenCalled();
		error.mockRestore();
		expect(nodes.map((n) => n.name)).toEqual(['Alt', 'S']);
		expect(cables).toHaveLength(1);
		expect(host('Alt').apps).toEqual([]);
	});

	it('setzt beim Beenden der Simulation Laufzeitdaten zurück, behält aber die Konfiguration', async () => {
		fullNetwork();
		expect((await ping(host('Server'), '10.0.2.10')).kind).toBe('reply');
		expect(Object.keys(host('Server').arpService.table)).not.toHaveLength(0);
		stopSimulation();
		expect(Object.keys(host('Server').arpService.table)).toHaveLength(0);
		expect(host('Server').config.ipAddress).toBe('10.0.1.10');
		expect(host('Server').webServer.httpsEnabled).toBe(true);
	});
});

describe('Automatisches Speichern', () => {
	let storage: Record<string, string>;

	beforeEach(() => {
		storage = {};
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => storage[key] ?? null,
			setItem: (key: string, value: string) => (storage[key] = value),
			removeItem: (key: string) => delete storage[key]
		});
	});

	afterEach(() => vi.unstubAllGlobals());

	it('speichert im localStorage und stellt das Netz wieder her', () => {
		fullNetwork();
		autosave();
		const saved = storage['finn-autosave'];
		expect(saved).toBeTruthy();
		stopAll();
		restoreAutosave();
		expect(nodes).toHaveLength(5);
		expect(JSON.parse(saveState())).toEqual(JSON.parse(saved));
	});

	it('übersteht gesperrten oder vollen Speicher', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('gesperrt');
			},
			setItem: () => {
				throw new Error('QuotaExceededError');
			}
		});
		fullNetwork();
		expect(() => autosave()).not.toThrow();
		expect(() => restoreAutosave()).not.toThrow();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it('meldet eine beschädigte Sicherung und startet mit leerem Netz', () => {
		storage['finn-autosave'] = '{"nodes": "kaputt"}';
		restoreAutosave();
		expect(nodes).toHaveLength(0);
		expect(loadError.title).toBe('Letztes Netz konnte nicht wiederhergestellt werden');
		expect(loadError.message).toMatch(/keine finn-Datei/);
		loadError.message = '';
	});
});
