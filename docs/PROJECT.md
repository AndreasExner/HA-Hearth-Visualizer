# HA Hearth Visualizer – Projektbeschreibung

Ausführliche Beschreibung (Deutsch) von Aufbau, Betrieb und Entwicklung. Kurzüberblick: [README](../README.md). Installation und Einrichtung: [INSTALL](INSTALL.md).

Home-Assistant-App-Repository für einen kleinen lokalen **Host mit mehreren unabhängigen Visuals**. Das erste Visual ist die 3D-Übersicht „Energie und PV“: Haus, PV, Speicher, Netz, Wärmepumpe und zwei Ladepunkte. Das zweite ist eine Wetteransicht: 3D-Szene mit Carport, Wetterstation und Windsack (er folgt der Windgeschwindigkeit), daneben Kompassrose und Windstärke, darunter Karten mit den Messwerten. Das dritte zeigt die Erdwärmepumpe im Heizraum: Wärmepumpe, Pufferspeicher und Warmwasserspeicher mit ihren Temperaturen, die Sole-Leitung unter der Bodenplatte und die Erdsonde (2 × 110 m); Energiezähler stehen in einer Karte. Das vierte zeigt das Haus schematisch von Südost mit dem Raumklima jeder Etage. Zu jedem sinnvollen Messwert gibt es im Detaildialog einen 24-Stunden-Verlauf (alle Visuals). Jedes Visual hat seine eigene URL und lässt sich per iframe in Hearth einbetten – **kein Hearth-Fork oder Hearth-Neubuild nötig**.

## Updates und Daten

- Neue Version im App-Store: Repository neu laden, Sicherung erstellen, **Aktualisieren** wählen. Oberfläche danach neu laden. Geräte-Zugänge bleiben bei Updates und Neustarts erhalten.
- Die neue App-Version bringt ihre eigene gebaute Oberfläche mit. Bei Updates werden mitgelieferte Frontends automatisch aktualisiert, solange kein eigenes Release für dieselbe App ausgewählt wurde. Sensorzuordnungen und zusätzliche eigene Frontends bleiben erhalten.
- Konfiguration und Releases liegen persistent im App-Konfigurationsordner, im Container `/config`. Alte Assets bleiben für Rollback erhalten. Für separat aktivierte Frontends bleibt der unabhängige Aktualisierungsweg verfügbar.
- Wechsel von einer früher **lokal kopierten App**: Repository-App ist eine andere HA-App mit eigenem Speicher. Erst sichern; Konfiguration/Releases bei Bedarf bewusst übertragen. Nicht die alte App deinstallieren, bevor die neue funktioniert. Nicht beide auf Host-Port 8100 starten.

### Nach dem Update weiterhin die alte Ansicht?

Für Lesezeichen und Hearth-iframe immer den **stabilen Einstieg** `http://<HA-IP>:8100/apps/energy/` verwenden – nicht die nach dem Öffnen sichtbare Adresse mit `/r/<version>/index.html` kopieren. Auch Ingress kann die zuletzt geöffnete, versionierte Adresse behalten. Ab 0.1.3 leiten alte Einstiegsseiten beim erneuten Aufruf zur **aktiven** Visual-Version weiter. Ein bereits offener Tab muss weiterhin neu geladen werden; es gibt keine erzwungene Navigation während der Nutzung.

Die gebündelten JS-/CSS-Assets alter Versionen bleiben unverändert, damit laufende Seiten und Rollback nicht beschädigt werden. Für eine bewusst versionierte **Oberflächenvorschau** kann an eine konkrete Release-Adresse `?pin=1` angehängt werden; sie verwendet weiterhin den aktuellen Datendienst, keine historischen Messdaten. Ein echter Rollback setzt den aktiven Release-Pointer zurück. Für die Diagnose liefert der angemeldete Host unter `/api/host` App-Version und aktive Visual-Versionen getrennt; HTTP-Header `X-Webapps-Version` und `X-Visual-Version` helfen bei der Pfadprüfung. Keine Deinstallation oder Löschung des Konfigurationsordners nötig.

## Entwicklung

### Ein Ordner pro Visual, ein gemeinsamer Host

- [webapps_host/visuals/energy](../webapps_host/visuals/energy): vollständige Energie-Oberfläche mit eigenem Client und Visual-Definition.
- [webapps_host/visuals/weather](../webapps_host/visuals/weather): Wetteransicht (3D-Szene mit Windsack, Kompassrose und Windstärke, Temperatur, Luft, Regen, Sonne, Terrasse; 24-h-Verlauf im Detaildialog).
- [webapps_host/visuals/heatpump](../webapps_host/visuals/heatpump): Wärmepumpen-Ansicht (3D-Heizraum mit Wärmepumpe, Puffer- und Warmwasserspeicher, Sole-Leitung und Erdsonde; Temperaturen als Markierungen an den Geräten, Energiezähler als Karte). „Läuft“ gilt ab 100 W Leistungsaufnahme.
- [webapps_host/visuals/house](../webapps_host/visuals/house): Raumklima-Ansicht als 3D-Haus (Three.js, Architektenmodell `assets/house.glb`, Rückfall auf die schematische SVG-Zeichnung nach den Bauplänen ohne WebGL): Startseite von Südost mit anklickbaren Etagen und nur Hinweisen, je Etage eine aufgeschnittene Ansicht mit kompakten Raumwerten. Gut sind 18 bis 28 °C und 40 bis 65 % Luftfeuchte, Batterien erscheinen nur bei höchstens 20 % oder Meldung „schwach“. Die Raumnamen der Pläne weichen von den echten ab; die Tabelle steht in `plan.ts` und `server/datasets/house.mjs`. Die Temperatur der Heizkörperventile wird bewusst ignoriert, nur ihre Soll-Temperatur zählt.
- [webapps_host/shared/client](../webapps_host/shared/client): gemeinsame Browser-Helfer für Host-URLs, Transport (Sitzung, Stream, Aktualität), Snapshot-Parser und das Basis-Layout.
- [webapps_host/server](../webapps_host/server): eine HA-Verbindung, Authentifizierung, statische Auslieferung und explizite read-only Datendienste unter `server/datasets/`.
- [webapps_host/config](../webapps_host/config): **je eine Sensorzuordnung pro Datendienst** (`energy.json`, `weather.json`), nicht eine Kopie pro Visual.

**Fehlt im Mapping eine Zuordnung** (z. B. die zweite Wallbox, der Speicher oder der UV-Sensor), erscheint der Messwert nicht im Snapshot und das Visual blendet die zugehörige Karte aus. Pflicht sind nur Werte, ohne die nichts berechnet werden kann (Energie: PV, Wechselrichter, Netz). Ein leerer Eintrag `"entityIds": []` bedeutet ebenfalls „nicht zugeordnet".

Ein weiteres Visual erhält einen eigenen Ordner unter `visuals/<id>/` mit `visual.json` und `client/index.html`. `npm run build` entdeckt und baut alle Visuals getrennt nach `build/<id>/`, anschließend werden unabhängige Releases erzeugt. Das Feld `dataSource` in der Visual-Definition (`energy` oder `weather`) erlaubt mehrere unterschiedliche Darstellungen derselben Daten. Visuals ohne Datendienst sind ebenfalls möglich; neue Datentypen benötigen einen ausdrücklich implementierten Backend-Vertrag (eine Datei unter `server/datasets/`), keine beliebigen HA-Proxys.

URLs bleiben `apps/<visual-id>/`. `/api/apps` liefert die Visual-Liste; `/api/apps/<visual-id>/snapshot` und `events` liefern den im Manifest zugeordneten Datendienst. Die Snapshot-ID bezeichnet den **Datendienst**, also `energy` oder `weather`, nicht zwingend die ID der Oberfläche. Ordner/URLs des bisherigen Energie-Visuals und persistente Sensorzuordnung bleiben kompatibel.

Das vollständige Node-/TypeScript-Projekt befindet sich unter [webapps_host](../webapps_host). Node.js ab Version 22. Abhängigkeiten mit `npm ci` installieren. `npm run build` erzeugt die versionierte Oberfläche, `npm test` prüft den Dienst, `npm run dev` startet eine eindeutig markierte lokale **Demo ohne HA-Verbindung**.

Für ein App-Store-Update **beide Versionsnummern** in [webapps_host/config.yaml](../webapps_host/config.yaml) und [webapps_host/package.json](../webapps_host/package.json) erhöhen (Lockfile synchronisieren), bauen, testen und die neue Oberfläche unter [webapps_host/bundled](../webapps_host/bundled) mit committen. GitHub Actions prüft Tests, reproduzierbare Frontend-Artefakte sowie Containerbuild und Startpfad für beide Architekturen. Der Supervisor baut bei Installation/Update aus diesem Repository; GitHub Actions veröffentlicht **keine Container in einer Registry**.

Weitere Details, Messgrenzen und unabhängige Frontend-Updates: [App-Dokumentation](../webapps_host/DOCS.md). Änderungen: [Changelog](../webapps_host/CHANGELOG.md).

## Aktualität und Restlast

HA-`last_updated` ist die letzte Änderung von Wert/Attributen – **nicht** der letzte Empfang eines unveränderten Messwerts. Zusätzlich kann HA eine **zwischengespeicherte JSON-Meldezeit** ausliefern, obwohl das State-Objekt regelmäßig neu gemeldet wurde. Seit 0.1.4 liest der Host echte `last_reported`-Zeiten deshalb mit einer fest begrenzten read-only Template-Subscription direkt aus den konfigurierten HA-State-Objekten; sie aktualisiert sich durch `now()` auch bei unveränderten Werten jede Minute. Diese Metadaten werden nur einem passenden Zustand/Wert zugeordnet. Der normale 60-Sekunden-Zustandsabgleich bleibt erhalten.

Die aktuelle echte HA-Meldezeit ist für die Aktualität maßgeblich. Zwischengespeicherte API-Zeitstempel werden nicht mehr dafür benutzt. Fehlen verlässliche Meldezeit-Metadaten, gilt ausdrücklich nur der bestätigte HA-Zustand; der physische Gerätemesszeitpunkt bleibt unbekannt. Echte alte Meldungen bleiben veraltet, fehlende Werte bleiben fehlend. Der Dialog trennt Melde-, Änderungs-, Prüf- und gegebenenfalls Cachezeit. UTC und Zeitoffsets werden als Zeitpunkte verglichen, nicht als lokale Uhrzeiten; SSE-Aktualität verwendet die monotone Empfangszeit des Browsers.

„Übriges Haus“ braucht aktuelle Wechselrichter-/Netzdaten und alle zugeordneten Teilverbräuche (Wärmepumpe, Wallboxen). Ohne zugeordneten Teilverbrauch entfällt die Karte. Ist eine Größe fehlend, veraltet oder widersprüchlich, bleibt die Zahl leer und der Detaildialog nennt die Ursache. Es werden keine fehlenden Messwerte durch Null ersetzt.

## Abnahme / Lizenz

Live-Betrieb auf HA OS, Anmeldung per Geräte-Link, Ingress, Zuordnungseditor und Verlaufskurven wurden im Betrieb geprüft. Sensoren können fehlen oder veraltet sein und werden nicht durch Demo-Werte ersetzt. EV9-Fahrzeugleistung und Resthaus sind Schätzungen; Speicherfluss bleibt bis zur Vorzeichenbestätigung ungerichtet.

MIT-Lizenz, siehe [LICENSE](../LICENSE). Abhängigkeiten behalten ihre eigenen Lizenzen; siehe [Drittanbieterhinweise](../webapps_host/THIRD_PARTY_NOTICES.md).