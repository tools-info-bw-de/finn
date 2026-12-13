# Tests

```bash
npm test                  # alle Tests: zuerst Vitest (unit + simulation), dann Playwright (e2e)
npm run test:unit         # nur Vitest, im Watch-Modus (mit "-- --run" einmalig)
npm run test:e2e          # nur die Browser-Tests
npm run test:e2e:install  # einmalig: Chromium für Playwright herunterladen
```

Einzelne Dateien oder Tests: `npx vitest run tests/simulation/dns.test.ts`,
`npx vitest run -t "Rekursionstiefe"`, `npx playwright test tests/e2e/apps.spec.ts`.

## Aufbau

| Ordner        | Werkzeug   | Inhalt                                                                                                                                                                           |
| ------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unit/`       | Vitest     | Reine Funktionen ohne Netz: IP-/Netzmasken-Helfer, HTTP-Parser, Mail-Hilfen, TLS (SHA-256, RSA, DH, AES, Zertifikate), Dateisystem                                               |
| `simulation/` | Vitest     | Komplette Netze in der Simulation (ohne Browser): Ping/ARP/Routing/TTL, DHCP, DNS, TCP/Echo, Web/HTTPS, E-Mail, Terminal-Befehle, Speichern/Laden                                |
| `e2e/`        | Playwright | Oberfläche im echten Browser: Geräte anlegen, Neu/Öffnen/Speichern, Sicherung beim Neuladen, Design, Über-Fenster, Bild-Export, Switch-Kreis, Terminal, DNS, Browser, Rückfragen |

### Simulationstests

`simulation/network.ts` baut Netze im Speicherformat auf (`NetworkBuilder`), lädt sie mit
`loadState` und startet die Simulation wie der Button „Ausführen“ (Geschwindigkeit 100 %).
Gewartet wird mit echten Timern (`waitFor`). Weitere Helfer: `ping`, `runCommand` (führt einen
Terminal-Befehl aus und liefert die Ausgabe als Text), `notices` (Hinweise unten rechts).

Die Simulation nutzt globalen Zustand (Knoten, Kabel, Timer). Deshalb laufen die Testdateien
nacheinander (`fileParallelism: false` in `vite.config.ts`), und nach jedem Test wird mit
`stopAll()` alles zurückgesetzt.

Der Browser (`WebBrowserService`) zerlegt HTML mit `DOMParser`. `web.test.ts` übernimmt deshalb
nur diesen aus jsdom. Eine vollständige jsdom-Umgebung hätte eigene `Uint8Array`-Klassen, an denen
die `instanceof`-Prüfungen der Simulation scheitern.

### Browser-Tests

Playwright startet selbst einen Entwicklungsserver auf `https://localhost:5199`. Läuft dort schon
einer, wird er mitbenutzt. Ein Testnetz wird über die automatische Sicherung
(`localStorage`) vorgeladen (`preloadNetwork`). Jeder Test schlägt zusätzlich fehl, wenn im Browser
JavaScript-Fehler auftreten (Meldungen des Vite-Entwicklungsservers ausgenommen).

Bei Fehlschlägen liegen Screenshot und Trace in `test-results/`
(`npx playwright show-trace test-results/…/trace.zip`).
