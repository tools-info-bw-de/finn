import { describe, expect, it } from 'vitest';
import { FileSystem, base64ToBytes, bytesToBase64 } from '$lib/engine/FileSystem.svelte';

describe('Pfade', () => {
	it('normalisiert Pfade und bleibt unterhalb der Wurzel', () => {
		expect(FileSystem.normalize('')).toBe('/');
		expect(FileSystem.normalize('a//b/./c/')).toBe('/a/b/c');
		expect(FileSystem.normalize('/a/b/../../..//c')).toBe('/c');
		expect(FileSystem.join('/var/www', '../../etc/passwd')).toBe('/etc/passwd');
		expect(FileSystem.dirname('/a/b/c.txt')).toBe('/a/b');
		expect(FileSystem.dirname('/a')).toBe('/');
		expect(FileSystem.dirname('/')).toBe('/');
	});

	it('kodiert Binärdaten verlustfrei als Base64', () => {
		const data = Uint8Array.from({ length: 256 }, (_, i) => i);
		expect(base64ToBytes(bytesToBase64(data))).toEqual(data);
		expect(bytesToBase64(new Uint8Array())).toBe('');
	});
});

describe('Dateisystem', () => {
	it('legt Elternverzeichnisse automatisch an und liest Dateien', () => {
		const fs = new FileSystem();
		fs.writeFile('/a/b/c.txt', 'Hallo');
		expect(fs.isDirectory('/a')).toBe(true);
		expect(fs.isDirectory('/a/b/')).toBe(true);
		expect(fs.isFile('/a/b/c.txt')).toBe(true);
		expect(fs.readFile('a/b/../b/c.txt')).toBe('Hallo');
		expect(fs.readFile('/fehlt')).toBeUndefined();
	});

	it('löscht Verzeichnisse samt Inhalt, aber nie die Wurzel', () => {
		const fs = new FileSystem();
		fs.writeFile('/a/b/c.txt', '1');
		fs.writeFile('/ab/d.txt', '2'); // gleiches Präfix, anderer Ordner
		fs.deleteDirectory('/a');
		expect(fs.isFile('/a/b/c.txt')).toBe(false);
		expect(fs.isDirectory('/a')).toBe(false);
		expect(fs.isFile('/ab/d.txt')).toBe(true);
		fs.deleteDirectory('/');
		expect(fs.isDirectory('/')).toBe(true);
		expect(fs.isFile('/ab/d.txt')).toBe(true);
	});

	it('verschiebt Dateien und Verzeichnisse', () => {
		const fs = new FileSystem();
		fs.writeFile('/a/x.txt', 'x');
		fs.writeFile('/a/sub/y.txt', 'y');
		fs.move('/a/x.txt', '/b/x2.txt');
		expect(fs.readFile('/b/x2.txt')).toBe('x');
		expect(fs.isFile('/a/x.txt')).toBe(false);
		fs.move('/a', '/c');
		expect(fs.readFile('/c/sub/y.txt')).toBe('y');
		expect(fs.isDirectory('/a')).toBe(false);
		expect(fs.isDirectory('/c/sub')).toBe(true);
	});

	it('verhindert unmögliche Verschiebungen', () => {
		const fs = new FileSystem();
		fs.writeFile('/a/x.txt', 'x');
		fs.writeFile('/b.txt', 'b');
		expect(() => fs.move('/', '/x')).toThrow(/Wurzelverzeichnis/);
		expect(() => fs.move('/a/x.txt', '/b.txt')).toThrow(/existiert bereits/);
		expect(() => fs.move('/a/x.txt', '/b.txt/x.txt')).toThrow(/ist eine Datei/);
		expect(() => fs.move('/gibtsnicht', '/y')).toThrow(/existiert nicht/);
		expect(() => fs.move('/a', '/a/innen')).toThrow(/in sich selbst/);
		fs.move('/a', '/a'); // gleiche Stelle: nichts passiert
		expect(fs.readFile('/a/x.txt')).toBe('x');
	});

	it('speichert nur Abweichungen von den Standarddateien und stellt sie wieder her', () => {
		const defaults = { '/web/index.html': '<h1>Start</h1>', '/web/style.css': 'body{}' };
		const fs = new FileSystem();
		fs.installDefaults(defaults);
		expect(fs.toJSON()).toEqual({});

		fs.writeFile('/web/index.html', '<h1>Geändert</h1>');
		fs.deleteFile('/web/style.css');
		fs.writeFile('/web/bild.bin', new Uint8Array([1, 2, 3]));
		fs.mkdir('/leer');
		const saved = fs.toJSON();
		expect(saved).toEqual({
			files: { '/web/index.html': '<h1>Geändert</h1>', '/web/bild.bin': { base64: 'AQID' } },
			deleted: ['/web/style.css'],
			directories: ['/leer']
		});

		const restored = new FileSystem();
		restored.setDefaults(defaults);
		restored.load(JSON.parse(JSON.stringify(saved)));
		expect(restored.readFile('/web/index.html')).toBe('<h1>Geändert</h1>');
		expect(restored.isFile('/web/style.css')).toBe(false);
		expect(restored.readFile('/web/bild.bin')).toEqual(new Uint8Array([1, 2, 3]));
		expect(restored.isDirectory('/leer')).toBe(true);
	});

	it('entfernt beim Laden Verzeichnisse, die nur durch gelöschte Standarddateien existierten', () => {
		const defaults = { '/web/sub/a.txt': 'a' };
		const fs = new FileSystem();
		fs.setDefaults(defaults);
		fs.load({ deleted: ['/web/sub/a.txt'] });
		expect(fs.isDirectory('/web/sub')).toBe(false);
		expect(fs.isDirectory('/web')).toBe(false);
	});

	it('vergisst beim Entfernen eines Baums auch dessen Standarddateien', () => {
		const fs = new FileSystem();
		fs.installDefaults({ '/var/www/html/index.html': 'x' });
		fs.removeTree('/var/www');
		expect(fs.isDirectory('/var')).toBe(false);
		expect(fs.toJSON()).toEqual({}); // nicht als "gelöscht" gespeichert
	});
});
