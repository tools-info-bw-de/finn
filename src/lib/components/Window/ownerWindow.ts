import type { Attachment } from 'svelte/attachments';

/**
 * Lauscht auf ein Ereignis des Browserfensters, in dem das Element tatsächlich liegt.
 *
 * Ersatz für <svelte:window>, das immer das Hauptfenster meint: Ein herausgelöstes Fenster
 * (eigenes Browserfenster) hat ein eigenes `window`.
 */
export function onOwnerWindow<K extends keyof WindowEventMap>(
	type: K,
	handler: (event: WindowEventMap[K]) => void
): Attachment<Element> {
	return (element) => {
		const view = element.ownerDocument.defaultView;
		if (!view) return;
		const listener = handler as (event: Event) => void;
		view.addEventListener(type, listener);
		return () => view.removeEventListener(type, listener);
	};
}

/**
 * Beobachtet Größenänderungen eines Elements mit dem ResizeObserver des Fensters, in dem es liegt.
 *
 * Der ResizeObserver des Hauptfensters (auch der von `bind:clientWidth`) bekommt Änderungen in
 * einem herausgelösten Fenster nicht mit.
 */
export function observeSize(element: Element, callback: () => void): () => void {
	const view = (element.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
	const observer = new view.ResizeObserver(() => callback());
	observer.observe(element);
	return () => observer.disconnect();
}
