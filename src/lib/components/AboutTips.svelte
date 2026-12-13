<!-- Bedienung & Tipps im Über-Fenster: Funktionen, die man leicht übersieht -->

<details class="tips-section">
	<summary>Allgemein & Entwurf</summary>
	<ul class="mb-0 mt-2">
		<li>
			Dein Netz wird <b>alle 5 Sekunden</b> und beim Schließen der Seite automatisch im Browser
			gespeichert (localStorage) und beim nächsten Öffnen wiederhergestellt. Es liegt aber nur in
			diesem Browser auf diesem Gerät – zum Sichern oder Weitergeben <b>Speichern</b> nutzen.
		</li>
		<li>
			Manuelles Speichern geht auch mit <kbd>Strg</kbd> + <kbd>S</kbd>.
		</li>
		<li>
			<b>Kabel</b> verbinden: Button „Kabel“, dann nacheinander zwei Geräte anklicken. Abbrechen mit
			<kbd>Rechtsklick</kbd>
			auf die freie Fläche oder mit <kbd>Esc</kbd> oder „Stoppen“.
		</li>
		<li>
			<b>Rechtsklick</b> auf ein Gerät (Touch: lange drücken): Gerät löschen oder alle seine Kabel entfernen.
		</li>
	</ul>
</details>

<details class="tips-section">
	<summary>Ausführen</summary>
	<ul class="mb-0 mt-2">
		<li>
			<b>Rechtsklick</b> auf ein Gerät (Touch: lange drücken) → „Datentransfer anzeigen“ zeigt alle
			Pakete, die dort ankommen oder abgehen. Bei Routern gibt es das für jede Schnittstelle. Mit
			<kbd>↑</kbd>/<kbd>↓</kbd> springst du von Paket zu Paket. Du kannst außerdem oben die Ansicht
			zwischen einem <b>Sequenzdiagramm</b> und einer <b>Tabellenansicht</b> wechseln.
		</li>
		<li>
			Sobald HTTPS genutzt wird, erscheint ein Button für die <b>Zertifizierungsstelle</b>.
		</li>
		<li>
			Zurück zum <b>Entwurf</b> setzt die Simulation zurück: ARP-Tabellen, laufende Verbindungen, Mitschnitte
			und DHCP-Vergaben sind dann leer, alle Einstellungen bleiben erhalten.
		</li>
	</ul>
</details>

<details class="tips-section">
	<summary>Fenster</summary>
	<ul class="mb-0 mt-2">
		<li>
			<kbd>Strg</kbd> + <b>Mausrad</b> zoomt den Inhalt eines Fensters; ein Klick auf die Prozentanzeige
			in der Titelleiste setzt ihn zurück.
		</li>
		<li>
			Mit dem Pfeil-Symbol lässt sich ein Fenster <b>herauslösen</b> – es öffnet sich dann als eigenes
			Browserfenster, z. B. für einen zweiten Bildschirm. Beim Wechsel zum Entwurf schließen sich diese
			Fenster.
		</li>
		<li>
			Das <b>×</b> schließt nur das Fenster - Apps und Server laufen im Hintergrund weiter. Erst der
			<b>Papierkorb</b> einer App löscht sie samt ihren Daten.
		</li>
	</ul>
</details>

<details class="tips-section">
	<summary>Terminal und Apps</summary>
	<ul class="mb-0 mt-2">
		<li>
			Terminal: <kbd>↑</kbd>/<kbd>↓</kbd> holen frühere Befehle zurück, <kbd>Strg</kbd> +
			<kbd>C</kbd> bricht einen laufenden Befehl ab, <kbd>Strg</kbd> + <kbd>L</kbd> leert den
			Bildschirm. <code>help</code> erklärt alle Befehle.
		</li>
		<li>
			DNS: Einträge lassen sich direkt in der Tabelle bearbeiten. Am Griff ⋮⋮ kann man die
			Reihenfolge ändern. Zusammengehörige Einträge sind farbig markiert.
		</li>
	</ul>
</details>

<style>
	.tips-section {
		border: 1px solid var(--bs-border-color);
		border-radius: 0.5rem;
		padding: 0.4rem 0.75rem;
		margin-bottom: 0.5rem;
		font-size: 0.9rem;
	}

	.tips-section summary {
		font-weight: bold;
		cursor: pointer;
	}

	.tips-section ul {
		padding-left: 1.2rem;
	}

	.tips-section li + li {
		margin-top: 0.3rem;
	}
</style>
