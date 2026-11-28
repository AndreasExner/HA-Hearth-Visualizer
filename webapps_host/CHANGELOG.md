# Änderungen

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