# HA Hearth Visualizer

[English](#english) · [Deutsch](#deutsch)

[![Add repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FAndreasExner%2FHA-Hearth-Visualizer)

![Energy and PV in Hearth](docs/images/hearth-energy.png)
![Weather station in Hearth](docs/images/hearth-weather.png)

*The red frame marks the part of the Hearth dashboard that is rendered by this app. / Der rote Rahmen markiert den Teil des Hearth-Dashboards, den diese App darstellt.*

## English

A Home Assistant app that serves read-only 3D visuals for the Hearth dashboard. Each visual has its own URL and is embedded as an iframe – **no Hearth fork or rebuild required**.

- **Energy & PV:** isometric 3D house with PV, battery, grid, heat pump and two wall boxes, live power flows and total consumption.
- **Heat pump:** 3D boiler room with heat pump, buffer and hot-water tank, brine line and borehole probe; temperatures on the units, energy counters in one card.
- **House climate:** schematic isometric house from the south-east with a view per floor; only hints on the start page (open windows, values outside the comfort range), compact room values per floor, battery only when low.
- **Weather station:** 3D scene with carport and wind sock, compass rose, wind, temperature, air, rain, sun and terrace values.
- **24 h history** for every meaningful value in the detail dialog, with a cursor showing value and time.
- **Display only:** no Home Assistant actions, no tokens in the browser, per-device revocable access links.
- **Your sensors:** map your own Home Assistant sensors in a built-in editor; unmapped values hide their card.
- Rendering happens in the browser/tablet, all assets are served locally, no cloud.

**Get started:** [Installation guide](docs/INSTALL.md) · [Project description (German)](docs/PROJECT.md) · [Changelog](webapps_host/CHANGELOG.md)

## Deutsch

Eine Home-Assistant-App, die schreibgeschützte 3D-Visuals für das Hearth-Dashboard bereitstellt. Jedes Visual hat eine eigene URL und wird per iframe eingebettet – **kein Hearth-Fork und kein Neubuild nötig**.

- **Energie & PV:** isometrisches 3D-Haus mit PV, Speicher, Netz, Wärmepumpe und zwei Wallboxen, Live-Energieflüsse und Gesamtverbrauch.
- **Wärmepumpe:** 3D-Heizraum mit Wärmepumpe, Puffer- und Warmwasserspeicher, Sole-Leitung und Erdsonde; Temperaturen an den Geräten, Energiezähler in einer Karte.
- **Raumklima:** schematisches isometrisches Haus von Südost mit einer Ansicht je Etage; auf der Startseite nur Hinweise (offene Fenster, Werte außerhalb des guten Bereichs), je Etage kompakte Raumwerte, Batterie nur wenn schwach.
- **Wetterstation:** 3D-Szene mit Carport und Windsack, Kompassrose, Wind, Temperatur, Luft, Regen, Sonne und Terrasse.
- **24-Stunden-Verlauf** zu jedem sinnvollen Messwert im Detaildialog, mit Cursor für Wert und Uhrzeit.
- **Nur Anzeige:** keine HA-Aktionen, keine Tokens im Browser, Zugangslinks je Gerät einzeln widerrufbar.
- **Eigene Sensoren:** Zuordnung im eingebauten Editor; nicht zugeordnete Werte blenden ihre Karte aus.
- Die Darstellung läuft im Browser/Tablet, alle Dateien werden lokal ausgeliefert, keine Cloud.

**Loslegen:** [Installationsanleitung](docs/INSTALL.md) · [Projektbeschreibung](docs/PROJECT.md) · [Änderungen](webapps_host/CHANGELOG.md)

## License / Lizenz

MIT, see [LICENSE](LICENSE). Third-party notices: [THIRD_PARTY_NOTICES](webapps_host/THIRD_PARTY_NOTICES.md).
