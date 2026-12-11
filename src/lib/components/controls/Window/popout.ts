import { mount, unmount } from 'svelte';
import type { WindowData } from '$lib/engine/types';
import { showNotice } from '$lib/engine/SimulationEventBus';
import PopoutWindow from './PopoutWindow.svelte';
import { windowTitle } from './windowTitle';

/**
 * Herausgelöste Fenster: Ein Fenster der Seite wird in einem eigenen Browserfenster angezeigt.
 *
 * Die Svelte-Komponente läuft dabei weiter im JavaScript der Hauptseite, nur ihr DOM liegt im
 * neuen Fenster. Dadurch bleibt alles live verbunden (Simulation, Sniffer …) ohne Datenabgleich.
 * Styles und Farbschema werden in das neue Fenster kopiert und aktuell gehalten.
 */

type Popout = {
	popup: Window;
	close: (closeBrowserWindow: boolean) => void;
};

const popouts = new Map<string, Popout>();

/**
 * Löst ein Fenster heraus. Muss direkt aus einem Klick kommen (sonst greift der Popup-Blocker).
 * `onFocus` wird aufgerufen, wenn das Browserfenster den Fokus bekommt (z. B. um den Knoten zu markieren).
 */
export function popOut(win: WindowData, onFocus?: () => void): boolean {
	const existing = popouts.get(win.nodeUuid);
	if (existing) {
		existing.popup.focus();
		return true;
	}

	// Ungefähr dort öffnen, wo das Fenster gerade auf der Seite ist
	const left = Math.round(window.screenX + win.x);
	const top = Math.round(window.screenY + win.y + (window.outerHeight - window.innerHeight));
	const popup = window.open(
		'',
		`finn-${win.nodeUuid}`,
		`popup=yes,width=${Math.round(win.width)},height=${Math.round(win.height)},left=${left},top=${top}`
	);
	if (!popup) {
		showNotice(
			'Das Fenster konnte nicht geöffnet werden – bitte Pop-ups für diese Seite erlauben.'
		);
		return false;
	}

	const doc = popup.document;
	doc.head.replaceChildren();
	doc.body.replaceChildren();
	const meta = doc.createElement('meta');
	meta.setAttribute('charset', 'utf-8');
	doc.head.append(meta);
	doc.title = windowTitle(win);

	// Links wie <a href="#"> (z. B. im Startmenü) würden das Fenster sonst zur Hauptseite navigieren:
	// "#" wird gegen deren Adresse aufgelöst, weil das neue Fenster selbst keine eigene hat.
	doc.addEventListener(
		'click',
		(event) => {
			const link = (event.target as Element | null)?.closest?.('a[href]');
			if (link?.getAttribute('href')?.startsWith('#')) event.preventDefault();
		},
		true
	);

	const stopStyles = mirrorStyles(doc);
	const stopAttributes = mirrorRootAttributes(doc);

	Object.assign(doc.body.style, { margin: '0', height: '100vh', overflow: 'hidden' });
	const target = doc.createElement('div');
	Object.assign(target.style, { height: '100%', display: 'flex', flexDirection: 'column' });
	doc.body.append(target);

	const app = mount(PopoutWindow, { target, props: { win } });

	let closed = false;
	const close = (closeBrowserWindow: boolean) => {
		if (closed) return;
		closed = true;
		clearInterval(watchdog);
		popup.removeEventListener('pagehide', onPageHide);
		if (onFocus) popup.removeEventListener('focus', onFocus);
		popouts.delete(win.nodeUuid);
		void unmount(app);
		stopStyles();
		stopAttributes();
		if (closeBrowserWindow && !popup.closed) popup.close();
		// Wieder im Hauptbereich anzeigen
		win.poppedOut = false;
	};
	const onPageHide = () => close(false);
	popup.addEventListener('pagehide', onPageHide);
	if (onFocus) popup.addEventListener('focus', onFocus);
	// Rückfall, falls "pagehide" nicht ankommt (z. B. beim Schließen über das Betriebssystem)
	const watchdog = setInterval(() => {
		if (popup.closed) close(false);
	}, 500);

	popouts.set(win.nodeUuid, { popup, close });
	win.poppedOut = true;
	popup.focus();
	onFocus?.();
	return true;
}

/** Bringt ein herausgelöstes Fenster nach vorne. Liefert false, wenn es keins gibt. */
export function focusPopout(nodeUuid: string): boolean {
	const popout = popouts.get(nodeUuid);
	if (!popout) return false;
	popout.popup.focus();
	return true;
}

/** Schließt das Browserfenster; das Fenster erscheint wieder auf der Seite. */
export function returnPopout(nodeUuid: string): void {
	popouts.get(nodeUuid)?.close(true);
}

/** Schließt alle herausgelösten Fenster (Wechsel in den Editor, Seite wird verlassen). */
export function closeAllPopouts(): void {
	for (const popout of [...popouts.values()]) popout.close(true);
}

if (typeof window !== 'undefined') {
	// Ohne die Hauptseite funktionieren die herausgelösten Fenster nicht (ihr JavaScript läuft dort)
	window.addEventListener('pagehide', closeAllPopouts);
}

/** Kopiert alle Stylesheets der Seite in das neue Fenster und hält sie aktuell (z. B. bei HMR). */
function mirrorStyles(doc: Document): () => void {
	const isStyle = (node: Node): node is HTMLStyleElement | HTMLLinkElement =>
		node instanceof HTMLStyleElement ||
		(node instanceof HTMLLinkElement && node.rel === 'stylesheet');

	const copies = new Map<Node, Element>();
	const copy = (node: HTMLStyleElement | HTMLLinkElement): Element => {
		if (node instanceof HTMLLinkElement) {
			const link = doc.createElement('link');
			link.rel = 'stylesheet';
			link.href = node.href; // absolute Adresse
			if (node.media) link.media = node.media;
			return link;
		}
		const style = doc.createElement('style');
		style.textContent = node.textContent;
		if (node.media) style.media = node.media;
		return style;
	};
	const sync = () => {
		const current = [...document.head.childNodes].filter(isStyle);
		for (const [original, clone] of copies) {
			if (!current.includes(original as HTMLStyleElement)) {
				clone.remove();
				copies.delete(original);
			}
		}
		for (const node of current) {
			const existing = copies.get(node);
			if (existing && node instanceof HTMLStyleElement) {
				// Inhalt geändert (Hot-Reload)
				if (existing.textContent !== node.textContent) existing.textContent = node.textContent;
				continue;
			}
			if (existing) continue;
			const clone = copy(node);
			doc.head.append(clone);
			copies.set(node, clone);
		}
	};
	sync();
	const observer = new MutationObserver(sync);
	observer.observe(document.head, { childList: true, subtree: true, characterData: true });
	return () => observer.disconnect();
}

/** Überträgt Attribute von <html> (z. B. data-bs-theme für hell/dunkel) und hält sie aktuell. */
function mirrorRootAttributes(doc: Document): () => void {
	const sync = () => {
		const source = document.documentElement;
		const targetRoot = doc.documentElement;
		for (const attribute of [...targetRoot.attributes]) {
			if (!source.hasAttribute(attribute.name)) targetRoot.removeAttribute(attribute.name);
		}
		for (const attribute of source.attributes) {
			targetRoot.setAttribute(attribute.name, attribute.value);
		}
	};
	sync();
	const observer = new MutationObserver(sync);
	observer.observe(document.documentElement, { attributes: true });
	return () => observer.disconnect();
}
