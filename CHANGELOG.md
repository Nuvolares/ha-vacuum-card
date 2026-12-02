# Changelog

## 0.1.1 — 2026-12-02

- Map camera detection: picks `camera.<name>_map` even before it has calibration data, and falls back to the vacuum's own name when the entity isn't linked to a device.
- "No map" state now shows a diagnostic (cameras found, camera state, attributes) instead of a broken image.

## 0.1.0 — 2026-12-02

- First version: live map with room, zone and go-to cleaning; map editing (no-go and no-mop zones, virtual walls, rename/merge/split rooms); vacuum controls; status; cleaning settings; consumables with reset; visual editor.
