import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';

/** Meldungen, die bei Tests im Entwicklungsserver erwartbar sind und keinen Fehler der App bedeuten */
const IGNORED = [/WebSocket/i, /\[vite\]/i, /Failed to load resource.*404/];

type Fixtures = {
	/** Fehler aus allen Fenstern (Hauptseite und ausgelagerte Fenster) */
	pageErrors: string[];
};

export const test = base.extend<Fixtures>({
	pageErrors: async ({ context }, use) => {
		const errors: string[] = [];
		const watch = (page: Page) => {
			page.on('pageerror', (error) => {
				if (!IGNORED.some((pattern) => pattern.test(error.message))) {
					errors.push(`pageerror: ${error.message}`);
				}
			});
			page.on('console', (message) => {
				if (message.type() !== 'error') return;
				const text = message.text();
				if (!IGNORED.some((pattern) => pattern.test(text))) errors.push(`console: ${text}`);
			});
		};
		context.pages().forEach(watch);
		context.on('page', watch);
		await use(errors);
		expect(errors, 'Fehler im Browser').toEqual([]);
	}
});

export { expect };

/** Legt das Netz als automatische Sicherung ab, sodass es beim (ersten) Laden der Seite erscheint. */
export async function preloadNetwork(context: BrowserContext, state: object): Promise<void> {
	await context.addInitScript((json) => {
		if (location.protocol === 'https:' && !sessionStorage.getItem('finn-test-loaded')) {
			localStorage.setItem('finn-autosave', json);
			sessionStorage.setItem('finn-test-loaded', '1');
		}
	}, JSON.stringify(state));
}

export async function openPage(page: Page): Promise<void> {
	await page.goto('/');
	await expect(page.locator('.navbar')).toBeVisible();
}

/** Wechselt in den Ausführen-Modus */
export async function play(page: Page): Promise<void> {
	await page.locator('.playBtn').click();
	await expect(page.locator('.playBtn')).toHaveClass(/btn-primary/);
}

/** Öffnet das Fenster eines Rechners (im Ausführen-Modus) */
export async function openHostWindow(page: Page, name: string) {
	await page.locator('.network-node', { hasText: name }).click();
	const window = page.locator('.window:has(.startMenuButton)').last();
	await expect(window.locator('.startMenuButton')).toBeVisible();
	return window;
}

/** Öffnet eine App über das Startmenü (ggf. über ein Untermenü wie „WWW“) */
export async function openApp(page: Page, menu: string | null, app: string) {
	await page.locator('.startMenuButton').last().click();
	if (menu) {
		await page.locator('.startMenuContent .dropdown-item', { hasText: menu }).first().click();
	}
	await page.locator('.startMenuContent .dropdown-item', { hasText: app }).last().click();
}

const host = (
	uuid: string,
	name: string,
	x: number,
	y: number,
	ip: string,
	extra: object = {}
) => ({
	uuid,
	type: 'desktop',
	name,
	x,
	y,
	mac: `AA:00:00:00:00:${uuid.slice(-2).padStart(2, '0')}`,
	ip,
	netmask: '255.255.255.0',
	gateway: '',
	dns: '',
	dataLinkLayerUuid: `${uuid}-dl`,
	apps: [],
	currentApp: '',
	...extra
});

/** PC1, PC2 und DNS-Server an einem Switch */
export function lanState() {
	return {
		canvas: { pan: { x: 0, y: 0 }, zoom: 1 },
		nodeSpawn: { x: 0, y: 0 },
		nodes: [
			host('h01', 'PC1', 150, 150, '192.168.0.1', { dns: '192.168.0.53' }),
			host('h02', 'PC2', 550, 150, '192.168.0.2'),
			host('h03', 'DNS', 350, 400, '192.168.0.53'),
			{ uuid: 's1', type: 'switch', name: 'Switch', x: 350, y: 150 }
		],
		cables: ['h01', 'h02', 'h03'].map((uuid, i) => ({
			cableuuid: `c${i}`,
			fromNodeUuid: uuid,
			fromEndpointUuid: `${uuid}-dl`,
			toNodeUuid: 's1'
		}))
	};
}
