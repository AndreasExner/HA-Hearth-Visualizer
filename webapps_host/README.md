# Local Webapps Host

Ein kleiner **HA-OS-App-Dienst** für mehrere eigene Webseiten. Die erste App zeigt Haus, PV, Speicher, Netz, zwei Wallboxen und Wärmepumpe als echte isometrische Three.js-Szene. **Rendering erfolgt auf dem iPad/im Browser**, nicht auf dem HA-Mini-PC. Alle Bibliotheken/Assets werden lokal ausgeliefert. Kein Hearth-Fork, keine Cloud-/KI-Inferenz.

## Architektur

- Node.js/Express: statische versionierte Frontend-Pakete, geschützter lesender Snapshot und SSE-Updates.
- Eine HA-WebSocket-Verbindung im Dienst; nur konfigurierte Sensoren werden in der Datenhaltung behalten. Keine Aktions-/Service-/Dateisystem-Proxy-API für Browser.
- Three.js/TypeScript im Browser; adaptive Größe, DPR maximal 1,5, maximal ca. 30 FPS, Pause bei ausgeblendeter Szene und Reduced Motion, zugängliche Messwerte ohne WebGL.
- Apps unter `apps/<id>/`, immutable Releases unter `apps/<id>/r/<version>/index.html`. Die Registry wird bei Seitenaufruf gelesen; neue Frontends brauchen keinen Container-Neubuild.
- MVP enthält **nur Anzeige und Detailansichten**. Kein Logger, keine Gerätesteuerung, kein beliebiges Hochladen von Backend-Code.

## Lokal entwickeln

Node.js >=22. Nach Installation der npm-Abhängigkeiten: `npm run build`, `npm test`, anschließend `npm run dev`. Die lokale Vorschau läuft unter http://127.0.0.1:8100/ und zeigt **klar gekennzeichnete Beispieldaten**, ohne HA-Verbindung. `npm run release -- --activate-local` aktiviert nach erneutem Build die neue Version für die vorhandene lokale Demo.

Produktionsdaten werden bei Ausfällen niemals durch Demo-Daten ersetzt. Lokaler Live-Modus braucht `HA_WS_URL`, `HA_TOKEN` und ein separates `VIEWER_PASSWORD` in der Prozessumgebung. Keine Tokens in Frontend, Git, URLs oder Chat schreiben. Im HA-App-Betrieb liefert der Supervisor die interne API-Zugangsinformation.

## Sensoren und Messgrenzen

`config/energy.json` enthält die Zuordnung aus der Sensorliste. Zusätzlich wurde `sensor.inverter_wirkleistung` in HA lesend als AC-Wirkleistung verifiziert. Alle Laufzeitwerte müssen eine passende `unit_of_measurement` besitzen. W/kW werden explizit konvertiert; unbekannte/ausgefallene Werte bleiben fehlend.

**Netz:** positiv Einspeisung, negativ Bezug. **Haus gesamt:** Wechselrichter-AC minus Netzeinspeisung. Das enthält bereits WP und Wallboxen. PV-DC und Batterie dürfen nicht nochmals addiert werden. Weitere Erzeuger, Messtoleranz/zeitversetzte Aktualisierung beeinflussen den geschätzten Wert. Negativer unplausibler Verbrauch wird nicht als echte Zahl ausgegeben.

**Speicher:** `battery_positive` ist zunächst `unknown`. Erst nach fachlicher Bestätigung `charge` (positiv Laden) oder `discharge` (positiv Entladen) wählen. Keine Richtungsanimation solange unbekannt.

**Wallbox Anbau:** EV9-BlueLink ist Fahrzeugleistung in kW, keine AC-Wallboxmessung. Sie kann veraltet sein und Ladeverluste ausschließen. Deshalb Schätzkennzeichnung. **Übriges Haus** ist nur eine Schätzung nach Abzug der Unterverbraucher und bleibt leer, wenn dafür Daten fehlen. Huawei-Tagesertrag ist nicht zwingend reiner PV-Ertrag.

## HA-App per GitHub installieren (empfohlen)

1. Home Assistant: **Einstellungen → Apps → App installieren → ⋮ → Repositories**. `https://github.com/AndreasExner/HA-Hearth-Visualizer` hinzufügen.
2. **Hearth Visualizer** installieren. Das Image wird auf dem Gerät aus dem Repository gebaut; gebautes Frontend und Lockfile sind bereits enthalten. Kein Registrykonto, GitHub-Token oder manuelles Kopieren notwendig. Installation braucht Internetzugriff auf GitHub, Containerbasis und npm-Pakete, danach werden die Browserassets lokal ausgeliefert.
3. Vor dem Start in App-Optionen ein neues `viewer_password` mit mindestens **16 Zeichen** setzen. Das Passwort ausschließlich direkt im HA-UI eingeben. Die App verwendet einen eigenen Login, kein HA-Admin-Passwort.
4. `allowed_frame_origins` auf die tatsächlich verwendeten HA-/Hearth-Adressen begrenzen. Default sind die vorhandenen LAN-Adressen. Keine Wildcards.
5. Starten. Ingress im HA-Interface ist auf dem internen Port 8099 nur für den tatsächlichen Supervisor zugänglich. Optional LAN-Port **8100/tcp → 8100** aktivieren. Nicht Hearths Host-Port 8099 überschreiben.
6. Direkte URL: http://192.168.66.20:8100/apps/energy/ . Einmal in demselben Browser/auf dem iPad beim Host anmelden. Danach in Hearth per iframe einbetten. Kein Passwort im iframe-Link. HTTP transportiert Zugangsdaten unverschlüsselt: nur vertrauenswürdiges LAN, HTTPS für produktive Zugangsdaten empfohlen. Ist Hearth HTTPS, muss auch dieser Host über HTTPS erreichbar sein (Mixed Content). Reverse Proxy/TLS nicht automatisch mit eingerichtet.

HA-App hat `homeassistant_api: true`: der **serverseitige** Supervisorzugang hat technisch Adminrechte. Der implementierte Browserzugang bietet ausschließlich freigegebene Messwerte, keinerlei HA-Commands. Der Credential bleibt intern. Alle installierten Webapps sind vertrauenswürdiger eigener Code und teilen sich eine Origin/Sitzung; dies ist keine Sandbox für fremde Plugins.

**App-Store-Updates:** Neue Versionen werden über das Repository angeboten. Vor Aktualisierung sichern; anschließend App aktualisieren, Seite neu laden und ggf. erneut anmelden. Die App installiert mitgelieferte Releases vollständig und aktualisiert ihren aktiven Pointer nur, wenn er noch auf das vorherige mitgelieferte Release zeigt. Individuell aktivierte Frontends, weitere Apps und die eigene Sensorzuordnung bleiben erhalten. Fehlende Update-Baseline bei älteren manuell kopierten Installationen führt vorsichtshalber nicht zum Überschreiben der aktiven Oberfläche.

**Alternative lokales Paket:** `npm run build` und `npm run prepare:ha` erzeugen weiterhin `ha-package/webapps_host/` zum sicheren Kopieren in den lokalen HA-App-Ordner. Repository- und lokale App haben jedoch unterschiedliche HA-IDs und Konfigurationsordner. Ein Wechsel erfordert eine bewusste Datenübernahme; nicht zwei Apps gleichzeitig auf Host-Port 8100 starten oder die alte vor erfolgreicher Umstellung deinstallieren.

**Repository pflegen:** Das veröffentlichte Projekt enthält App-Konfiguration, Dockerfile, vollständigen Quellcode und gebaute Releases unter `webapps_host/`. App-Version in `config.yaml` und `package.json` erhöhen (Lockfile synchronisieren), bauen, testen, gebaute Assets mit committen. GitHub Actions prüft Frontend, Tests und Container für amd64/aarch64. Der initiale Export aus diesem Workspace wird mit `npm run prepare:repo` in das separat geklonte Repository erzeugt; er veröffentlicht keine MCP-, Browser-, Sensorinventar-, Daten- oder Passwortdateien.

## Unabhängige Frontend-Updates / weitere Apps

Gebautes Paket enthält `index.html`, lokale Assets und `manifest.json` (`schemaVersion: 1`, `id`, `name`, `version`, `entry: index.html`). Base-Pfad bei Vite **relativ `./`**; Host-API ist relativ von der versionierten Einstiegsseite aus erreichbar. Keine absolut an Root gebundenen Assets.

Nach Build das neue Release-Verzeichnis aus `bundled/apps/energy/releases/<version>/` in einen **Staging-Ordner außerhalb aktiver Releases** im App-Konfigurationsspeicher kopieren. Mit `node tools/activate.mjs /config <vollständiges-release-verzeichnis>` innerhalb des App-Containers validieren/aktivieren (über vorhandenen administrativen Containerzugriff). Alternativ die vollständige Release-Struktur kopieren, App während atomarem Austausch von `active.json` kurz stoppen und danach starten. `active.json.previous` sichert den vorherigen Pointer. Niemals bestehende Release-Assets in-place überschreiben. Nur ein Administrator/Deployer gleichzeitig darf aktivieren.

Kein öffentlicher ZIP-Uploader im MVP: verhindert Archiv-Pfadtraversal und breite Angriffsfläche. Der Aktivierungshelfer erlaubt nur lokale Asset-Typen, sichere IDs, keine Links/versteckten Dateien und max. 64 MB/2000 Dateien. Eigene JS-Assets sind dennoch ausführbarer Browsercode: ausschließlich eigene geprüfte Pakete installieren.

**Neue Webapps:** weitere IDs/Releases in `active.json` eintragen, ohne Host-Neubuild. Alle können im MVP auf denselben geschützten Energie-Datendienst zugreifen. Zusätzliche fachliche Daten-APIs brauchen eine bewusste Host-Erweiterung; nicht beliebige HA-Entity-Abfragen freischalten. **Rollback:** Pointer auf die erhaltene vorherige Version setzen und Browser neu laden. Die API-Versionsnummer muss zum Frontend passen.

App-Konfiguration/Releases liegen persistent in `/config`, werden in HA-App-Backups einbezogen. Viewer-Sitzungen liegen ausschließlich im RAM; Dienstneustart verlangt erneut Login. `health` misst Dienstverfügbarkeit, nicht HA-Konnektivität; letztere ist in jedem Snapshot sichtbar.

### iPad / iframe-Sitzung

Die App erkennt einen iframe automatisch und verwendet dort einen eigenen **Embedded-Modus**. Bei mindestens 480 × 480 CSS-Pixeln passen Kopfzeile, vier Kennzahlen, 3D-Szene und Verbraucherfeld in die verfügbare Höhe. Zielgröße für Hearth mit Sidebar ist etwa **620 × 690 CSS-Pixel**. In kleineren/kurzen Frames bleibt Scrollen erlaubt, statt Bedienelemente abzuschneiden. Die große Einzelansicht bleibt unverändert. Detaildialoge dürfen für die vollständigen Quelldaten weiterhin intern scrollen.

Embedded-Modus auch außerhalb eines iframe erzwingen: `apps/energy/?view=embedded`. Normale Einbettung braucht den Parameter nicht. Die Anzeige richtet sich nach der **inneren iframe-Größe**, nicht der physischen iPad-Auflösung oder dem Zoom der umgebenden Hearth-Seite. In Hearth eine ausreichend hohe/breite iframe-Karte verwenden; ein zu kleines Rechteck kann die App nicht vergrößern. Dafür ist kein Hearth-Build nötig.

Für Hearth und den Host möglichst **denselben Hostnamen und dasselbe Schema** benutzen, z. B. `http://192.168.66.20:8099` und `http://192.168.66.20:8100`. Verschiedene Ports sind verschiedene Origins, aber hierbei dieselbe Site. Der iframe ruft seine eigene Host-API auf, nicht die Hearth-API. Drittanbieter-Cookie-Sperren werden nicht durch Polling umgangen: bei unterschiedlichen Hostnamen/Schemas eine gemeinsame HTTPS-Site hinter einem lokalen Reverse Proxy einrichten. Login zuerst im direkten Host-Tab testen und danach im iframe. Echte Safari-Sitzung muss noch auf dem Gerät geprüft werden.

Die Source-Zeit ist HA-`last_reported`, falls geliefert, sonst `last_updated`; das ist **kein garantierter Messzeitpunkt des physischen Geräts**. Unveränderte Werte ohne neuen HA-Zeitstempel können daher vorsichtshalber als veraltet erscheinen. Die konfigurierte Aktualitätsgrenze kann je Quelle angepasst werden.

## Grenzen / Abnahme

Tests decken Einheiten/Null/Fehler, AC-Netzbilanz, fehlende Phasen, Auth/Origin/Ingress und Release-Sicherheit ab. Echten iPad-Safari-/Ingress-/Backup-Restore-/Containerbetrieb vor Dauerbetrieb prüfen. Eine voll realistische Hausgeometrie oder historische Messreihen sind nicht enthalten. Demo ist nur für lokale Darstellung, nicht als Nachweis installierter Live-Anbindung. Container-Installation und Einbettung erst nach bestätigtem erfolgreichen Hoststart; bestehende Hearth-Konfiguration bleibt bis dahin unverändert.