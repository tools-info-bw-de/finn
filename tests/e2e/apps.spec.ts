import type { Page } from '@playwright/test';
import {
	expect,
	lanState,
	openApp,
	openHostWindow,
	openPage,
	play,
	preloadNetwork,
	test
} from './fixtures';

/** Text des sichtbaren Terminals */
const terminalText = (page: Page) =>
	page
		.locator('.xterm-rows')
		.last()
		.evaluate((rows) => [...rows.children].map((row) => row.textContent?.trimEnd()).join('\n'));

async function runCommand(page: Page, command: string) {
	await page.locator('.xterm-helper-textarea').last().focus();
	await page.keyboard.type(command);
	await page.keyboard.press('Enter');
}

/** Schließt das zuletzt geöffnete Fenster (die Apps laufen weiter) */
async function closeWindow(page: Page) {
	const count = await page.locator('.window-header').count();
	await page.locator('.window-header .close-btn').last().click();
	await expect(page.locator('.window-header')).toHaveCount(count - 1);
}

test.beforeEach(async ({ context, page }) => {
	await preloadNetwork(context, lanState());
	await openPage(page);
	await play(page);
});

test.describe('Apps im Ausführen-Modus', () => {
	test('Terminal: Begrüßung, Fokus, ping und unbekannte Befehle', async ({ page, pageErrors }) => {
		await openHostWindow(page, 'PC1');
		await openApp(page, null, 'Terminal');
		await expect.poll(() => terminalText(page)).toContain('Verfügbare Befehle: arp, clear, exit');
		// Cursor steht direkt im Terminal
		await expect(page.locator('.xterm-helper-textarea').last()).toBeFocused();

		await runCommand(page, 'ping 192.168.0.2');
		await expect.poll(() => terminalText(page), { timeout: 30_000 }).toContain('4 received');

		await runCommand(page, 'gibtsnicht');
		await expect.poll(() => terminalText(page)).toMatch(/gibtsnicht/);

		await runCommand(page, 'clear');
		await expect.poll(() => terminalText(page)).not.toContain('4 received');
		expect(pageErrors).toEqual([]);
	});

	test('Terminal: Strg+C bricht einen laufenden ping ab', async ({ page }) => {
		await openHostWindow(page, 'PC1');
		await openApp(page, null, 'Terminal');
		await runCommand(page, 'ping 192.168.0.2');
		await expect.poll(() => terminalText(page)).toContain('icmp_seq=1');
		await page.keyboard.press('Control+C');
		await expect.poll(() => terminalText(page)).toContain('ping statistics');
		expect(await terminalText(page)).not.toContain('4 packets transmitted');
	});

	test('DNS-Server, Webserver und Browser zusammen', async ({ page, pageErrors }) => {
		// DNS-Eintrag anlegen und Server starten
		await openHostWindow(page, 'DNS');
		await openApp(page, null, 'DNS');
		const dns = page.locator('.window:has(.startMenuButton)').last();
		await dns.locator('[id$="-aDomain"]').fill('www.schule.de');
		await dns.locator('[id$="-aIP"]').fill('192.168.0.2');
		await dns.getByRole('button', { name: 'Eintrag hinzufügen' }).click();
		await expect(dns.locator('tbody tr', { hasText: 'www.schule.de' })).toBeVisible();
		await dns.locator('[id$="-runningSwitch"]').check();
		await closeWindow(page);

		// Webserver auf PC2
		await openHostWindow(page, 'PC2');
		await openApp(page, 'WWW', 'Webserver');
		await page.locator('[id$="-runningSwitchWeb"]').last().check();
		await closeWindow(page);

		// Browser auf PC1
		await openHostWindow(page, 'PC1');
		await openApp(page, 'WWW', 'Webbrowser');
		const address = page.locator('input[placeholder="http://"]').last();
		await address.fill('www.schule.de');
		await address.press('Enter');
		const frame = page.frameLocator('.window iframe').last();
		await expect(frame.locator('h1')).toBeVisible({ timeout: 30_000 });

		// Während die Seite noch Dateien lädt: Enter startet sofort einen neuen Aufruf
		const browserWindow = page.locator('.window:has(.startMenuButton)').last();
		await expect(browserWindow.getByRole('button', { name: 'Abbrechen' })).toBeVisible();
		await address.fill('gibtsnicht.schule.de');
		await address.press('Enter');
		await expect(browserWindow).toContainText('Server nicht gefunden', { timeout: 30_000 });

		// Abbrechen: Button während des Ladens, danach wieder „Start“
		await address.fill('www.schule.de');
		await address.press('Enter');
		await browserWindow.getByRole('button', { name: 'Abbrechen' }).click();
		await expect(browserWindow.locator('form button[type="submit"]')).toHaveText('Start');
		await expect(browserWindow.getByRole('button', { name: 'Abbrechen' })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test('Löschen einer App nur nach Rückfrage', async ({ page }) => {
		const window = await openHostWindow(page, 'DNS');
		await openApp(page, null, 'DNS');
		await window.locator('[id$="-aDomain"]').fill('a.de');
		await window.locator('[id$="-aIP"]').fill('1.2.3.4');
		await window.getByRole('button', { name: 'Eintrag hinzufügen' }).click();

		await window.getByRole('button', { name: 'Close' }).first().click();
		const dialog = window.getByRole('alertdialog');
		await expect(dialog).toContainText('„DNS“ löschen?');
		await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(window.locator('tbody tr', { hasText: 'a.de' })).toBeVisible();

		await window.getByRole('button', { name: 'Close' }).first().click();
		await dialog.getByRole('button', { name: 'Löschen' }).click();
		await expect(window.locator('tbody tr', { hasText: 'a.de' })).toHaveCount(0);
	});

	test('Strg+S speichert im Editor die Datei, sonst das Netz', async ({ page }) => {
		const downloads: string[] = [];
		page.on('download', (download) => downloads.push(download.suggestedFilename()));

		await openHostWindow(page, 'PC2');
		await openApp(page, 'WWW', 'Webserver');
		await openApp(page, 'WWW', 'Editor');
		await page.locator('.tree-item', { hasText: 'index.html' }).last().click();
		await page.locator('.cm-content').last().click();
		await page.keyboard.type('<!-- neu -->');
		const saveFile = page.getByRole('button', { name: 'Speichern', exact: true }).last();
		await expect(saveFile).toBeEnabled();

		// im Editor: Datei speichern, kein Download des Netzes
		await page.keyboard.press('ControlOrMeta+s');
		await expect(saveFile).toBeDisabled();
		await page.waitForTimeout(500);
		expect(downloads).toEqual([]);

		// außerhalb des Editors: Netz als Datei herunterladen
		await page.locator('.tree-item', { hasText: 'index.html' }).last().click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.keyboard.press('ControlOrMeta+s')
		]);
		expect(download.suggestedFilename()).toBe('Netzwerk.finn');
	});

	test('DNS: Info-Zeile und Verschieben per Drag-and-drop', async ({ page }) => {
		const window = await openHostWindow(page, 'DNS');
		await openApp(page, null, 'DNS');
		// Fenster nach unten vergrößern, damit alle Zeilen sichtbar sind
		const edge = (await page.locator('.resize-edge-bottom').last().boundingBox())!;
		await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
		await page.mouse.down();
		await page.mouse.move(edge.x + edge.width / 2, edge.y + 300, { steps: 10 });
		await page.mouse.up();
		for (const [domain, ip] of [
			['eins.de', '1.1.1.1'],
			['zwei.de', '2.2.2.2'],
			['drei.de', '3.3.3.3']
		]) {
			await window.locator('[id$="-aDomain"]').fill(domain);
			await window.locator('[id$="-aIP"]').fill(ip);
			await window.getByRole('button', { name: 'Eintrag hinzufügen' }).click();
		}
		const domains = () =>
			window
				.locator('tbody tr:not(.info-row)')
				.evaluateAll((rows) =>
					rows
						.map((row) => row.querySelector('td:nth-child(2)')?.textContent?.trim())
						.filter(Boolean)
				);
		// Die App speichert Domains vollqualifiziert (mit Punkt am Ende)
		await expect.poll(domains).toEqual(['eins.de.', 'zwei.de.', 'drei.de.']);

		// Info-Button zeigt eine kurze Beschreibung
		const firstRow = window.locator('tbody tr:not(.info-row)', { hasText: 'eins.de' });
		await firstRow.locator('button').first().click();
		await expect(window).toContainText(
			/Die Domain eins\.de\.? verweist auf die IP-Adresse 1\.1\.1\.1/
		);

		// Letzte Zeile ganz nach oben ziehen
		const handle = window
			.locator('tbody tr:not(.info-row)', { hasText: 'drei.de' })
			.locator('.drag-handle');
		const box = (await handle.boundingBox())!;
		const target = (await firstRow.boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.down();
		for (let y = box.y; y > target.y - 10; y -= 5) await page.mouse.move(box.x + box.width / 2, y);
		await page.mouse.up();
		await expect.poll(domains).toEqual(['drei.de.', 'eins.de.', 'zwei.de.']);
	});
});
