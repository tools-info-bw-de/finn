/**
 * Zentrale Verwaltung aller Timer der Simulation (Kabellaufzeit, TCP-Wiederholungen, DHCP, Ping …).
 *
 * Alles, was die Simulation "später" ausführt, läuft über simTimeout(). Beim Verlassen des
 * Play-Modus stoppt clearAllSimTimers() damit sämtliche laufende Logik auf einen Schlag.
 */

type TimerId = ReturnType<typeof setTimeout>;

const timers = new Set<TimerId>();

export function simTimeout(callback: () => void, delay = 0): TimerId {
	const id = setTimeout(() => {
		timers.delete(id);
		callback();
	}, delay);
	timers.add(id);
	return id;
}

export function clearSimTimeout(id: TimerId | undefined): void {
	if (id === undefined) return;
	clearTimeout(id);
	timers.delete(id);
}

/** Bricht alle noch ausstehenden Timer der Simulation ab. */
export function clearAllSimTimers(): void {
	for (const id of timers) clearTimeout(id);
	timers.clear();
}

/** Anzahl ausstehender Timer (für Tests). */
export function pendingSimTimers(): number {
	return timers.size;
}
