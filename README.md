# Vacuum Control Card

A Lovelace card for robot vacuums that run on the `dreame_vacuum` custom integration. It only uses what the integration exposes for free: the map camera, the vacuum entity, its select/sensor/button entities and the `dreame_vacuum.*` services.

## Features

- **Map** from the integration's map camera, with the robot, charger and path already drawn in. On the card the whole map is fitted into a box `map_height` pixels tall (default 220), whatever its shape, so several cards line up; cleaned area and cleaning time sit on top of it. The expand button (or `map_display: popup`, which replaces the map with a **Map** button) opens it large in a popup with its own Clean / Stop / Dock buttons.
- **Rooms:** tap rooms on the map or in the chip list (numbered in the order you pick them) and choose 1–3 passes. The main button then reads "Clean N rooms"; with nothing selected it cleans everything.
- **Zone:** drag rectangles on the map (up to 5 by default); the main button cleans them.
- **Go to:** tap a point; the main button sends the robot there.
- **Edit map:**
  - draw no-go zones, no-mop zones and virtual walls, erase them, then **Save zones**
  - rename a room, merge two rooms, or split a room by drawing a line across it
- **Controls:** start/resume, pause, stop, dock, locate.
- **Status:** state, current room, battery, and errors/warnings from the robot as a banner with the full description.
- **Cleaning settings:** CleanGenius, cleaning mode, suction, mop humidity / wetness, water volume, route and selected map. Only the ones your model has are shown.
- **Maintenance:** every consumable with percentage left and a reset button.

## Install

### HACS (custom repository)

1. HACS → ⋮ → **Custom repositories** → add this repo's URL, type **Dashboard**.
2. Install **Vacuum Control Card** and reload the browser.

For a private repo, HACS needs a GitHub token with access to it. Otherwise use the manual install.

### Manual

1. Copy `vacuum-control-card.js` to `/config/www/vacuum-control-card.js`.
2. Settings → Dashboards → ⋮ → **Resources** → add `/local/vacuum-control-card.js` as a **JavaScript module**.
3. Reload the browser.

## Configuration

Add the card from the card picker ("Vacuum Control Card") and use the visual editor, or in YAML:

```yaml
type: custom:vacuum-control-card
entity: vacuum.my_vacuum
# optional:
title: Downstairs
map_entity: camera.my_vacuum_map   # found automatically from the same device
show_map: true
show_schedule: true                # the robot's own schedule, shared with its app
show_settings: true
show_consumables: true
max_zones: 5
map_display: inline                # inline = scaled map on the card, popup = only a Map button
map_height: 220                    # map height on the card, in pixels
layout: auto                       # auto = map on the right from 860 px card width, stacked, side
room_names: true                   # false = the map picture already shows the room names
height: calc(100vh - 200px)        # how tall the side-by-side card is (px or any CSS length)
settings:                          # override which select entities appear
  - select.my_vacuum_suction_level
  - select.my_vacuum_cleaning_mode
```

## How it works

- The card finds the map camera, sensors, selects and reset buttons that belong to the same device as `entity`.
- Map clicks are converted into vacuum coordinates with the camera's `calibration_points` attribute (an affine transform), so it works on rotated maps.
- Rooms come from the camera's `rooms` attribute. Restricted zones and walls come from `no_go_areas`, `no_mopping_areas` and `virtual_walls`.

## Known limits

- **Saving zones replaces everything.** `vacuum_set_restricted_zone` overwrites all no-go zones, no-mop zones and walls, so the card always sends the full set. Rotated zones from the Dreame app are saved back as their axis-aligned bounding box.
- **Room tapping uses bounding boxes.** When rooms overlap, tapping the map selects the smallest one. Use the chip list or the room labels for L-shaped rooms.
- **Not included yet:** obstacle photos, cleaning history, carpet editing, per-room custom cleaning, cleaning sequence.

## Development

The card is a single ES module with no build step. Unit tests cover the geometry helpers:

```sh
node --check vacuum-control-card.js
node --test
```

## Updating

Each version is a GitHub release. In HACS, open Vacuum Control Card and update (or **Redownload** and pick the newest version), then hard-refresh the browser (Ctrl+Shift+R; in the companion app: Settings → Companion app → Debugging → Reset frontend cache). The card shows its version in the bottom-right corner.
