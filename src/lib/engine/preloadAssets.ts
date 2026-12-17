/**
 * Lädt und dekodiert beim Start alle Bilder aus $lib/assets vorab.
 *
 * Der Browser lädt Bilder sonst erst, wenn sie zum ersten Mal sichtbar werden (z. B. das
 * Hintergrundbild eines Host-Fensters oder die Fehlerseiten des Browsers) – dann sieht man
 * kurz eine leere Fläche. Vite liefert dieselbe (gehashte) URL wie für die normalen Importe
 * bzw. CSS-url(), daher kommen die Bilder danach direkt aus dem Cache.
 */
const assetUrls = Object.values(
	import.meta.glob<string>('$lib/assets/*.{png,jpg,jpeg,svg,webp,gif}', {
		eager: true,
		query: '?url',
		import: 'default'
	})
);

// Referenzen behalten, damit der Browser die dekodierten Bilder nicht wieder verwirft
const keepAlive: HTMLImageElement[] = [];

function preloadImage(url: string): Promise<void> {
	const img = new Image();
	img.src = url;
	keepAlive.push(img);
	// decode() wartet auf Laden + Dekodieren; Fehler (z. B. offline) sollen den Start nicht blockieren
	return img.decode().catch(() => {});
}

/** Wartet, bis alle Bilder und Schriften geladen sind – höchstens `timeoutMs` lang. */
export function preloadAssets(timeoutMs = 5000): Promise<void> {
	const all = Promise.all([...assetUrls.map(preloadImage), document.fonts?.ready]).then(() => {});
	const timeout = new Promise<void>((resolve) => setTimeout(resolve, timeoutMs));
	return Promise.race([all, timeout]);
}
