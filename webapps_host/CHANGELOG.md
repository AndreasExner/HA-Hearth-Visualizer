# Änderungen

## 0.9.0

- **Haus-Ansicht jetzt als 3D-Modell:** Das Visual `house` zeigt das Architektenmodell (GLB) statt der schematischen Zeichnung, von Südost gesehen. Die Kamera fährt beim Wechsel zwischen Haus, EG und DG weich um.
  - Startseite: Dach geschlossen oder per Schalter „Dach durchsichtig“, damit beide Etagen sichtbar sind. Erdgeschoss und Dachgeschoss sind direkt am Haus anklickbar; Hinweise erscheinen als Schilder am Haus.
  - Etagenansichten: Das Haus wird oberhalb der Raumböden aufgeschnitten, die Raumwerte schweben als kompakte Schilder über den Räumen. Antippen eines Raums öffnet wie bisher den Dialog mit Verlauf und Messquellen.
  - Ohne WebGL oder bei einem Ladefehler bleibt die bisherige Zeichnung als Rückfall sichtbar.
  - Das Modell wird erst nachgeladen (eigener Chunk, 110 kB Modell), die Seite startet sofort mit der Zeichnung.

## 0.8.0

- **Neues Visual „Haus“** (`/apps/house/`): schematisches isometrisches Haus nach den Bauplan-Zeichnungen, von Südost gesehen (SVG, kein WebGL).
  - **Startseite:** Das Haus füllt die Seite, ohne Karten. Erdgeschoss und Dachgeschoss sind anklickbar. Es erscheinen nur Hinweise: offene Fenster und Werte außerhalb des guten Bereichs (18 bis 28 °C, 40 bis 65 % Luftfeuchte). Sind alle Werte gut, steht dort „Keine Auffälligkeiten“.
  - **Etagen:** Je Etage eine Ansicht (`?floor=eg` oder `?floor=dg`, auch direkt in Hearth einbettbar) mit kompakten Raumwerten: Temperatur, Luftfeuchte, Soll-Temperatur der Ventile, offenes Fenster. Die Raumfläche färbt sich bei zu kalt, zu warm, zu trocken oder zu feucht. Die Batterie erscheint nur, wenn sie bei höchstens 20 % liegt oder als schwach gemeldet wird.
  - Antippen eines Raums öffnet einen Dialog mit allen Werten, 24-Stunden-Verlauf für Temperatur und Luftfeuchte und den Messquellen.
  - Die Raumnamen der Pläne weichen von den echten ab (z. B. Küche = Esszimmer, Eltern = Empore); angezeigt werden die echten Namen.
  - Die Temperatur der Heizkörperventile wird bewusst nicht verwendet, nur ihre Soll-Temperatur. Räume ohne Thermometer (derzeit Esszimmer) zeigen „kein Thermometer“.
- Neuer Datendienst `house` mit 62 Messwerten, vorbelegt mit den TP-Link-Geräten (`/config/house.json`, beim Update automatisch angelegt). Im Zuordnungseditor sind die Messwerte nach Raum gruppiert.
- Der Datendienst-Vertrag kennt jetzt Ein/Aus-Werte (`binary_sensor.*`, z. B. Fensterkontakt und „Batterie schwach“) und das Lesen eines Attributs von `climate.*` (Soll-Temperatur). Alles bleibt rein lesend.
- Einstiegs-Weiterleitungen behalten den Parameter `floor` (nur `eg` oder `dg`).

## 0.7.1

- Wärmepumpe: Die Markierung am Heizkreis heißt jetzt „Heizung“, bei Puffer und Warmwasser entfallen die Literangaben, die Beschriftung der Erdsonde ist entfernt.
- Die Energiekarte heißt „Verbrauch und Ertrag heute“; die Werte gelten als Tageswerte.
- Neue Betriebsanzeige „Läuft“ / „Standby“ im Feld Betrieb. Der Umlauf (bewegte Punkte) läuft nur, solange die Wärmepumpe ab 100 W Strom aufnimmt; in den Pausen zwischen den Verdichterläufen steht die Animation bewusst still.

## 0.7.0

- **Neues Visual „Wärmepumpe“** (`/apps/heatpump/`): 3D-Heizraum mit Wärmepumpe, Pufferspeicher und Warmwasserspeicher, die Außenwand ist ausgeblendet. Die Sole-Leitung verläuft unter der Bodenplatte neben das Haus und geht dort senkrecht in zwei Bohrlöcher (2 × 110 m, Tiefe gekürzt dargestellt).
- Wichtige Temperaturen stehen als Markierungen an den Geräten: Vorlauf Ist/Soll an der Wärmepumpe, Warmwasser Ist/Soll am Speicher, Puffer oben/unten, Sole Vorlauf/Rücklauf an der Erdsonde. Leitungen und Pegelstreifen färben sich nach der Temperatur, Punkte zeigen den Umlauf, solange die Wärmepumpe ab 100 W Strom aufnimmt.
- Außentemperatur und Heizkurve stehen links, Leistung und Effizienz rechts; die sechs Energiezähler (Strom, Umweltenergie, Wärme je Heizen und Warmwasser) in einer Karte. Verläufe im Detaildialog für Leistung und alle Temperaturen.
- Neuer Datendienst `heatpump` mit eigener Zuordnung (`/config/heatpump.json`, beim Update automatisch angelegt) und den Einheiten COP und Kurve.
- **Zahlen-Helfer als Quelle:** Neben `sensor.*` sind auch `input_number.*` zuordenbar, etwa als Platzhalter für einen ausgefallenen Sensor (Zuordnung, Verlauf, Suche im Editor).

## 0.6.2

- Host: Anfragebegrenzung (1500 Anfragen pro Minute und Client-Adresse, `/health` ausgenommen) als zusätzlicher Schutz; normale Nutzung ist nicht betroffen.
- Code-Scanning prüft nur noch Quellcode, nicht mehr die gebauten Releases.

## 0.6.1

- Verlaufskurven: Mit der Maus (oder dem Finger auf dem iPad) über die Kurve fahren zeigt eine senkrechte Linie mit Punkt sowie Wert und Uhrzeit des nächstgelegenen Messpunkts. Gilt für alle Kurven in beiden Visuals.

## 0.6.0

- **24-Stunden-Verlauf im Detaildialog** (Antippen eines Messwerts) bei allen Messwerten, für die das sinnvoll ist.
  - Energie: PV, Wechselrichter, Netz, Speicherleistung, Speicherfüllstand, Wärmepumpe, beide Wallboxen und Haus gesamt (aus den Einzelwerten wie im Live-Wert berechnet, Vorzeichen wie dort).
  - Wetter: Temperatur, gefühlte Temperatur, Taupunkt, Luftfeuchte, Luftdruck, Wind, Böen, Windrichtung (als Punkte auf 0–360°), Regenrate, Einstrahlung, Helligkeit, UV-Index und die Terrassenwerte.
  - Bewusst ohne Verlauf: Tageswerte und Tagesspitzen (Regen heute, Ertrag heute, Spitze) sowie die geschätzte Restlast.
- Die Kurve zeigt Minimum und Maximum, bei Werten mit Vorzeichen (Netz, Speicher) eine Nulllinie. Fehlt der Verlauf (HA nicht erreichbar), erscheint keine Kurve.
- Gemeinsame Kurven-Bausteine für beide Visuals (`shared/client/chart.ts`).

## 0.5.2

- Wetter-Visual: Die 3D-Karte ist 30 px höher. Die Tafeln „Windrichtung“ und „Wind“ sitzen oben bündig in der Karte, mit demselben Abstand wie seitlich.
- Im Hearth-Rahmen (620 × 690) sind die Karten etwas straffer, damit alles weiter ohne Scrollen passt.

## 0.5.1

- Wetter-Visual: Die 3D-Szene ist eine einzelne Karte in voller Breite. **Windrichtung** (Kompassrose) steht links, **Windgeschwindigkeit und Böen** stehen rechts in dieser Karte. In schmalen Browserfenstern rücken die Tafeln unter die Szene.
- „Luft“ zeigt Luftdruck und Luftfeuchte nur noch als Zahlen; den 24-Stunden-Verlauf gibt es nur für die Temperatur (der Host bietet für den Luftdruck keinen Verlauf mehr an).
- Sonne, Regen und Terrasse rücken nach oben; im Hearth-Rahmen (620 × 690) passt die Ansicht ohne Scrollen.

## 0.5.0

- **Wetter-Visual mit 3D-Szene** im Stil der Energie-Ansicht: Carport mit Fahrzeug, Wetterstation auf dem Dach (Windmesser dreht sich), Bäume und Hecken. Der **Windsack** hängt bei Windstille, hebt sich mit der Windgeschwindigkeit und flattert stärker; ab etwa 25 km/h steht er waagerecht. Die Richtung ist unerheblich. Schalter für die Animation, Ruhebild bei reduzierter Bewegung.
- Neue Karte **Windrichtung** mit großer Kompassrose (Marke zeigt, woher der Wind weht).
- **Temperatur und Luftdruck mit 24-Stunden-Verlauf**. Im Hearth-Rahmen (620 × 690) bleibt nur der Temperaturverlauf, die Karten stehen dort in drei Spalten.
- Host: Verlauf-Endpunkt `/api/apps/<visual>/history` (rein lesend, 15-Minuten-Raster, 5 Minuten Cache, nur für Messwerte, die der Datendienst dafür freigibt).
- Zugangs- und Zuordnungsseite haben eine Navigation mit Rücksprung zu jedem Visual.

## 0.4.1

- Energie-Visual nutzt jetzt wie das Wetter-Visual die gemeinsamen Bausteine unter `shared/client` (Sitzung und Stream, Snapshot-Parser, Basis-Layout). Aussehen und Verhalten bleiben gleich; rund 90 doppelte CSS-Regeln und die eigene Transportlogik entfallen.
- Ist der Host beim Start nicht erreichbar, zeigt auch das Wetter-Visual jetzt den Hinweisdialog mit „Erneut prüfen“.

## 0.4.0

- **Mapping-Editor** unter „Zugänge & Zuordnung → Zuordnung“ (Ingress, nur HA-Administratoren): Sensorsuche mit Einheitenprüfung und aktuellem Wert, Aktualitätsgrenze je Messwert, Vorzeichen für Speicher und Netz, Verlauf der letzten zehn Stände mit Wiederherstellen. Änderungen gelten sofort, kein Neustart.
- Mehrere Sensoren je Messwert nur noch bei Leistung/Energie (Summe); Temperatur, Feuchte, Druck usw. nehmen genau einen Sensor.
- Die App-Option `battery_positive` entfällt; das Vorzeichen wird im Editor gesetzt (Standard „Unbekannt“, wie bisher).
- Aktualitätsgrenzen über 7 Tage werden abgelehnt.

## 0.3.0

- Neues Visual **Wetter**: schlichte Karten für Temperatur (gefühlt, Taupunkt), Wind (Kompass, Böen), Regen, Luft, Sonne (Einstrahlung, UV, Helligkeit) und Terrasse. Nur Stationswerte, keine Vorhersage.
- Host verallgemeinert: Datendienste liegen unter `server/datasets/` (`energy`, `weather`), jeder mit eigener Mapping-Datei (`/config/energy.json`, `/config/weather.json`). Neue Einheiten: °C, km/h, mm, mm/h, hPa, °, lx, W/m², UV.
- Fehlende Zuordnung blendet die Karte aus (Energie: z. B. zweite Wallbox, Speicher; nur PV, Wechselrichter und Netz sind Pflicht). „Übriges Haus“ rechnet nur mit den zugeordneten Verbrauchern.
- Gemeinsame Browser-Bausteine für neue Visuals (`shared/client`: Sitzung/Stream, Snapshot-Parser, Basis-Layout).
- Energie: „Wallbox Carport“ und „Wallbox Anbau“ umbenannt, „geschätzt“ an der Anbau-Karte entfernt, Karten „Übriges Haus“ und „Wallbox Anbau“ getauscht, sodass beide Wallboxen untereinander stehen.
- Unbekannte Schlüssel oder falsche Einheiten in einer Mapping-Datei verhindern jetzt den Start mit klarer Meldung.

## 0.2.0

Breaking: Das Viewer-Passwort entfällt (Option `viewer_password` wird entfernt).

- Geräte-Zugänge: pro Anzeigegerät ein eigener lesender Token-Link, optional auf ein Visual beschränkt. Nur SHA-256-Hashes in `/config/access.json`, Anzeige des Tokens einmalig.
- Einlösen per `?access=` setzt ein signiertes HttpOnly-Cookie (400 Tage) und leitet auf die Adresse ohne Token um. Widerruf wirkt sofort; Neustarts und Updates melden niemanden ab.
- Neue Ingress-Seite „Zugänge für Anzeigegeräte“ nur für HA-Administratoren (Prüfung über die HA-Benutzerliste, bei Fehlern gesperrt). Erreichbar über das App-Menü „Zugänge verwalten“.
- Fehlversuche werden pro IP begrenzt; Passwort-Login-Endpunkte entfernt (404).
- Migration: Zugangsseite öffnen, je Gerät Link erstellen, Link in die Hearth-iframe-Karte eintragen.

## 0.1.4

- HA kann `last_reported` im JSON-Fragment unveränderter Zustände einfrieren: normaler Zustandsabruf alleine reichte zur Aktualitätskorrektur nicht aus.
- Begrenzte read-only Metadaten-Subscription liest echte HA-Meldezeiten direkt aus State-Objekten, auch ohne Wertwechsel jede Minute.
- Cachezeiten sind keine zertifizierten Meldungen; zeitlich unpassende Metadaten überschreiben keine neueren Werte.
- Echte alte Meldungen bleiben veraltet; kein Erhöhen der Aktualitätsgrenze und keine fingierten Messzeitpunkte.
- Regressionstests für frische Live-Meldung mit altem API-Cache, erneute Abfrage, falsche Zuordnung und ausgefallene Quellen.

## 0.1.3

- Nach Updates weiterverwendete alte Release-Einstiegsseiten folgen beim Reload automatisch dem aktiven Visual, auch über Ingress.
- Alte JS-/CSS-Assets bleiben immutable; eigener aktiver Release und Rollback werden respektiert.
- Bewusste alte Oberflächenvorschau mit `?pin=1`; normale Links immer über `apps/<id>/`.
- Host-/Visual-Versionen getrennt diagnostizierbar über geschützte API, Startlog und Antwortheader.
- Regressionstests für LAN/Ingress, eingebettete Links, eigene Visuals, Assets und Rollback.

## 0.1.2

- Unveränderte HA-Messwerte (z. B. 0 W am Abend) nicht mehr allein wegen alter Änderungszeit fälschlich veraltet: periodischer read-only HA-Abgleich.
- Meldezeit, Änderungszeit und bestätigter HA-Zustand im Detail getrennt; Browser-SSE-Alter unabhängig von Host-Uhr.
- Restlast erklärt veraltete/fehlende oder widersprüchliche Eingangsgrößen.
- Kopfzeile „Übersicht Energie und PV“, Überschrift über der 3D-Szene entfernt.
- Ein Ordner pro Visual unter `visuals/<id>/`; separate Builds/Releases und gemeinsam genutzte, explizit zugeordnete Datendienste.
- Bestehende Energie-URL, HA-Konfiguration und eigene Sensorzuordnungen bleiben erhalten.

## 0.1.1

- Erstes GitHub-App-Repository: Installation und Updates im Home-Assistant-App-Store.
- Eigener kompakter iframe-Modus für Hearth, ohne Hearth-Fork.
- Versionierte, lokal ausgelieferte 3D-Oberfläche mit PV, Speicher, Netz und Verbrauchern.
- App-Updates aktualisieren mitgelieferte Frontends; eigene Frontends und Sensorzuordnungen bleiben erhalten.
- Lesende HA-Anbindung, separater LAN-Login, Ingress, Detailansichten und numerischer WebGL-Fallback.

## 0.1.0

- Lokaler Prototyp und erstes manuell kopierbares HA-App-Paket.