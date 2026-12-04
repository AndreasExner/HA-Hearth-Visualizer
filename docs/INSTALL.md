# Installation Guide / Installationsanleitung

[English](#english) · [Deutsch](#deutsch)

---

## English

### Requirements

- Home Assistant OS or Supervised (apps/add-ons available), architecture amd64 or aarch64.
- The Hearth dashboard, or any page that can embed an iframe.
- Internet access from Home Assistant to GitHub and the package sources during installation. Afterwards all browser assets are served locally.
- No GitHub token, no registry login and no protection-mode changes are needed.

### 1. Install the app

1. In Home Assistant open **Settings → Apps → Install app → ⋮ → Repositories**.
2. Add `https://github.com/AndreasExner/HA-Hearth-Visualizer`
   (or use the button in the [README](../README.md)).
3. Install **Hearth Visualizer**. The Supervisor builds the image on the device; this takes a moment.

### 2. Configure the app

1. Set `allowed_frame_origins` to the addresses from which Hearth / Home Assistant is opened, e.g. `http://192.168.1.10:8099`. No wildcards.
2. Under **Network**, set the optional port **8100/tcp** to `8100`. Do not change Hearth's own port 8099.
3. Start the app.

### 3. Map your sensors

Open **Open Web UI** (Ingress, Home Assistant administrators only) and choose **Access & Mapping → Mapping**.

- Pick the sensor for every measurement (sensors and `input_number` helpers, e.g. as a placeholder for an offline sensor). The search checks the unit and shows the current value.
- Several sensors are allowed only for power/energy values (they are summed).
- Set a freshness limit per value and, for battery and grid, the sign convention.
- Changes apply immediately without a restart; the last ten versions can be restored.
- A measurement without a sensor is simply hidden together with its card. Only values needed for calculations are required (energy: PV, inverter, grid).

The preset sensors come from the repository owner's installation, so expect to adjust them.

### 4. Create an access link per display device

1. In the same Web UI choose **Manage access**, enter a name for the device and click **Create link**.
2. Copy the link right away – it is shown only once. It looks like
   `http://<HA-IP>:8100/apps/energy/?access=…&view=embedded`
   (use `/apps/weather/` for the weather view and `/apps/heatpump/` for the heat pump).
3. Put the link into the iframe card of Hearth (or open it directly in a browser). On first use the host stores a cookie valid for 400 days and removes the token from the address.
4. A device can be revoked at any time on the same page.

The token only unlocks the read-only display (optionally just one visual). It is visible to everyone who can open the Hearth configuration in your LAN. Never use a Home Assistant token here.

### 5. Hearth layout and security notes

- The house visual has three views: `/apps/house/` (overview), `/apps/house/?floor=eg` and `?floor=dg` open a floor directly, e.g. one Hearth card per floor.
- The app detects an iframe automatically. Target size in the Hearth content area: about **620 × 690 CSS pixels**. For a quick test append `?view=embedded`.
- Always use the stable entry `http://<HA-IP>:8100/apps/<visual>/`, not the versioned address (`/r/<version>/…`) you may see after opening it.
- Use HTTP only in a trusted LAN; HTTPS is recommended. If Hearth runs over HTTPS, serve the app over HTTPS as well.
- No port forwarding to the internet is needed. The browser API is display-only; there are no Home Assistant actions.

### Updating

Reload the repository in the app store, create a backup and click **Update**, then reload the page. Access links, sensor mapping and custom settings are kept. See [PROJECT.md](PROJECT.md) for details.

### Troubleshooting

| Symptom | Check |
|---|---|
| Page asks for login | Open the personal access link once; check that the device was not revoked. |
| iframe stays empty | `allowed_frame_origins` must contain the exact Hearth/HA address including port. |
| A card is missing | The measurement has no sensor in the mapping. |
| Old layout after update | Reload the page and use the stable entry address. |
| No history curve | The sensor must be recorded by the Home Assistant recorder; unmapped values have no curve. |

---

## Deutsch

### Voraussetzungen

- Home Assistant OS oder Supervised (Apps/Add-ons verfügbar), Architektur amd64 oder aarch64.
- Das Hearth-Dashboard oder eine andere Seite, die einen iframe einbetten kann.
- Beim Installieren braucht Home Assistant Internetzugriff auf GitHub und die Paketquellen. Danach werden alle Browser-Dateien lokal ausgeliefert.
- Kein GitHub-Token, kein Registry-Login und keine Änderung des Schutzmodus nötig.

### 1. App installieren

1. In Home Assistant: **Einstellungen → Apps → App installieren → ⋮ → Repositories**.
2. `https://github.com/AndreasExner/HA-Hearth-Visualizer` hinzufügen
   (oder den Button im [README](../README.md) verwenden).
3. **Hearth Visualizer** installieren. Der Supervisor baut das Image auf dem Gerät; das dauert einen Moment.

### 2. App konfigurieren

1. `allowed_frame_origins` auf die Adressen setzen, unter denen Hearth / Home Assistant geöffnet wird, z. B. `http://192.168.1.10:8099`. Keine Wildcards.
2. Unter **Netzwerk** den optionalen Port **8100/tcp** auf `8100` setzen. Hearths eigenen Port 8099 nicht ändern.
3. App starten.

### 3. Sensoren zuordnen

**Weboberfläche öffnen** (Ingress, nur HA-Administratoren) und **Zugänge & Zuordnung → Zuordnung** wählen.

- Für jeden Messwert den Sensor auswählen (Sensoren und `input_number`-Helfer, z. B. als Platzhalter für einen ausgefallenen Sensor). Die Suche prüft die Einheit und zeigt den aktuellen Wert.
- Mehrere Sensoren sind nur bei Leistung/Energie erlaubt (Summe).
- Je Messwert eine Aktualitätsgrenze, bei Speicher und Netz das Vorzeichen festlegen.
- Änderungen gelten sofort ohne Neustart; die letzten zehn Stände lassen sich wiederherstellen.
- Ein Messwert ohne Sensor blendet seine Karte aus. Pflicht sind nur Werte, ohne die nichts berechnet werden kann (Energie: PV, Wechselrichter, Netz).

Die voreingestellten Sensoren stammen aus der Installation des Repository-Eigentümers und müssen in der Regel angepasst werden.

### 4. Zugangslink je Anzeigegerät erstellen

1. In derselben Weboberfläche **Zugänge verwalten** wählen, einen Namen für das Gerät vergeben und **Link erstellen**.
2. Den Link sofort kopieren – er wird nur einmal angezeigt. Er sieht so aus:
   `http://<HA-IP>:8100/apps/energy/?access=…&view=embedded`
   (für die Wetteransicht `/apps/weather/`, für die Wärmepumpe `/apps/heatpump/`).
3. Den Link in die iframe-Karte von Hearth eintragen (oder direkt im Browser öffnen). Beim ersten Aufruf setzt der Host ein 400 Tage gültiges Cookie und entfernt das Token aus der Adresse.
4. Einzelne Geräte lassen sich auf derselben Seite jederzeit widerrufen.

Das Token gibt nur die lesende Anzeige frei (optional nur ein Visual). Es ist für jeden sichtbar, der die Hearth-Konfiguration im LAN öffnen kann. Kein Home-Assistant-Token verwenden.

### 5. Hearth-Layout und Sicherheitshinweise

- Die Haus-Ansicht hat drei Ansichten: `/apps/house/` (Übersicht), `/apps/house/?floor=eg` und `?floor=dg` öffnen eine Etage direkt, z. B. eine Hearth-Karte je Etage.
- Die App erkennt einen iframe selbstständig. Zielgröße im Hearth-Inhaltsbereich: etwa **620 × 690 CSS-Pixel**. Zum schnellen Testen `?view=embedded` anhängen.
- Immer den stabilen Einstieg `http://<HA-IP>:8100/apps/<visual>/` verwenden, nicht die versionierte Adresse (`/r/<version>/…`), die nach dem Öffnen sichtbar wird.
- HTTP nur im vertrauenswürdigen LAN; HTTPS wird empfohlen. Läuft Hearth über HTTPS, die App ebenfalls über HTTPS anbieten.
- Keine Portfreigabe ins Internet nötig. Die Browser-API ist nur zur Anzeige da; es gibt keine HA-Aktionen.

### Aktualisieren

Repository im App-Store neu laden, Sicherung erstellen, **Aktualisieren** wählen, danach die Seite neu laden. Zugangslinks, Sensorzuordnung und eigene Einstellungen bleiben erhalten. Details: [PROJECT.md](PROJECT.md).

### Fehlersuche

| Symptom | Prüfen |
|---|---|
| Seite verlangt Anmeldung | Den persönlichen Zugangslink einmal öffnen; prüfen, ob das Gerät widerrufen wurde. |
| iframe bleibt leer | `allowed_frame_origins` muss die exakte Hearth-/HA-Adresse samt Port enthalten. |
| Eine Karte fehlt | Für den Messwert ist in der Zuordnung kein Sensor eingetragen. |
| Nach Update altes Layout | Seite neu laden und den stabilen Einstieg verwenden. |
| Keine Verlaufskurve | Der Sensor muss vom Recorder von Home Assistant aufgezeichnet werden; nicht zugeordnete Werte haben keine Kurve. |
