# Hearth Visualizer · Multi-Visual-Host

Ein kleiner **HA-OS-App-Dienst** für mehrere eigene Webseiten. Die erste App zeigt Haus, PV, Speicher, Netz, zwei Wallboxen und Wärmepumpe als echte isometrische Three.js-Szene, die zweite ist eine Wetteranzeige, die dritte zeigt die Erdwärmepumpe im Heizraum. **Rendering erfolgt auf dem iPad/im Browser**, nicht auf dem HA-Mini-PC. Alle Bibliotheken/Assets werden lokal ausgeliefert. Kein Hearth-Fork, keine Cloud-/KI-Inferenz.

## Architektur

- Node.js/Express: statische versionierte Frontend-Pakete, geschützter lesender Snapshot und SSE-Updates.
- Eine HA-WebSocket-Verbindung im Dienst; nur konfigurierte Sensoren werden in der Datenhaltung behalten. Keine Aktions-/Service-/Dateisystem-Proxy-API für Browser.
- Three.js/TypeScript im Browser; adaptive Größe, DPR maximal 1,5, maximal ca. 30 FPS, Pause bei ausgeblendeter Szene und Reduced Motion, zugängliche Messwerte ohne WebGL.
- Apps unter `apps/<id>/`, immutable Releases unter `apps/<id>/r/<version>/index.html`. Die Registry wird bei Seitenaufruf gelesen; neue Frontends brauchen keinen Container-Neubuild.
- MVP enthält **nur Anzeige und Detailansichten**. Kein Logger, keine Gerätesteuerung, kein beliebiges Hochladen von Backend-Code.

### Quellcode: ein Ordner pro Visual

- `visuals/<id>/visual.json`: `schemaVersion: 1`, sichere `id` (wie Ordnername), `name`, optional `dataSource`.
- `visuals/<id>/client/`: eigenes HTML, TypeScript/JavaScript, CSS und ggf. 3D-Code. Energie liegt unter `visuals/energy/client/`, Wetter unter `visuals/weather/client/`.
- `shared/client/`: gemeinsame Helfer (`host.ts` URLs/Aktualität, `live.ts` Sitzung und Stream, `snapshot.ts` Snapshot-Parser, `base.css` Basis-Layout). Fachliche UI und Szene bleiben beim jeweiligen Visual.
- `server/`: gemeinsame Authentifizierung, eine HA-Verbindung, Datendienste (`server/datasets/<id>.mjs`) und Release-Auslieferung.
- `config/<datendienst>.json`: Sensorzuordnung je **Datendienst** (`energy.json`, `weather.json`), gemeinsam für beliebig viele Visuals dieses Dienstes. Bei Erststart nach `/config/<datendienst>.json` kopiert; eigene Zuordnung danach nicht überschrieben.
- `build/<id>/`: erzeugte Oberfläche; `bundled/apps/<id>/releases/<version>/`: unabhängig versioniertes Paket.

`npm run build` entdeckt alle Definitionen unter `visuals/`, baut pro Visual einen isolierten Vite-Build und erstellt erst nach vollständiger Validierung die gemeinsame Release-Registry. Kein einzelner Browser-Router, der alle Visuals/3D-Bibliotheken lädt. Eine Wetter-/andere Oberfläche kann andere Bibliotheken nutzen. Der Host ist unabhängig von den Visual-Quellen: sein Container enthält nur Backend und gebaute Releases.

**Visual ≠ Datendienst:** Mehrere Visuals können dieselbe `dataSource` (`energy`, `weather`) verwenden und damit denselben geschützten Snapshot/SSE-Vertrag bekommen. Manifest-Zuordnung wird serverseitig gegen die Registry in `server/datasets/index.mjs` geprüft; nur implementierte Datendienste sind erlaubt. `appId` im Snapshot benennt den Datendienst. Ohne `dataSource` ist das Visual statisch; seine Daten-API liefert 404. Legacy-Manifest mit `id: "energy"` bleibt kompatibel.

**Datendienst-Vertrag:** Eine Datei in `server/datasets/` legt Messwert-Schlüssel mit fester Einheit, Pflichtwerte, Demowerte und die Snapshot-Berechnung fest. Das Mapping ordnet nur Sensoren und Zahlen-Helfer zu (`sensor.*` und `input_number.*`, etwa als Platzhalter für einen ausgefallenen Sensor; einzelne Messwerte dürfen nach Vertrag auch `binary_sensor.*` (Ein/Aus, z. B. Fensterkontakt) oder ein Attribut von `climate.*` (Soll-Temperatur) lesen; mehrere Sensoren werden nur bei W/kWh summiert, sonst genau einer; unbekannte Schlüssel oder falsche Einheiten werden abgelehnt). **Fehlt eine Zuordnung oder ist `entityIds` leer, fehlt der Messwert im Snapshot und das Visual blendet die Karte aus.** Das Visual darf nie Entities benennen.

**Zuordnung bearbeiten:** Ingress-Seite `/admin/mapping/` (nur HA-Administratoren, nicht über den LAN-Port). Der Editor wird aus dem Datendienst-Vertrag erzeugt, neue Datendienste brauchen keinen eigenen Editor. Die Sensorsuche nutzt eine kurze, rein lesende HA-Sitzung (`auth` und `get_states`, nur `sensor.*` und `input_number.*`, 30 s Cache) und prüft die Einheit. Speichern validiert gegen den Vertrag, schreibt atomar nach `/config/<datendienst>.json`, legt den vorherigen Stand unter `/config/mapping-history/<datendienst>/` ab (letzte zehn) und verbindet die HA-Abfrage ohne Neustart neu. Bei nicht erreichbarem HA bleibt manuelle Eingabe von Sensor-IDs möglich.

**Weiteres Visual hinzufügen:** eigener Ordner `visuals/<neue-id>/` mit Definition und `client/index.html`; im Client relative Assets und `shared/client/host.ts` für API-Basis/Visual-ID nutzen. Nach Anmeldung liefert `/api/apps/<visual-id>/snapshot` die Daten und `/api/apps/<visual-id>/events` named SSE-`snapshot`-Events. `npm run build`/`npm test`, anschließend das erzeugte Release per unabhängiger Aktivierung oder App-Store-Version installieren. Ein neuer Datentyp braucht bewusst einen neuen Server-Vertrag mit begrenzter Sensorzuordnung, niemals Client-Tokens oder freie Entity-Proxys.

Ausgeliefert werden das Energie-3D-Visual, die Wetteransicht (Stationswerte, keine Vorhersage) und die Wärmepumpen-Ansicht (Heizraum mit Wärmepumpe, Pufferspeicher, Warmwasserspeicher und Erdsonde; Temperaturen am Gerät, Energiezähler in einer Karte) sowie die Haus-Ansicht (schematisches isometrisches Haus mit Raumklima je Etage, siehe `visuals/house`).

**Verlauf:** Datendienste können für Messwerte einen 24-Stunden-Verlauf anbieten (`history` in `server/datasets/<id>.mjs`). Die Visuals zeigen ihn im Detaildialog; Tageswerte, Tagesspitzen und Schätzwerte haben keinen. „Haus gesamt“ wird aus den Einzelverläufen mit derselben Formel und Vorzeichenregel wie der Live-Wert berechnet. `/api/apps/<visual-id>/history?metric=<schlüssel>` liest ihn aus der HA-Historie: eine kurze, rein lesende Sitzung (`auth` und `history/history_during_period` für genau den zugeordneten Sensor), 15-Minuten-Raster, Einheit wie im Mapping, 5 Minuten Zwischenspeicher. Ohne Verlauf (HA nicht erreichbar, nicht zugeordnet) blendet das Visual die Kurve aus.

**Wetter-Szene:** Der Windsack richtet sich nach der Windgeschwindigkeit (ab etwa 25 km/h waagerecht, darunter hängend mit zunehmendem Flattern, ohne Messwert hängt er; die Windrichtung wird bewusst nicht dargestellt). Die Szene pausiert, wenn sie nicht sichtbar ist, und respektiert reduzierte Bewegung. Windrichtung (Kompassrose) und Windstärke stehen als Tafeln links und rechts in derselben Karte. Fehlt WebGL, entfällt nur die Szene.

## Lokal entwickeln

Node.js >=22. Nach Installation der npm-Abhängigkeiten: `npm run build`, `npm test`, anschließend `npm run dev`. Die lokale Vorschau läuft unter http://127.0.0.1:8100/ und zeigt **klar gekennzeichnete Beispieldaten**, ohne HA-Verbindung. `npm run release -- --activate-local` aktiviert nach erneutem Build die neue Version für die vorhandene lokale Demo.

Produktionsdaten werden bei Ausfällen niemals durch Demo-Daten ersetzt. Lokaler Live-Modus braucht `HA_WS_URL`, `HA_TOKEN` und für Geräte-Zugänge ein beschreibbares Datenverzeichnis (`DATA_DIR`, Datei `access.json`). Keine Tokens in Frontend, Git, URLs oder Chat schreiben. Im HA-App-Betrieb liefert der Supervisor die interne API-Zugangsinformation.

## Sensoren und Messgrenzen

`config/energy.json` enthält die Zuordnung aus der Sensorliste. Zusätzlich wurde `sensor.inverter_wirkleistung` in HA lesend als AC-Wirkleistung verifiziert. Alle Laufzeitwerte müssen eine passende `unit_of_measurement` besitzen. W/kW werden explizit konvertiert; unbekannte/ausgefallene Werte bleiben fehlend.

**Netz:** positiv Einspeisung, negativ Bezug. **Haus gesamt:** Wechselrichter-AC minus Netzeinspeisung. Das enthält bereits WP und Wallboxen. PV-DC und Batterie dürfen nicht nochmals addiert werden. Weitere Erzeuger, Messtoleranz/zeitversetzte Aktualisierung beeinflussen den geschätzten Wert. Negativer unplausibler Verbrauch wird nicht als echte Zahl ausgegeben.

**Speicher:** `battery_positive` ist zunächst `unknown`. Erst nach fachlicher Bestätigung `charge` (positiv Laden) oder `discharge` (positiv Entladen) wählen. Keine Richtungsanimation solange unbekannt.

**Wallbox Anbau:** EV9-BlueLink ist Fahrzeugleistung in kW, keine AC-Wallboxmessung. Sie kann veraltet sein und Ladeverluste ausschließen. Deshalb Schätzkennzeichnung. **Übriges Haus** ist nur eine Schätzung nach Abzug der Unterverbraucher und bleibt leer, wenn dafür Daten fehlen. Huawei-Tagesertrag ist nicht zwingend reiner PV-Ertrag.

## HA-App per GitHub installieren (empfohlen)

1. Home Assistant: **Einstellungen → Apps → App installieren → ⋮ → Repositories**. `https://github.com/AndreasExner/HA-Hearth-Visualizer` hinzufügen.
2. **Hearth Visualizer** installieren. Das Image wird auf dem Gerät aus dem Repository gebaut; gebautes Frontend und Lockfile sind bereits enthalten. Kein Registrykonto, GitHub-Token oder manuelles Kopieren notwendig. Installation braucht Internetzugriff auf GitHub, Containerbasis und npm-Pakete, danach werden die Browserassets lokal ausgeliefert.
3. Es gibt kein Passwort mehr. Zugang erhält jedes Anzeigegerät über einen eigenen Geräte-Token-Link (siehe Schritt 6).
4. `allowed_frame_origins` auf die tatsächlich verwendeten HA-/Hearth-Adressen begrenzen. Default sind die vorhandenen LAN-Adressen. Keine Wildcards.
5. Starten. Ingress im HA-Interface ist auf dem internen Port 8099 nur für den tatsächlichen Supervisor zugänglich. Optional LAN-Port **8100/tcp → 8100** aktivieren. Nicht Hearths Host-Port 8099 überschreiben.
6. **Zugänge:** App über Ingress öffnen (nur HA-Administratoren, geprüft über die HA-Benutzerliste), Menü **Zugänge verwalten**. Pro Gerät einen Namen vergeben, optional auf ein Visual beschränken und **Link erstellen**. Der Link `http://192.168.66.20:8100/apps/energy/?access=<Token>&view=embedded` wird nur einmal angezeigt und kommt in die Hearth-iframe-Karte des Geräts. Beim ersten Aufruf setzt der Host ein HttpOnly-Cookie (400 Tage) und leitet auf die Adresse ohne Token um. Widerruf wirkt sofort. Gespeichert werden nur SHA-256-Hashes in `/config/access.json`; Neustarts und Updates beenden keine Zugänge.

**Sicherheitshinweis Token:** Der Link steht in der Hearth-Konfiguration und ist für jeden lesbar, der Hearth im LAN öffnen kann. Das Token erlaubt nur die lesende Energieanzeige, keine HA-Aktionen und keine Verwaltung. Keine Home-Assistant-Long-Lived-Tokens in URLs verwenden. IP-/MAC-basierte Freigaben gibt es nicht (rotierende MAC, leicht zu fälschen). HTTP transportiert Tokens unverschlüsselt: nur vertrauenswürdiges LAN, HTTPS empfohlen. Ist Hearth HTTPS, muss auch dieser Host über HTTPS erreichbar sein (Mixed Content). Reverse Proxy/TLS nicht automatisch mit eingerichtet.

HA-App hat `homeassistant_api: true`: der **serverseitige** Supervisorzugang hat technisch Adminrechte. Der implementierte Browserzugang bietet ausschließlich freigegebene Messwerte, keinerlei HA-Commands. Der Credential bleibt intern. Alle installierten Webapps sind vertrauenswürdiger eigener Code und teilen sich eine Origin/Sitzung; dies ist keine Sandbox für fremde Plugins.

**App-Store-Updates:** Neue Versionen werden über das Repository angeboten. Vor Aktualisierung sichern; anschließend App aktualisieren, Seite neu laden. Die App installiert mitgelieferte Releases vollständig und aktualisiert ihren aktiven Pointer nur, wenn er noch auf das vorherige mitgelieferte Release zeigt. Individuell aktivierte Frontends, weitere Apps und die eigene Sensorzuordnung bleiben erhalten. Fehlende Update-Baseline bei älteren manuell kopierten Installationen führt vorsichtshalber nicht zum Überschreiben der aktiven Oberfläche.

**Stabile Navigation:** In Hearth, Lesezeichen und gespeicherten Links ausschließlich `apps/<id>/` verwenden. Der Browser zeigt nach Weiterleitung intern eine versionierte Adresse. Ingress/offene Tabs können diese behalten. Seit 0.1.3 folgt auch eine alte `r/<version>/index.html` beim erneuten Aufruf der aktiven Registry-Auswahl; nur die Einstiegseite wird umgeleitet, niemals ihre immutable JS-/CSS-Assets. `view=embedded` und Ingress-Präfix bleiben erhalten. Ein offener Tab braucht nach Update weiterhin Reload. Eigenes aktiviertes Visual und Rollback bleiben maßgeblich – nicht einfach die höchste Versionsnummer.

**Bewusst fixierte Oberflächenvorschau:** `?pin=1` an einer konkreten Release-Einstiegsseite verhindert die automatische Weiterleitung. Es fixiert nur die Oberfläche, nicht den Datendienst oder Messzeitpunkt. Für reguläre Wandtablet-Links den Parameter nicht verwenden.

**Versionsdiagnose:** `/api/host` (Anmeldung erforderlich) liefert `hostVersion` und die aktiven Visuals mit jeweils eigener Version. Der Host schreibt die App-Version außerdem in sein Startlog und in `X-Webapps-Version`; Eintragsantworten tragen `X-Visual-Version`. Wird beim stabilen Einstieg bereits die neue Version ausgeliefert, aber ein altes Lesezeichen zeigt noch die vorherige, ist keine Deinstallation/Reset des Speichers erforderlich.

**Alternative lokales Paket:** `npm run build` und `npm run prepare:ha` erzeugen weiterhin `ha-package/webapps_host/` zum sicheren Kopieren in den lokalen HA-App-Ordner. Repository- und lokale App haben jedoch unterschiedliche HA-IDs und Konfigurationsordner. Ein Wechsel erfordert eine bewusste Datenübernahme; nicht zwei Apps gleichzeitig auf Host-Port 8100 starten oder die alte vor erfolgreicher Umstellung deinstallieren.

**Repository pflegen:** Dieses Git-Repository ist die maßgebliche Entwicklungsquelle. App-Version in `config.yaml` und `package.json` erhöhen (Lockfile synchronisieren), bauen, testen, gebaute Assets mit committen. GitHub Actions prüft sämtliche Visual-Releases, Tests und Container für amd64/aarch64. Nicht erneut aus dem alten Prototyp-Ordner exportieren: das würde die neue Visual-Struktur überschreiben. Keine Daten-, Passwort-, MCP- oder Logdateien veröffentlichen.

## Unabhängige Frontend-Updates / weitere Apps

Gebautes Paket enthält `index.html`, lokale Assets und `manifest.json` (`schemaVersion: 1`, `id`, `name`, `version`, `entry: index.html`). Base-Pfad bei Vite **relativ `./`**; Host-API ist relativ von der versionierten Einstiegsseite aus erreichbar. Keine absolut an Root gebundenen Assets.

Nach Build das neue Release-Verzeichnis aus `bundled/apps/energy/releases/<version>/` in einen **Staging-Ordner außerhalb aktiver Releases** im App-Konfigurationsspeicher kopieren. Mit `node tools/activate.mjs /config <vollständiges-release-verzeichnis>` innerhalb des App-Containers validieren/aktivieren (über vorhandenen administrativen Containerzugriff). Alternativ die vollständige Release-Struktur kopieren, App während atomarem Austausch von `active.json` kurz stoppen und danach starten. `active.json.previous` sichert den vorherigen Pointer. Niemals bestehende Release-Assets in-place überschreiben. Nur ein Administrator/Deployer gleichzeitig darf aktivieren.

Kein öffentlicher ZIP-Uploader im MVP: verhindert Archiv-Pfadtraversal und breite Angriffsfläche. Der Aktivierungshelfer erlaubt nur lokale Asset-Typen, sichere IDs, keine Links/versteckten Dateien und max. 64 MB/2000 Dateien. Eigene JS-Assets sind dennoch ausführbarer Browsercode: ausschließlich eigene geprüfte Pakete installieren.

**Neue Webapps:** weitere IDs/Releases in `active.json` eintragen, ohne Host-Neubuild. Alle können im MVP auf denselben geschützten Energie-Datendienst zugreifen. Zusätzliche fachliche Daten-APIs brauchen eine bewusste Host-Erweiterung; nicht beliebige HA-Entity-Abfragen freischalten. **Rollback:** Pointer auf die erhaltene vorherige Version setzen und Browser neu laden. Die API-Versionsnummer muss zum Frontend passen.

App-Konfiguration/Releases liegen persistent in `/config`, werden in HA-App-Backups einbezogen. Geräte-Zugänge (`access.json`, nur Hashes plus Cookie-Signaturschlüssel) liegen ebenfalls dort; Neustarts verlangen keinen neuen Login. `health` misst Dienstverfügbarkeit, nicht HA-Konnektivität; letztere ist in jedem Snapshot sichtbar.

### iPad / iframe-Sitzung

Die App erkennt einen iframe automatisch und verwendet dort einen eigenen **Embedded-Modus**. Bei mindestens 480 × 480 CSS-Pixeln passen Kopfzeile, vier Kennzahlen, 3D-Szene und Verbraucherfeld in die verfügbare Höhe. Zielgröße für Hearth mit Sidebar ist etwa **620 × 690 CSS-Pixel**. In kleineren/kurzen Frames bleibt Scrollen erlaubt, statt Bedienelemente abzuschneiden. Die große Einzelansicht bleibt unverändert. Detaildialoge dürfen für die vollständigen Quelldaten weiterhin intern scrollen.

Embedded-Modus auch außerhalb eines iframe erzwingen: `apps/energy/?view=embedded`. Normale Einbettung braucht den Parameter nicht. Die Anzeige richtet sich nach der **inneren iframe-Größe**, nicht der physischen iPad-Auflösung oder dem Zoom der umgebenden Hearth-Seite. In Hearth eine ausreichend hohe/breite iframe-Karte verwenden; ein zu kleines Rechteck kann die App nicht vergrößern. Dafür ist kein Hearth-Build nötig.

Für Hearth und den Host möglichst **denselben Hostnamen und dasselbe Schema** benutzen, z. B. `http://192.168.66.20:8099` und `http://192.168.66.20:8100`. Verschiedene Ports sind verschiedene Origins, aber hierbei dieselbe Site. Der iframe ruft seine eigene Host-API auf, nicht die Hearth-API. Drittanbieter-Cookie-Sperren werden nicht durch Polling umgangen: bei unterschiedlichen Hostnamen/Schemas eine gemeinsame HTTPS-Site hinter einem lokalen Reverse Proxy einrichten. Den Geräte-Link zuerst im direkten Host-Tab testen und danach im iframe. Echte Safari-Sitzung muss noch auf dem Gerät geprüft werden.

### Zeitstempel und Aktualitätsbewertung

**HA-JSON-Cache-Sonderfall (Korrektur ab 0.1.4):** Die serialisierte `last_reported`-Zeit in `get_states`/`state_changed` kann zwischengespeichert sein. Bei wiederholt identischen Meldungen aktualisiert HA zwar das State-Objekt, aber nicht zwingend den bereits erzeugten JSON-Fragment-Zeitstempel. Das wurde live durch Vergleich von State-Meldezeit und serialisierter JSON-Zeit nachgewiesen. Die Korrektur in 0.1.2 (nur regelmäßiges `get_states`) war deshalb unvollständig.

Der Host ergänzt nun auf seiner bestehenden HA-WebSocket-Verbindung eine **serverseitig fest definierte** `render_template`-Subscription. Sie liefert nur ID, Wert, Änderungs- und echte Meldezeit der konfigurierten Sensoren. `now()` sorgt für Auswertung jede Minute, auch ohne Wertwechsel. Metadaten werden nur dann verwendet, wenn Wert und Änderungszeit zum aktuellen Zustand passen; ältere Template-Auswertungen überschreiben keine neueren Messwerte. Der Browser kann weder Templates noch beliebige Entity-IDs an diesen Dienst senden.

JSON-Meldezeiten werden als Cachewert behandelt, bis direkte HA-Metadaten sie bestätigen. Fehlen diese Metadaten, zeigt die Oberfläche ausdrücklich nur „HA-Zustand geprüft“ und optional die nicht verwendete Cachezeit. Echte alte Meldezeiten bleiben trotz erfolgreicher Zustandsabfrage **veraltet**; die Aktualitätsgrenzen werden nicht erhöht. Dies ist weiterhin kein garantierter physischer Gerätemesszeitpunkt.

`last_updated` bezeichnet die letzte Änderung von Wert oder Attributen; unveränderte `0 W` können diese Zeit stundenlang behalten. Das ist kein Zeitzonenfehler und kein Beleg eines Empfangsausfalls. `state_changed` allein aktualisiert wiederholte identische Zustände nicht. Deshalb bestätigt der Host alle 60 Sekunden die HA-Zustände mit `get_states`; neue Events während der Abfrage werden gepuffert und ältere Antworten nicht über neuere Änderungen gelegt. Ausgefallene/verschwundene Quellen bleiben fehlend, Ausfälle bleiben veraltet.

Priorität für die Aktualität: echte `last_reported`, falls vorhanden; ansonsten `verified_at` (Host hat den aktuellen HA-Zustand erfolgreich abgefragt), nur ohne beides der Änderungszeitstempel. Eine alte echte Meldezeit wird nicht durch Polling aufgefrischt. **Die erfolgreiche HA-Abfrage bestätigt nicht, wann das physische Gerät gemessen hat.** Insbesondere Fahrzeug-/Cloudwerte bleiben Schätzungen; der Gerätemesszeitpunkt ist unbekannt. Der Dialog zeigt „In HA gemeldet“, „HA-Zustand geprüft“ und „Wert/Attribute geändert“ getrennt.

Alle ISO-Zeitstempel mit UTC/Offset werden als Epoch-Zeit verglichen. Anzeige erfolgt einheitlich in der Browser-Zeitzone. Die Browser-SSE-Timeoutprüfung beruht auf monotoner Empfangszeit (`performance.now`) und vergleicht nicht die Browser-Uhr mit der Host-Uhr. Die konfigurierbare Grenze pro Sensor gilt weiterhin; fehlende oder in der Zukunft liegende Zeitstempel werden nicht blind als aktuell ausgegeben.

**Restlast-Folgefehler:** `houseOther` braucht aktuelle AC-/Netzbilanz sowie WP und beide Ladepunkte. Wenn eine Eingangsgröße veraltet/fehlend ist oder Teilwerte den Gesamtverbrauch unplausibel überschreiten, bleibt die Restlast leer. Status und Detailtext benennen nun die blockierende Größe statt pauschal „Keine Datenquelle“ zu zeigen. Fehlende Teilwerte werden nicht als Null verrechnet.

## Grenzen / Abnahme

Tests decken Einheiten/Null/Fehler, AC-Netzbilanz, fehlende Phasen, Auth/Origin/Ingress und Release-Sicherheit ab. Echten iPad-Safari-/Ingress-/Backup-Restore-/Containerbetrieb vor Dauerbetrieb prüfen. Eine voll realistische Hausgeometrie oder historische Messreihen sind nicht enthalten. Demo ist nur für lokale Darstellung, nicht als Nachweis installierter Live-Anbindung. Container-Installation und Einbettung erst nach bestätigtem erfolgreichen Hoststart; bestehende Hearth-Konfiguration bleibt bis dahin unverändert.