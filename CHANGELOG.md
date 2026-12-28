# Changelog

## 0.7.0 — 2026-12-28

- Schedule: choose vacuum, mop or both, the suction and the mop wetness for each time.
- Suction names are those of the app: Quiet, Standard, Intense, Max.

## 0.6.2 — 2026-12-28

- The schedule says what each time does (vacuum, mop, suction) for the settings whose code on the robot is known.

## 0.6.1 — 2026-12-28

- Fixed: the schedule showed every weekday one day late. The robot's week starts on Sunday.

## 0.6.0 — 2026-12-28

- New section "Schedule": shows the times stored on the robot (the same list as in its app), switches them on and off, changes time and days, adds and deletes them. New times clean the same way as an existing one. Option `show_schedule`.

## 0.5.1 — 2026-12-28

- Fixed: settings and maintenance could open although there was no room for them.

## 0.5.0 — 2026-12-28

- With enough room (860 px and more) the controls sit on the left and the map fills the right side; all rooms are visible at once. Narrower cards look the same as before. Option `layout`: `auto`, `stacked` or `side`; `height` sets how tall the side-by-side card is.
- Side by side, cleaning settings and maintenance start opened when there is room for them.
- Option `room_names`: turn the names on the map off when the map picture already has them.

## 0.4.0 — 2026-12-02

- Map size is now a fixed height in pixels (`map_height`, default 220 px) instead of a percentage. The whole map is fitted into that box and centred, so cards line up no matter the map's shape. `map_size` is no longer used — set `map_height` instead.

## 0.3.0 — 2026-12-02

- Map is no longer cropped: on the card the whole map is scaled to `map_size` % (default 50 %, i.e. half the height). Robot-following and the scrolling window from 0.2.0 are removed.
- Popup map: the expand button opens the map large, with the mode tabs and its own Clean / Stop / Dock buttons. `map_display: popup` hides the map on the card and adds a **Map** button instead.
- The card shows its version in the corner, so you can tell whether the browser has the new file.
- Published as GitHub releases from now on, so HACS shows updates.

## 0.2.0 — 2026-12-02

- Compact map: shows `map_height` % (default 50) of the map and follows the robot (or the dock); a manual scroll pauses following for 15 s. An expand button shows the full map, and Edit mode always does.
- Cleaned area and cleaning time sit on top of the map instead of below the controls.
- The main button runs the current selection ("Clean 2 rooms", "Clean 1 zone", "Go"); with nothing selected it is "Clean all". The separate Clean/Go buttons are gone, and the room/zone rows are now one line.
- Robot errors and warnings show as a full-width banner with the integration's description, instead of a squeezed pill next to the title.
- New editor options: visible map height, follow the robot.

## 0.1.1 — 2026-12-02

- Map camera detection: picks `camera.<name>_map` even before it has calibration data, and falls back to the vacuum's own name when the entity isn't linked to a device.
- "No map" state now shows a diagnostic (cameras found, camera state, attributes) instead of a broken image.

## 0.1.0 — 2026-12-02

- First version: live map with room, zone and go-to cleaning; map editing (no-go and no-mop zones, virtual walls, rename/merge/split rooms); vacuum controls; status; cleaning settings; consumables with reset; visual editor.
