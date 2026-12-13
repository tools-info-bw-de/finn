import { describe, expect, it } from 'vitest';
import {
	generateRandomMac,
	getSubnetAddress,
	intToIp,
	ipToInt,
	isSameSubnet,
	isValidIPv4,
	isValidNetmask
} from '$lib/engine/helpers';

describe('IPv4-Adressen', () => {
	it.each(['0.0.0.0', '10.0.0.1', '192.168.178.254', '255.255.255.255'])('%s ist gültig', (ip) =>
		expect(isValidIPv4(ip)).toBe(true)
	);

	it.each([
		'',
		'1.2.3',
		'1.2.3.4.5',
		'256.1.1.1',
		'1.2.3.-1',
		'01.2.3.4', // führende Null
		'1.2.3.4 ',
		' 1.2.3.4',
		'a.b.c.d',
		'1..2.3',
		'1.2.3.4/24'
	])('"%s" ist ungültig', (ip) => expect(isValidIPv4(ip)).toBe(false));

	it('rechnet zwischen Text und Zahl um (auch an den Grenzen)', () => {
		expect(ipToInt('0.0.0.0')).toBe(0);
		expect(ipToInt('255.255.255.255')).toBe(0xffffffff);
		expect(ipToInt('192.168.1.10')).toBe(0xc0a8010a);
		expect(intToIp(0xc0a8010a)).toBe('192.168.1.10');
		expect(intToIp(ipToInt('128.0.0.1'))).toBe('128.0.0.1');
	});
});

describe('Netzmasken', () => {
	it.each([
		'255.255.255.0',
		'255.255.0.0',
		'255.255.255.252',
		'255.255.255.255',
		'0.0.0.0',
		'255.128.0.0'
	])('%s ist gültig', (mask) => expect(isValidNetmask(mask)).toBe(true));

	it.each([
		'255.0.255.0',
		'255.255.255.1',
		'0.255.255.255',
		'255.255.254.255',
		'255.255.256.0',
		''
	])('%s ist ungültig (keine zusammenhängenden Einsen)', (mask) =>
		expect(isValidNetmask(mask)).toBe(false)
	);
});

describe('Subnetze', () => {
	it('berechnet die Netzadresse', () => {
		expect(getSubnetAddress('192.168.1.130', '255.255.255.128')).toBe('192.168.1.128');
		expect(getSubnetAddress('10.20.30.40', '255.0.0.0')).toBe('10.0.0.0');
		expect(getSubnetAddress('200.1.2.3', '255.255.255.255')).toBe('200.1.2.3');
		expect(getSubnetAddress('200.1.2.3', '0.0.0.0')).toBe('0.0.0.0');
	});

	it('erkennt dasselbe Subnetz (auch bei Adressen über 128.0.0.0)', () => {
		expect(isSameSubnet('192.168.1.1', '192.168.1.254', '255.255.255.0')).toBe(true);
		expect(isSameSubnet('192.168.1.1', '192.168.2.1', '255.255.255.0')).toBe(false);
		expect(isSameSubnet('192.168.1.1', '192.168.1.129', '255.255.255.128')).toBe(false);
		expect(isSameSubnet('10.0.0.1', '10.255.0.1', '255.0.0.0')).toBe(true);
		expect(isSameSubnet('127.0.0.1', '8.8.8.8', '255.255.255.0')).toBe(true); // localhost
	});
});

describe('MAC-Adressen', () => {
	it('erzeugt zufällige MAC-Adressen im Format XX:XX:XX:XX:XX:XX', () => {
		const macs = Array.from({ length: 50 }, generateRandomMac);
		for (const mac of macs) expect(mac).toMatch(/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/);
		expect(new Set(macs).size).toBe(50);
	});
});
