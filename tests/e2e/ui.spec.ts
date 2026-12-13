import { readFileSync, writeFileSync } from 'node:fs';
import { expect, lanState, openPage, preloadNetwork, test } from './fixtures';

test.describe('Oberfläche', () => {
	test('lädt ohne Fehler mit leerem Netz', async ({ page, pageErrors }) => {
		await openPage(page);
		await expect(page.locator('.network-node')).toHaveCount(0);
		await expect(page.locator('.editBtn')).toHaveClass(/btn-secondary/);
		await expect(page.getByRole('button', { name: 'Bild' })).toBeDisabled();
		expect(pageErrors).toEqual([]);
	});

	test('fügt im Entwurfsmodus Geräte hinzu und verbindet sie', async ({ page, pageErrors }) => {
		await openPage(page);
		const selector = page.locator('.device-selector');
		await selector.getByRole('button', { name: 'Rechner' }).click();
		await selector.getByRole('button', { name: 'Notebook' }).click();
		await selector.getByRole('button', { name: 'Switch' }).click();
		await selector.getByRole('button', { name: 'Router' }).click();
		await expect(page.locator('.network-node')).toHaveCount(4);
		// Kabel-Modus an und wieder aus
		await selector.getByRole('button', { name: 'Kabel' }).click();
		await expect(selector.getByRole('button', { name: 'Stoppen' })).toBeVisible();
		await selector.getByRole('button', { name: 'Stoppen' }).click();
		await expect(selector.getByRole('button', { name: 'Kabel' })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test('startet nach Rückfrage ein neues Projekt', async ({ page, context }) => {
		await preloadNetwork(context, lanState());
		await openPage(page);
		await expect(page.locator('.network-node')).toHaveCount(4);
		await page.getByRole('button', { name: 'Neu' }).click();
		const modal = page.locator('#newProjectModal');
		await expect(modal).toBeVisible();
		await modal.getByRole('button', { name: 'Abbrechen' }).click();
		await expect(modal).toBeHidden();
		await expect(page.locator('.network-node')).toHaveCount(4);
		await page.getByRole('button', { name: 'Neu' }).click();
		await modal.getByRole('button', { name: 'Ja, neues Projekt starten' }).click();
		await expect(page.locator('.network-node')).toHaveCount(0);
	});

	test('behält das Netz nach dem Neuladen (automatische Sicherung)', async ({ page }) => {
		await openPage(page);
		await page.locator('.device-selector').getByRole('button', { name: 'Rechner' }).click();
		await page.locator('.device-selector').getByRole('button', { name: 'Switch' }).click();
		await expect(page.locator('.network-node')).toHaveCount(2);
		await page.waitForTimeout(5500); // Sicherung alle 5 Sekunden
		await page.reload();
		await expect(page.locator('.network-node')).toHaveCount(2);
	});

	test('speichert als Datei und öffnet sie wieder', async ({ page, context }, testInfo) => {
		await preloadNetwork(context, lanState());
		await openPage(page);
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Speichern' }).click()
		]);
		const file = testInfo.outputPath('netz.finn');
		await download.saveAs(file);
		const saved = JSON.parse(readFileSync(file, 'utf8'));
		expect(saved.nodes.map((n: { name: string }) => n.name).sort()).toEqual([
			'DNS',
			'PC1',
			'PC2',
			'Switch'
		]);

		await page.getByRole('button', { name: 'Neu' }).click();
		await page.locator('#newProjectModal').getByRole('button', { name: /Ja/ }).click();
		await expect(page.locator('.network-node')).toHaveCount(0);

		const [chooser] = await Promise.all([
			page.waitForEvent('filechooser'),
			page.getByRole('button', { name: 'Öffnen' }).click()
		]);
		await chooser.setFiles(file);
		await expect(page.locator('.network-node')).toHaveCount(4);
	});

	test('speichert mit Strg+S als Datei', async ({ page, context }) => {
		await preloadNetwork(context, lanState());
		await openPage(page);
		await page.locator('.network-node').first().waitFor();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.keyboard.press('ControlOrMeta+s')
		]);
		expect(download.suggestedFilename()).toBe('Netzwerk.finn');
		const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
		expect(saved.nodes).toHaveLength(4);
	});

	test('meldet beim Öffnen einer kaputten Datei den Fehler', async ({
		page,
		context
	}, testInfo) => {
		await preloadNetwork(context, lanState());
		await openPage(page);
		const file = testInfo.outputPath('kaputt.finn');
		writeFileSync(
			file,
			'{"nodes": [{"uuid": "x", "name": "Toaster", "type": "toaster"}], "cables": []}'
		);
		const [chooser] = await Promise.all([
			page.waitForEvent('filechooser'),
			page.getByRole('button', { name: 'Öffnen' }).click()
		]);
		await chooser.setFiles(file);
		const modal = page.locator('#loadErrorModal');
		await expect(modal).toBeVisible();
		await expect(modal).toContainText('„kaputt.finn“ konnte nicht geöffnet werden');
		await expect(modal).toContainText('unbekannten Typ „toaster“');
		await modal.getByRole('button', { name: 'Verstanden' }).click();
		await expect(modal).toBeHidden();
		// das bisherige Netz ist unverändert
		await expect(page.locator('.network-node')).toHaveCount(4);

		// eine zweite fehlerhafte Datei zeigt den Dialog erneut
		writeFileSync(file, 'kein JSON');
		const [again] = await Promise.all([
			page.waitForEvent('filechooser'),
			page.getByRole('button', { name: 'Öffnen' }).click()
		]);
		await again.setFiles(file);
		await expect(modal).toContainText('kein gültiges JSON');
	});

	test('meldet eine beschädigte automatische Sicherung beim Start', async ({ page, context }) => {
		await context.addInitScript(() => {
			if (!sessionStorage.getItem('finn-test-loaded')) {
				localStorage.setItem('finn-autosave', '{"kaputt": true}');
				sessionStorage.setItem('finn-test-loaded', '1');
			}
		});
		await openPage(page);
		const modal = page.locator('#loadErrorModal');
		await expect(modal).toContainText('Letztes Netz konnte nicht wiederhergestellt werden');
		await expect(page.locator('.network-node')).toHaveCount(0);
	});

	test('wechselt zwischen hellem und dunklem Design', async ({ page }) => {
		await openPage(page);
		const toggle = page.locator('.navbar-end .dropdown-toggle');
		await toggle.click();
		await page.locator('.dropdown-menu').getByRole('button', { name: 'Dark' }).click();
		await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
		await toggle.click();
		await page.locator('.dropdown-menu').getByRole('button', { name: 'Light' }).click();
		await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
	});

	test('zeigt das Über-Fenster mit allen Quellen und Bildern', async ({ page }) => {
		await openPage(page);
		await page.getByRole('button', { name: 'Über' }).click();
		const modal = page.locator('#aboutModal');
		await expect(modal).toBeVisible();
		await expect(modal.getByRole('heading', { name: 'Quellen' })).toBeVisible();
		const images = modal.locator('img');
		const count = await images.count();
		expect(count).toBeGreaterThan(5);
		for (let i = 0; i < count; i++) {
			await images.nth(i).scrollIntoViewIfNeeded();
			await expect
				.poll(() =>
					images.nth(i).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)
				)
				.toBe(true);
		}
		await page.keyboard.press('Escape');
		await expect(modal).toBeHidden();
	});

	test('erstellt ein Bild des Netzwerks', async ({ page, context, pageErrors }) => {
		await preloadNetwork(context, lanState());
		await openPage(page);
		await page.getByRole('button', { name: 'Bild' }).click();
		const dialog = page.locator('.modal', { hasText: 'Bild des Netzwerks' });
		await expect(dialog).toBeVisible();
		const preview = dialog.getByRole('img', { name: 'Vorschau des Netzwerks' });
		await expect(preview).toBeVisible();
		const size = () =>
			preview.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
		await expect.poll(async () => (await size())[0]).toBeGreaterThan(0);
		const before = await size();

		// Rand vergrößern -> Bild wird größer
		await dialog.locator('#screenshotMargin').fill('200');
		await expect.poll(async () => (await size())[0]).toBeGreaterThan(before[0]);
		// Optionen umschalten darf nichts kaputt machen
		for (const id of [
			'#screenshotDots',
			'#screenshotNames',
			'#screenshotIps',
			'#screenshotServices'
		]) {
			await dialog.locator(id).click();
		}

		const [download] = await Promise.all([
			page.waitForEvent('download'),
			dialog.getByRole('button', { name: /herunterladen/ }).click()
		]);
		expect(download.suggestedFilename()).toBe('Netzwerk.png');
		const png = readFileSync(await download.path());
		expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

		await dialog.getByRole('button', { name: 'Schließen' }).last().click();
		await expect(dialog).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test('verhindert den Start bei einem Switch-Kreis', async ({ page, context }) => {
		const state = lanState();
		state.nodes.push({ uuid: 's2', type: 'switch', name: 'Switch2', x: 350, y: 300 } as never);
		state.cables.push(
			{ cableuuid: 'l1', fromNodeUuid: 's1', fromEndpointUuid: '', toNodeUuid: 's2' } as never,
			{ cableuuid: 'l2', fromNodeUuid: 's2', fromEndpointUuid: '', toNodeUuid: 's1' } as never
		);
		await preloadNetwork(context, state);
		await openPage(page);
		await page.locator('.playBtn').click();
		await expect(page.locator('#loopDetectedModal')).toBeVisible();
		await expect(page.locator('.editBtn')).toHaveClass(/btn-secondary/);
	});
});
