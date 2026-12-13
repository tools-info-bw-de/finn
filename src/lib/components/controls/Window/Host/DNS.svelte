<script lang="ts">
	import { IPv4Pattern } from '$lib/engine/helpers';
	import { Host } from '$lib/engine/Host.svelte';
	import { flushSync, tick } from 'svelte';
	import trash from '$lib/assets/trash.svg';
	import type { DNSRecord } from '$lib/engine/types';
	import { slide } from 'svelte/transition';
	import { cssZoomOf } from '../windowZoom';

	let { host }: { host: Host } = $props();

	// svelte-ignore state_referenced_locally
	const session = host.dnsState();

	let newEntryType = $state<'A' | 'NS' | 'MX'>('A');
	let newADomain = $state('');
	let newAIP = $state('');
	let newNSDomain = $state('');
	let newNSServer = $state('');
	let newMXDomain = $state('');
	let newMXMailServer = $state('');

	function makeValidDomainName(domain: string): string {
		return domain.trim().toLowerCase() + (domain.trim().endsWith('.') ? '' : '.');
	}

	let recordsScroll = $state<HTMLDivElement | null>(null);

	function addEntry(event: SubmitEvent) {
		event.preventDefault();
		const countBefore = session.records.length;
		pushEntry();
		if (session.records.length > countBefore) {
			tick().then(() =>
				recordsScroll?.scrollTo({ top: recordsScroll.scrollHeight, behavior: 'smooth' })
			);
		}
	}

	function pushEntry() {
		if (newEntryType === 'A') {
			if (newADomain.trim() === '' || newAIP.trim() === '') return;
			session.records.push({
				uuid: crypto.randomUUID(),
				type: 'A',
				domain: makeValidDomainName(newADomain),
				ip: newAIP.trim()
			});
			newADomain = '';
			newAIP = '';
		} else if (newEntryType === 'NS') {
			if (newNSDomain.trim() === '' || newNSServer.trim() === '') return;
			session.records.push({
				uuid: crypto.randomUUID(),
				type: 'NS',
				domain: makeValidDomainName(newNSDomain),
				nsDomain: makeValidDomainName(newNSServer)
			});
			newNSDomain = '';
			newNSServer = '';
		} else if (newEntryType === 'MX') {
			if (newMXDomain.trim() === '' || newMXMailServer.trim() === '') return;
			session.records.push({
				uuid: crypto.randomUUID(),
				type: 'MX',
				domain: makeValidDomainName(newMXDomain),
				mxDomain: makeValidDomainName(newMXMailServer)
			});
			newMXDomain = '';
			newMXMailServer = '';
		}
	}

	// Farben für zusammengehörige Einträge (gut lesbar in Light und Dark)
	const GROUP_COLORS = ['#4fc3c9', '#f9a03f', '#b388ff', '#81c784', '#f06292', '#64b5f6'];

	const normalize = (name: string) => makeValidDomainName(name);

	/** Ziel eines NS-/MX-Eintrags (Name Server bzw. Mail Server), sonst null */
	function targetOf(record: DNSRecord): string | null {
		if (record.type === 'NS') return normalize(record.nsDomain);
		if (record.type === 'MX') return normalize(record.mxDomain);
		return null;
	}

	/**
	 * Zusammengehörige Einträge: Ein NS-/MX-Eintrag zeigt auf einen Namen, zu dem es hier einen
	 * A-Eintrag gibt. Schlüssel ist dieser Name; Farben in Reihenfolge des ersten Auftretens.
	 */
	let groups = $derived.by(() => {
		const aNames = new Set(
			session.records.filter((r) => r.type === 'A').map((r) => normalize(r.domain))
		);
		const linked = new Set(
			session.records.map(targetOf).filter((t): t is string => t !== null && aNames.has(t))
		);
		const colors: Record<string, string> = {};
		for (const record of session.records) {
			const key = record.type === 'A' ? normalize(record.domain) : targetOf(record);
			if (key && linked.has(key) && !Object.hasOwn(colors, key))
				colors[key] = GROUP_COLORS[Object.keys(colors).length % GROUP_COLORS.length];
		}
		return colors;
	});

	function groupOf(record: DNSRecord): string | null {
		const key = record.type === 'A' ? normalize(record.domain) : targetOf(record);
		return key && Object.hasOwn(groups, key) ? key : null;
	}

	// Gruppe der Zeile unter der Maus: alle zugehörigen Zeilen werden hervorgehoben
	let hoveredGroup = $state<string | null>(null);

	// Eintrag, dessen Kurzbeschreibung aufgeklappt ist
	let infoFor = $state<string | null>(null);

	const shown = (name: string) => {
		let n = name.trim().replace(/\.$/, '');
		return n === '' ? '__' : n;
	};

	/** Kurze Erklärung eines Eintrags in einem Satz */
	function describe(record: DNSRecord): string {
		if (record.type === 'A')
			return `Die Domain ${shown(record.domain)} verweist auf die IP-Adresse ${shown(record.ip.trim())}.`;
		if (record.type === 'NS')
			return `Für die Domain ${shown(record.domain)} ist der Name Server ${shown(record.nsDomain)} zuständig.`;
		return `E-Mails an …@${shown(record.domain)} nimmt der Mail Server ${shown(record.mxDomain)} an.`;
	}

	// --- Reihenfolge per Ziehen am Griff ändern (Pointer-Events: funktioniert auch per Touch) ---
	// Die gezogene Zeile folgt dem Zeiger (translateY), die übrigen gleiten animiert zur Seite.
	let draggedUuid = $state<string | null>(null);
	let dragOffset = $state(0); // Verschiebung der gezogenen Zeile gegenüber ihrem Platz
	let dropping = $state(false); // beim Loslassen in die Lücke gleiten
	let tbodyEl = $state<HTMLTableSectionElement | null>(null);
	let grabOffset = 0; // Abstand Zeiger ↔ Oberkante der Zeile beim Greifen
	let lastClientY = 0;
	const AUTOSCROLL_EDGE = 28;
	const SLIDE_MS = 150;

	function recordRows(): HTMLElement[] {
		return tbodyEl ? [...tbodyEl.querySelectorAll<HTMLElement>('tr[data-uuid]')] : [];
	}

	/** Zeigerposition relativ zum tbody (CSS-Pixel, Fenster-Zoom herausgerechnet) */
	function pointerInBody(clientY: number): number {
		return (clientY - tbodyEl!.getBoundingClientRect().top) / cssZoomOf(tbodyEl!);
	}

	/**
	 * Platz jeder Zeile im tbody laut Layout, aus den aufsummierten Zeilenhöhen. Nicht offsetTop:
	 * Firefox bezieht offsetTop einer Zeile mit transform (gezogene bzw. ausweichende Zeile) auf
	 * einen anderen Vorfahren, die Werte springen dann.
	 */
	function layoutTops(): Record<string, number> {
		const tops: Record<string, number> = {};
		let top = 0;
		for (const row of tbodyEl!.children as HTMLCollectionOf<HTMLElement>) {
			if (row.dataset.uuid) tops[row.dataset.uuid] = top;
			top += row.offsetHeight; // auch eine noch zuklappende Beschreibungszeile zählt mit
		}
		return tops;
	}

	function startDrag(event: PointerEvent, uuid: string) {
		if (!tbodyEl || draggedUuid) return;
		event.preventDefault();
		infoFor = null; // aufgeklappte Beschreibung würde die Zeilenpositionen verfälschen
		const row = (event.currentTarget as HTMLElement).closest('tr')!;
		// Evtl. noch laufende Ausweich-Animation dieser Zeile beenden: Sie muss sofort folgen
		row.style.transition = '';
		row.style.transform = '';
		grabOffset = pointerInBody(event.clientY) - (layoutTops()[uuid] ?? 0);
		lastClientY = event.clientY;
		draggedUuid = uuid;
		dragOffset = 0;
		dropping = false;

		// Am Fenster lauschen statt Pointer-Capture: Beim Umsortieren wird die Zeile samt Griff im
		// DOM verschoben, dabei ginge das Capture verloren (auch in herausgelösten Fenstern)
		const ownerWindow = row.ownerDocument.defaultView ?? window;
		const onMove = (e: PointerEvent) => {
			lastClientY = e.clientY;
			updateDrag();
		};
		const onScroll = () => updateDrag();
		let frame = 0;
		const autoScroll = () => {
			if (recordsScroll) {
				const box = recordsScroll.getBoundingClientRect();
				if (lastClientY < box.top + AUTOSCROLL_EDGE) recordsScroll.scrollTop -= 6;
				else if (lastClientY > box.bottom - AUTOSCROLL_EDGE) recordsScroll.scrollTop += 6;
			}
			frame = ownerWindow.requestAnimationFrame(autoScroll);
		};
		const stop = () => {
			ownerWindow.cancelAnimationFrame(frame);
			ownerWindow.removeEventListener('pointermove', onMove);
			ownerWindow.removeEventListener('pointerup', stop);
			ownerWindow.removeEventListener('pointercancel', stop);
			recordsScroll?.removeEventListener('scroll', onScroll);
			// In die Lücke gleiten, danach Markierung entfernen
			dropping = true;
			dragOffset = 0;
			setTimeout(() => {
				draggedUuid = null;
				dropping = false;
			}, SLIDE_MS);
		};
		ownerWindow.addEventListener('pointermove', onMove);
		ownerWindow.addEventListener('pointerup', stop);
		ownerWindow.addEventListener('pointercancel', stop);
		recordsScroll?.addEventListener('scroll', onScroll);
		frame = ownerWindow.requestAnimationFrame(autoScroll);
	}

	/** Synchron (flushSync statt await): sonst messen schnell folgende Mausereignisse halb
	 * aktualisierte Positionen, und die Zeile springt hin und her. */
	function updateDrag() {
		if (!draggedUuid || dropping || !tbodyEl) return;
		const rows = recordRows();
		const dragged = rows.find((r) => r.dataset.uuid === draggedUuid);
		if (!dragged) return;
		const tops = layoutTops();
		const rowTop = (row: HTMLElement) => tops[row.dataset.uuid!] ?? 0;

		// Neuer Platz: Ein Nachbar wechselt die Seite, sobald die gezogene Zeile ihn zur Hälfte
		// überdeckt (oben: Oberkante über seiner Mitte, unten: Unterkante unter seiner Mitte)
		const slot = rowTop(dragged);
		const draggedTop = pointerInBody(lastClientY) - grabOffset;
		const draggedBottom = draggedTop + dragged.offsetHeight;
		const target = rows.filter((r) => {
			if (r === dragged) return false;
			const middle = rowTop(r) + r.offsetHeight / 2;
			return rowTop(r) < slot ? middle <= draggedTop : middle < draggedBottom;
		}).length;
		const from = session.records.findIndex((r) => r.uuid === draggedUuid);

		let newTops = tops;
		if (from !== -1 && target !== from) {
			// FLIP: umsortieren, dann jede verschobene Zeile vom alten zum neuen Platz gleiten lassen
			flushSync(() => {
				const [record] = session.records.splice(from, 1);
				session.records.splice(target, 0, record);
			});
			newTops = layoutTops();
			for (const row of recordRows()) {
				const uuid = row.dataset.uuid!;
				const old = tops[uuid];
				if (uuid === draggedUuid || old === undefined) continue;
				const delta = old - (newTops[uuid] ?? old);
				if (delta === 0) continue;
				// Läuft schon eine Ausweich-Animation, von der aktuellen Zwischenposition aus starten
				const current = new DOMMatrix(getComputedStyle(row).transform).m42;
				row.style.transition = 'none';
				row.style.transform = `translateY(${delta + current}px)`;
				void row.offsetHeight; // Startposition übernehmen, bevor die Animation beginnt
				row.style.transition = `transform ${SLIDE_MS}ms ease`;
				row.style.transform = '';
				// Danach aufräumen: Eine übrig gebliebene transition ließe die Zeile später beim
				// eigenen Ziehen dem Zeiger hinterherhinken
				row.addEventListener('transitionend', () => (row.style.transition = ''), { once: true });
			}
		}

		// Gezogene Zeile unter dem Zeiger halten (ihr Platz hat sich evtl. gerade geändert)
		dragOffset = draggedTop - (newTops[draggedUuid] ?? 0);
	}

	function handleKeyDown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			// kein instanceof: in herausgelösten Fenstern gehört das Element zu einem anderen window
			(event.currentTarget as HTMLElement | null)?.blur();
		}
	}
</script>

<div class="background p-2 flex-fill d-flex flex-column">
	<div class="d-flex flex-row justify-content-between align-items-center">
		<div
			class="form-check form-switch runningSwitch"
			style:border-color={session.serverRunning ? '#57c569' : '#c55757'}
			style:background-color={session.serverRunning ? '#57c56940' : '#c5575740'}
		>
			<input
				class="form-check-input"
				bind:checked={session.serverRunning}
				type="checkbox"
				role="switch"
				id="{host.uuid}-runningSwitch"
			/>
			<label class="form-check-label ms-2" for="{host.uuid}-runningSwitch"
				>Server {session.serverRunning ? 'läuft' : 'gestoppt'}</label
			>
		</div>
		<div class="form-check">
			<input
				bind:checked={session.recursiveResolution}
				class="form-check-input"
				type="checkbox"
				value=""
				id="{host.uuid}-checkDefault"
			/>
			<label class="form-check-label" for="{host.uuid}-checkDefault">
				Aktiviere rekursive Domain-Auflösung</label
			>
		</div>
	</div>

	<!-- <hr class="my-2" /> -->

	<form onsubmit={addEntry} class="borderBox">
		<div class="d-flex flex-row align-items-center justify-space-between gap-2">
			<div class="form-floating">
				<select
					class="form-select"
					id="{host.uuid}-dnsType"
					aria-label="DNS Type"
					bind:value={newEntryType}
				>
					<option selected value="A">A (Adresse)</option>
					<option value="NS">NS (Name Server)</option>
					<option value="MX">MX (Mail Exchange)</option>
				</select>
				<label for="{host.uuid}-dnsType">DNS Record Typ</label>
			</div>
			{#if newEntryType === 'A'}
				<div class="form-floating">
					<input
						type="text"
						bind:value={newADomain}
						class="form-control"
						id="{host.uuid}-aDomain"
						placeholder="Host-/Domainname"
					/>
					<label for="{host.uuid}-aDomain">Host-/Domainname</label>
				</div>
				<div class="form-floating was-validated">
					<input
						type="text"
						bind:value={newAIP}
						class="form-control"
						id="{host.uuid}-aIP"
						pattern={IPv4Pattern}
						placeholder="IP-Adresse"
					/>
					<label for="{host.uuid}-aIP">IP-Adresse</label>
				</div>
			{:else if newEntryType === 'NS'}
				<div class="form-floating">
					<input
						type="text"
						bind:value={newNSDomain}
						class="form-control"
						id="{host.uuid}-nsDomain"
						placeholder="Domainname"
					/>
					<label for="{host.uuid}-nsDomain">Domainname</label>
				</div>
				<div class="form-floating">
					<input
						type="text"
						bind:value={newNSServer}
						class="form-control"
						id="{host.uuid}-nsServer"
						placeholder="Name Server"
					/>
					<label for="{host.uuid}-nsServer">Name Server</label>
				</div>
			{:else if newEntryType === 'MX'}
				<div class="form-floating">
					<input
						type="text"
						bind:value={newMXDomain}
						class="form-control"
						id="{host.uuid}-mxDomain"
						placeholder="Domainname"
					/>
					<label for="{host.uuid}-mxDomain">Domainname</label>
				</div>
				<div class="form-floating">
					<input
						type="text"
						bind:value={newMXMailServer}
						class="form-control"
						id="{host.uuid}-mxMailServer"
						placeholder="Mail Server"
						required
					/>
					<label for="{host.uuid}-mxMailServer">Mail Server</label>
				</div>
			{/if}
		</div>

		<div class="d-flex flex-row align-items-center justify-content-between mt-2">
			{#if newEntryType === 'A'}
				<div class="text-muted small">
					{describe({ type: 'A', domain: newADomain, ip: newAIP } as DNSRecord)}
				</div>
			{:else if newEntryType === 'NS'}
				<div class="text-muted small">
					{describe({ type: 'NS', domain: newNSDomain, nsDomain: newNSServer } as DNSRecord)}
				</div>
			{:else if newEntryType === 'MX'}
				<div class="text-muted small">
					{describe({ type: 'MX', domain: newMXDomain, mxDomain: newMXMailServer } as DNSRecord)}
				</div>
			{/if}
			<button class="btn btn-primary btn-sm" type="submit">Eintrag hinzufügen</button>
		</div>
	</form>

	<!-- <hr class="my-2" /> -->

	{#if session.records.length === 0}
		<div class="text-center">Noch keine Einträge vorhanden</div>
	{:else}
		<div class="records-scroll" bind:this={recordsScroll}>
			<table class="table table-sm table-hover mb-0 table-bordered align-middle">
				<thead>
					<tr>
						<th scope="col">Typ</th>
						<th scope="col">Domain</th>
						<th scope="col">Wert</th>
						<th></th>
					</tr>
				</thead>
				<tbody bind:this={tbodyEl}>
					{#each session.records as record (record.uuid)}
						{@const group = groupOf(record)}
						{@const color = group ? groups[group] : undefined}
						<!-- Verknüpfte Zelle (A: Domain, NS/MX: Wert) wird in der Gruppenfarbe getönt -->
						<tr
							data-uuid={record.uuid}
							class:grouped={group !== null}
							class:related={group !== null && group === hoveredGroup}
							class:dragging={record.uuid === draggedUuid}
							class:dropping={record.uuid === draggedUuid && dropping}
							style:transform={record.uuid === draggedUuid ? `translateY(${dragOffset}px)` : null}
							style:--group-color={color}
							onmouseenter={() => (hoveredGroup = group)}
							onmouseleave={() => (hoveredGroup = null)}
						>
							<td class="type-cell">
								<!-- Flex im div, nicht am td: Tabellenzellen mit display:flex verlieren Ränder/Höhe -->
								<div class="d-flex align-items-center justify-content-between">
									{record.type}
									<button
										type="button"
										class="btn btn-outline-secondary info-btn"
										class:active={infoFor === record.uuid}
										title="Was bedeutet dieser Eintrag?"
										aria-label="Beschreibung anzeigen"
										aria-expanded={infoFor === record.uuid}
										onclick={() => (infoFor = infoFor === record.uuid ? null : record.uuid)}
										>i</button
									>
								</div>
							</td>
							<td
								class:link={record.type === 'A' && group !== null}
								bind:textContent={record.domain}
								contenteditable
								onkeydown={handleKeyDown}
							></td>
							{#if record.type === 'A'}
								<td bind:textContent={record.ip} contenteditable onkeydown={handleKeyDown}></td>
							{:else if record.type === 'NS'}
								<td
									class:link={group !== null}
									bind:textContent={record.nsDomain}
									contenteditable
									onkeydown={handleKeyDown}
								></td>
							{:else if record.type === 'MX'}
								<td
									class:link={group !== null}
									bind:textContent={record.mxDomain}
									contenteditable
									onkeydown={handleKeyDown}
								></td>
							{/if}
							<td class="text-center align-middle actions-cell">
								<button
									class="btn btn-danger btn-sm"
									onclick={() =>
										(session.records = session.records.filter((r) => r.uuid !== record.uuid))}
								>
									<img src={trash} alt="Delete" />
								</button>
								<span
									class="drag-handle ms-1"
									role="button"
									tabindex="-1"
									title="Ziehen, um die Reihenfolge zu ändern"
									aria-label="Verschieben"
									onpointerdown={(e) => startDrag(e, record.uuid)}
								>
									<svg viewBox="0 0 10 16" aria-hidden="true">
										<circle cx="2.5" cy="3" r="1.5" />
										<circle cx="7.5" cy="3" r="1.5" />
										<circle cx="2.5" cy="8" r="1.5" />
										<circle cx="7.5" cy="8" r="1.5" />
										<circle cx="2.5" cy="13" r="1.5" />
										<circle cx="7.5" cy="13" r="1.5" />
									</svg>
								</span>
							</td>
						</tr>
						{#if infoFor === record.uuid}
							<!-- slide auf dem div: Tabellenzeilen lassen sich nicht in der Höhe animieren -->
							<tr class="info-row" class:grouped={group !== null} style:--group-color={color}>
								<td colspan="4" class="p-0">
									<div transition:slide>
										<div class="info-text">{describe(record)}</div>
									</div>
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>

<style>
	.borderBox {
		border: 1px solid var(--bs-border-color);
		border-radius: 0.5rem;
		padding: 0.5rem;
		margin: 0.5rem 0;
	}

	button > img {
		width: 1rem;
		height: 1rem;
	}

	.form-floating > input,
	select {
		padding-top: 1.2rem !important;
		padding-left: 0.75rem !important;
		padding-right: 0.4rem !important;
		padding-bottom: 0.1rem !important;
		height: 3rem !important;
		min-height: 1rem !important;
	}
	.form-floating > label {
		padding: 0.75rem 0.75rem !important;
		font-size: 0.9rem !important;
	}

	.background {
		min-height: 0;
		overflow-y: auto;
	}

	.records-scroll {
		flex: 1 1 0;
		min-height: 150px;
		overflow-y: auto;
	}

	table {
		width: 100%;
	}

	thead {
		position: sticky;
		top: 0;
		/* über den Zeilen bleiben (Gruppenstreifen-Zellen sind position: relative, gezogene Zeile z 1) */
		z-index: 2;
	}

	/* Getrennte Zellränder: Mit border-collapse bliebe über dem Sticky-Header ein Spalt, durch
	   den die darunter gescrollten Zeilen schimmern. Keine äußeren senkrechten Ränder. */
	table {
		border-collapse: separate;
		border-spacing: 0;
	}

	/* table vorangestellt: muss Bootstraps .table-bordered überstimmen */
	table th,
	table td {
		border-width: 0 1px 1px 0;
	}

	table th {
		border-top-width: 1px;
	}

	table tr > :last-child {
		border-right-width: 0;
	}

	/* Zusammengehörige Einträge: farbiger Streifen links, verknüpfte Zellen getönt */
	/* Streifen als Rand statt positioniertem ::before: positionierte Zellen würden sonst über der
	   gezogenen Zeile gezeichnet */
	table tr.grouped > td:first-child {
		border-left: 4px solid var(--group-color);
		padding-left: calc(0.6rem - 4px);
	}

	.type-cell,
	.actions-cell {
		white-space: nowrap;
	}

	.info-btn {
		--bs-btn-padding-y: 0;
		--bs-btn-padding-x: 0;
		width: 1.25rem;
		height: 1.25rem;
		border-radius: 50%;
		font-size: 0.75rem;
		font-weight: bold;
		font-family: Georgia, serif;
		line-height: 1;
		flex-shrink: 0;
	}

	.info-row > td {
		font-size: 0.875rem;
		font-style: italic;
		color: var(--bs-secondary-color);
		--bs-table-bg-state: transparent; /* kein Hover-Effekt */
	}

	/* Padding der Zelle (table-sm) hier statt am td, damit slide es mitanimiert */
	.info-text {
		padding: 0.25rem;
	}

	.info-row.grouped .info-text {
		padding-left: calc(0.6rem - 4px); /* neben dem Gruppenstreifen wie in der Zeile darüber */
	}

	.drag-handle {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.25rem;
		height: 1.9rem;
		vertical-align: middle;
		cursor: grab;
		touch-action: none; /* auf Touchgeräten nicht stattdessen scrollen */
		color: var(--bs-secondary-color);
	}

	.drag-handle:hover {
		color: var(--bs-body-color);
	}

	.drag-handle svg {
		width: 0.65rem;
		height: 1rem;
		fill: currentColor;
	}

	/* Gezogene Zeile: angehoben über den anderen, mit Rahmen und Schatten */
	/* position + z-index: Firefox zeichnet eine verschobene Zeile sonst unter die anderen */
	tr.dragging {
		position: relative;
		z-index: 1;
		outline: 2px solid var(--bs-primary);
		outline-offset: -2px;
		filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.35));
	}

	tr.dragging.dropping {
		transition: transform 150ms ease;
	}

	tr.dragging > td {
		--bs-table-bg-state: color-mix(in srgb, var(--bs-primary) 25%, transparent);
	}

	tr.dragging .drag-handle {
		cursor: grabbing;
	}

	td.link {
		--bs-table-bg-type: color-mix(in srgb, var(--group-color) 22%, transparent);
	}

	tr.related > td {
		--bs-table-bg-state: color-mix(in srgb, var(--group-color) 14%, transparent);
	}

	tr.related > td.link {
		--bs-table-bg-state: color-mix(in srgb, var(--group-color) 35%, transparent);
	}

	.runningSwitch input[type='checkbox'] {
		margin-left: 0 !important;
	}

	.runningSwitch {
		padding: 0.2rem 0.5rem;
		border: 1px solid;
		border-radius: 0.5rem;
		border-color: #57c569;
		transition: all 0.2s ease;
	}

	.background {
		/* background-color: #1e1e1e; */
		width: 100%;
		height: 100%;
	}

	:global([data-bs-theme='dark'] .background) {
		background-color: var(--bs-body-bg);
	}

	:global([data-bs-theme='light'] .background) {
		background-color: var(--bs-body-bg);
	}
</style>
