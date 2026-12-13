import { afterEach, describe, expect, it } from 'vitest';
import {
	ConnectionRefusedError,
	TCP_MSS,
	type TCPConnection
} from '$lib/engine/services/TCPService';
import { NetworkBuilder, host, stopAll, waitFor } from './network';

afterEach(stopAll);

function lan(options: { echo?: boolean; echoPort?: number; serverAddress?: string } = {}) {
	return new NetworkBuilder()
		.host({
			name: 'Client',
			ip: '192.168.1.1',
			dns: '192.168.1.53',
			apps: [
				{
					type: 'simple-client',
					content: { serverAddress: options.serverAddress ?? '192.168.1.2', serverPort: 7 }
				}
			]
		})
		.host({
			name: 'Server',
			ip: '192.168.1.2',
			apps:
				options.echo === false
					? []
					: [{ type: 'echo-server', content: { port: options.echoPort ?? 7, serverRunning: true } }]
		})
		.host({
			name: 'DNS',
			ip: '192.168.1.53',
			apps: [
				{
					type: 'dns',
					content: {
						serverRunning: true,
						recursiveResolution: false,
						records: [{ uuid: '1', type: 'A', domain: 'echo.schule.de', ip: '192.168.1.2' }]
					}
				}
			]
		})
		.switch('S1')
		.cable('Client', 'S1')
		.cable('Server', 'S1')
		.cable('DNS', 'S1');
}

/** Öffnet eine rohe TCP-Verbindung und liefert Verbindung bzw. Fehler. */
function connect(from = host('Client'), ip = '192.168.1.2', port = 7) {
	return new Promise<TCPConnection>((resolve, reject) => {
		from.tcp.connect(ip, port, resolve, reject);
	});
}

describe('Echo-Server und einfacher Client', () => {
	it('schickt Nachrichten unverändert zurück', async () => {
		lan().start();
		const client = host('Client').simpleClientState();
		await client.connect(7);
		await waitFor(() => client.connectionStatus === 'connected');
		client.send('Hallo Welt');
		client.send('Äöü ß € 🙂');
		await waitFor(() => client.log.filter((l) => l.type === 'received').length === 2);
		expect(client.log.filter((l) => l.type === 'received').map((l) => l.message)).toEqual([
			'Hallo Welt',
			'Äöü ß € 🙂'
		]);
		const echo = host('Server').echoServer;
		expect(echo.log.filter((l) => l.type === 'echo').map((l) => l.message)).toEqual([
			'Hallo Welt',
			'Äöü ß € 🙂'
		]);
		expect(echo.connections.size).toBe(1);
	});

	it('löst den Servernamen per DNS auf', async () => {
		lan({ serverAddress: 'echo.schule.de' }).start();
		const client = host('Client').simpleClientState();
		await client.connect(7);
		await waitFor(() => client.connectionStatus === 'connected');
		expect(client.log[0].message).toBe('Verbunden mit 192.168.1.2:7');
	});

	it('meldet unbekannte Servernamen', async () => {
		lan({ serverAddress: 'falsch.schule.de' }).start();
		const client = host('Client').simpleClientState();
		await client.connect(7);
		expect(client.connectionStatus).toBe('disconnected');
		expect(client.log.at(-1)).toMatchObject({ type: 'error' });
		expect(client.log.at(-1)!.message).toMatch(/NXDOMAIN/);
	});

	it('ignoriert leere Nachrichten und Senden ohne Verbindung', async () => {
		lan().start();
		const client = host('Client').simpleClientState();
		client.send('ohne Verbindung');
		expect(client.log.at(-1)).toEqual({
			type: 'error',
			message: 'Es besteht keine Verbindung zum Server.'
		});
		await client.connect(7);
		await waitFor(() => client.connectionStatus === 'connected');
		const before = client.log.length;
		client.send('');
		expect(client.log.length).toBe(before);
	});

	it('meldet „Verbindung abgelehnt“, wenn auf dem Port kein Dienst läuft (RST)', async () => {
		lan({ echoPort: 8 }).start();
		const client = host('Client').simpleClientState();
		await client.connect(7);
		await waitFor(() => client.connectionStatus === 'disconnected' && client.log.length > 0);
		expect(client.log.at(-1)!.type).toBe('error');
		await expect(connect()).rejects.toBeInstanceOf(ConnectionRefusedError);
	});

	it('meldet einen Fehler, wenn der Server nicht existiert', async () => {
		lan({ serverAddress: '192.168.1.99' }).start();
		const client = host('Client').simpleClientState();
		await client.connect(7);
		await waitFor(() => client.connectionStatus === 'disconnected' && client.log.length > 0, 15000);
		expect(client.log.at(-1)!.type).toBe('error');
	});

	it('trennt die Verbindung sauber (beide Seiten)', async () => {
		lan().start();
		const client = host('Client').simpleClientState();
		await client.connect(7);
		await waitFor(() => client.connectionStatus === 'connected');
		client.disconnect();
		await waitFor(() => client.connectionStatus === 'disconnected');
		await waitFor(() => host('Server').echoServer.connections.size === 0);
		expect(client.log.at(-1)!.type).toBe('disconnected');
	});

	it('beendet offene Verbindungen, wenn der Server gestoppt wird', async () => {
		lan().start();
		const client = host('Client').simpleClientState();
		await client.connect(7);
		await waitFor(() => client.connectionStatus === 'connected');
		host('Server').echoServer.stop();
		await waitFor(() => client.connectionStatus === 'disconnected');
		// danach werden neue Verbindungen abgelehnt
		await expect(connect()).rejects.toBeInstanceOf(ConnectionRefusedError);
	});

	it('kann einen Verbindungsaufbau abbrechen', async () => {
		lan({ serverAddress: '192.168.1.99' }).start();
		const client = host('Client').simpleClientState();
		const connecting = client.connect(7);
		client.disconnect();
		await connecting;
		expect(client.connectionStatus).not.toBe('connected');
	});

	it('verhindert doppelten Start und doppelt belegte Ports', () => {
		lan().start();
		const server = host('Server');
		expect(() => server.echoServer.start(7)).toThrow(/läuft bereits/);
		expect(() => server.tcp.listen(7, () => {})).toThrow(/bereits belegt/);
		expect(() => server.tcp.listen(0, () => {})).toThrow(RangeError);
		expect(() => server.tcp.listen(65536, () => {})).toThrow(RangeError);
		expect(() => server.tcp.listen(1.5, () => {})).toThrow(RangeError);
		expect(() => host('Client').tcp.connect('192.168.1.2', 0, () => {})).toThrow(RangeError);
	});

	it('setzt beim Schließen der App den Zustand zurück', async () => {
		lan().start();
		const server = host('Server');
		server.currentApp = 'echo-server';
		server.closeCurrentApp();
		expect(server.echoServer.serverRunning).toBe(false);
		expect(server.echoServer.port).toBe(55555);
		expect(server.apps.some((a) => a.type === 'echo-server')).toBe(false);
		await expect(connect()).rejects.toBeInstanceOf(ConnectionRefusedError);
	});
});

describe('TCP', () => {
	it('zerlegt große Daten in Segmente (MSS) und setzt sie fehlerfrei wieder zusammen', async () => {
		lan().start();
		const connection = await connect();
		const data = new Uint8Array(TCP_MSS * 3 + 17).map((_, i) => i % 251);
		const received: Uint8Array[] = [];
		connection.onData((chunk) => received.push(chunk));
		connection.send(data);
		await waitFor(() => received.reduce((n, c) => n + c.length, 0) >= data.length, 15000);
		expect(Math.max(...received.map((c) => c.length))).toBeLessThanOrEqual(TCP_MSS);
		const joined = new Uint8Array(received.reduce((n, c) => n + c.length, 0));
		let offset = 0;
		for (const chunk of received) {
			joined.set(chunk, offset);
			offset += chunk.length;
		}
		expect(joined).toEqual(data);
	});

	it('vergibt unterschiedliche Quellports für parallele Verbindungen', async () => {
		lan().start();
		const [a, b] = await Promise.all([connect(), connect()]);
		expect(a.localPort).not.toBe(b.localPort);
		expect(a.localPort).toBeGreaterThanOrEqual(49152);
		await waitFor(() => host('Server').echoServer.connections.size === 2);
	});

	it('meldet „Netz nicht erreichbar“ über Router ohne passende Route', async () => {
		new NetworkBuilder()
			.host({ name: 'Client', ip: '10.0.1.10', gateway: '10.0.1.1' })
			.router({ name: 'R1', interfaces: [{ ip: '10.0.1.1' }, { ip: '10.0.2.1' }] })
			.cable('Client', 'R1:0')
			.start();
		await expect(connect(host('Client'), '172.16.0.1', 80)).rejects.toThrow();
	});
});
