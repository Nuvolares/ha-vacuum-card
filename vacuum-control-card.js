/*
 * Vacuum Control Card
 * A Lovelace card for robot vacuums from the dreame_vacuum integration.
 * It uses only the integration's public entities and services: the map camera,
 * the vacuum entity, select/sensor/button entities and the dreame_vacuum.* services.
 */

const VERSION = "0.7.0";
/** From this width on (px) the controls sit left of the map instead of below it. */
const SIDE_FROM = 860;

/** Controls beside the map? layout: auto (by width), stacked or side. A map that only opens as a popup needs no room. */
export function sideBySide(config, width) {
  if (!config.show_map || config.map_display === "popup") return false;
  if (config.layout === "stacked") return false;
  return config.layout === "side" ? width >= 600 : width >= SIDE_FROM;
}
const DOMAIN = "dreame_vacuum";
const MIN_ZONE_MM = 200;
const WALL_HIT_MM = 250;

/* ------------------------------------------------------------------ */
/* Geometry: map image pixels <-> vacuum coordinates (mm)             */
/* ------------------------------------------------------------------ */

function det3(m) {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function solve3(m, v) {
  const d = det3(m);
  if (!d) return null;
  return [0, 1, 2].map((i) => det3(m.map((row, r) => row.map((x, c) => (c === i ? v[r] : x)))) / d);
}

/** Affine transform from the camera's calibration_points (3 vacuum/map pairs). */
export function solveAffine(points) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const p = points.slice(0, 3);
  if (p.some((q) => !q || !q.vacuum || !q.map)) return null;
  const m = p.map((q) => [q.vacuum.x, q.vacuum.y, 1]);
  const ax = solve3(m, p.map((q) => q.map.x));
  const ay = solve3(m, p.map((q) => q.map.y));
  if (!ax || !ay) return null;
  return { a: ax[0], b: ax[1], c: ax[2], d: ay[0], e: ay[1], f: ay[2] };
}

export function toMap(t, x, y) {
  return [t.a * x + t.b * y + t.c, t.d * x + t.e * y + t.f];
}

export function toVacuum(t, mx, my) {
  const det = t.a * t.e - t.b * t.d;
  const dx = mx - t.c;
  const dy = my - t.f;
  return [(t.e * dx - t.b * dy) / det, (-t.d * dx + t.a * dy) / det];
}

export function normRect(x0, y0, x1, y1) {
  return [
    Math.round(Math.min(x0, x1)),
    Math.round(Math.min(y0, y1)),
    Math.round(Math.max(x0, x1)),
    Math.round(Math.max(y0, y1)),
  ];
}

/** Restricted area (dict x0..y3, or flat array) -> axis-aligned [x0,y0,x1,y1]. */
export function areaToRect(a) {
  let xs;
  let ys;
  if (Array.isArray(a)) {
    if (a.length >= 8) {
      xs = [a[0], a[2], a[4], a[6]];
      ys = [a[1], a[3], a[5], a[7]];
    } else if (a.length >= 4) {
      xs = [a[0], a[2]];
      ys = [a[1], a[3]];
    }
  } else if (a && typeof a === "object") {
    xs = [a.x0, a.x1, a.x2, a.x3].filter((v) => v != null);
    ys = [a.y0, a.y1, a.y2, a.y3].filter((v) => v != null);
  }
  if (!xs || !xs.length || !ys || !ys.length) return null;
  return normRect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
}

export function wallToLine(w) {
  if (Array.isArray(w)) return w.length >= 4 ? w.slice(0, 4).map(Math.round) : null;
  if (w && typeof w === "object" && w.x0 != null) return [w.x0, w.y0, w.x1, w.y1].map(Math.round);
  return null;
}

export function inRect(r, x, y) {
  return x >= Math.min(r[0], r[2]) && x <= Math.max(r[0], r[2]) && y >= Math.min(r[1], r[3]) && y <= Math.max(r[1], r[3]);
}

/** Weekday of each digit in the robot's "repeats" text: its week starts on Sunday (checked against the app). */
export const SCHEDULE_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The robot keeps its schedule as one text; this builds it from the list the integration publishes. */
export function scheduleText(list) {
  return list
    .map((s) =>
      [s.id, s.invalid ? 3 : s.enabled ? 1 : 0, s.time, s.repeats, s.once ? 0 : 1, s.map_id, s.suction_level, s.water_volume, s.options?.length ? s.options.join(",") : 0].join("-")
    )
    .join(";");
}

export const JOB_MODES = { 1: "Vacuum", 2: "Vacuum + mop", 3: "Mop" };
export const JOB_SUCTION = ["Quiet", "Standard", "Intense", "Max"];

/**
 * What a time does. Found by comparing times made in the robot's app: the integration's "suction_level" is really the
 * mop wetness (1-32), and "water_volume" holds suction in bits 24-25 and the mode in bits 4-6. Everything else in
 * there is unknown and stays as it is. Robots that store something else get null: no label, nothing to change.
 */
export function readJob(job) {
  const w = Number(job.water_volume);
  if (!Number.isInteger(w) || w >>> 28 !== 1 || !JOB_MODES[(w >> 4) & 7]) return null;
  return { mode: (w >> 4) & 7, suction: (w >> 24) & 3, wet: Math.max(1, Math.min(32, Number(job.suction_level) || 16)) };
}
export function writeJob(job, { mode, suction, wet }) {
  return { ...job, suction_level: mode === 1 ? job.suction_level : wet, water_volume: (job.water_volume & ~0x03000070) | (suction << 24) | (mode << 4) };
}
export function jobKind(job) {
  const k = readJob(job);
  return !k ? "" : k.mode === 3 ? JOB_MODES[3] : `${JOB_MODES[k.mode]} · ${JOB_SUCTION[k.suction]}`;
}

export function dayText(repeats, once) {
  const on = SCHEDULE_DAYS.filter((_, i) => repeats[i] === "1");
  if (once || !on.length) return "Once";
  if (on.length === 7) return "Every day";
  const t = on.join(" ");
  return t === "Mon Tue Wed Thu Fri" ? "Weekdays" : t === "Sun Sat" ? "Weekend" : on.join(", ");
}

/** Smallest room bounding box that contains the point. */
export function pickRoom(rooms, x, y) {
  let best = null;
  let bestArea = Infinity;
  for (const r of rooms) {
    const rect = [r.x0, r.y0, r.x1, r.y1];
    if (!inRect(rect, x, y)) continue;
    const area = Math.abs((r.x1 - r.x0) * (r.y1 - r.y0));
    if (area < bestArea) {
      bestArea = area;
      best = r;
    }
  }
  return best;
}

export function distToSegment(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - x0) * dx + (py - y0) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

/** Rooms from the camera's "rooms" attribute, as a sorted list. */
export function parseRooms(attr) {
  if (!attr || typeof attr !== "object") return [];
  const list = Array.isArray(attr) ? attr : Object.entries(attr).map(([k, v]) => ({ room_id: Number(k), ...v }));
  return list
    .filter((r) => r && r.x0 != null && r.x1 != null && r.y0 != null && r.y1 != null)
    .map((r) => ({ ...r, id: Number(r.room_id ?? r.id), label: r.custom_name || r.name || `Room ${r.room_id ?? r.id}` }))
    .sort((a, b) => a.id - b.id);
}

/* ------------------------------------------------------------------ */
/* Card                                                               */
/* ------------------------------------------------------------------ */

const Base = globalThis.HTMLElement ?? class {};

const SETTING_KEYS = [
  "cleangenius",
  "cleaning_mode",
  "suction_level",
  "mop_pad_humidity",
  "wetness_level",
  "water_volume",
  "cleaning_route",
  "selected_map",
];

const MODES = [
  { id: "rooms", icon: "mdi:floor-plan", label: "Rooms" },
  { id: "zone", icon: "mdi:selection-drag", label: "Zone" },
  { id: "goto", icon: "mdi:map-marker-radius", label: "Go to" },
  { id: "edit", icon: "mdi:pencil-ruler", label: "Edit map" },
];

const TOOLS = [
  { id: "select", icon: "mdi:cursor-default-click", label: "Select rooms" },
  { id: "nogo", icon: "mdi:cancel", label: "No-go zone" },
  { id: "nomop", icon: "mdi:water-off", label: "No-mop zone" },
  { id: "wall", icon: "mdi:wall", label: "Virtual wall" },
  { id: "erase", icon: "mdi:eraser", label: "Erase" },
  { id: "split", icon: "mdi:vector-line", label: "Split room" },
];

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const STYLE = `
:host { display: block; }
[hidden] { display: none !important; }
.diag { margin-top: 8px; font-size: .75rem; text-align: left; font-family: var(--code-font-family, monospace); white-space: pre-wrap; word-break: break-all; }
ha-card { overflow: hidden; padding-bottom: 8px; }
.head { display: flex; align-items: center; gap: 12px; padding: 16px 16px 8px; }
.head .title { flex: 1; min-width: 0; }
.head .name { font-size: 1.15rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.head .sub { color: var(--secondary-text-color); font-size: 0.85rem; margin-top: 2px; }
.pill { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 999px;
  background: var(--secondary-background-color); font-size: 0.85rem; white-space: nowrap; }
.pill ha-icon { --mdc-icon-size: 18px; }
.pill.err { background: color-mix(in srgb, var(--error-color, #db4437) 18%, transparent); color: var(--error-color, #db4437); }

.map-wrap { position: relative; margin: 4px 12px; border-radius: 14px; overflow: hidden;
  background: var(--secondary-background-color); min-height: 120px; }
/* Inline: a box of exactly map_height px; the whole map is fitted inside it and centred. */
.map-fit { height: var(--map-h, 220px); display: flex; align-items: center; justify-content: center; }
.map-inner { position: relative; width: min(100%, calc(var(--map-h, 220px) * var(--map-aspect, 1))); }
.map-section.open .map-fit { height: auto; }
/* Wide: controls on the left, the map fills the whole right side. */
ha-card.side { --side-w: clamp(320px, 36%, 440px); position: relative; box-sizing: border-box; padding-right: calc(100% - var(--side-w)); min-height: max(var(--side-h, 0px), calc(var(--map-min, 220px) + 24px)); }
ha-card.side .map-section:not(.open) .map-wrap { position: absolute; left: var(--side-w); right: 12px; top: 12px; bottom: 12px; margin: 0; }
ha-card.side .map-section:not(.open) .map-fit { height: 100%; container-type: size; }
ha-card.side .map-section:not(.open) .map-inner { width: min(100cqw, calc(100cqh * var(--map-aspect, 1))); }
ha-card.side .map-section:not(.open) .chips.line { flex-wrap: wrap; }
ha-card.side .map-section:not(.open) .scroll-x { overflow: visible; }
ha-card.side .map-section:not(.open) .row.nowrap { align-items: flex-start; }
.map-wrap img { display: block; width: 100%; height: auto; user-select: none; -webkit-user-drag: none; }
.map-section.popup-only:not(.open) { display: none; }
.map-section:not(.open) .popup-head, .map-section:not(.open) .popup-actions { display: none; }
.map-section.open { position: fixed; z-index: 1001; left: 50%; top: 50%; transform: translate(-50%, -50%);
  width: min(96vw, 760px); max-height: 94vh; overflow-y: auto; padding: 4px 0 14px;
  background: var(--ha-card-background, var(--card-background-color, #fff)); color: var(--primary-text-color);
  border-radius: 20px; box-shadow: 0 12px 40px rgba(0,0,0,.35); }
/* Popup: map as large as fits — full width, but no taller than ~65% of the screen. */
.map-section.open .map-inner { width: min(100%, calc(65vh * var(--map-aspect, 1))); }
.map-section.open .map-btn { display: none; }
.map-backdrop { position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,.5); }
.popup-head { display: flex; align-items: center; padding: 8px 12px 4px 16px; }
.popup-head .name { flex: 1; font-weight: 600; font-size: 1.1rem; }
.popup-actions { display: flex; gap: 8px; margin: 12px 12px 0; }
.popup-actions .big { flex: 1; justify-content: center; }
.controls.five { grid-template-columns: repeat(5, 1fr); }
.map-wrap svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.map-stats { position: absolute; left: 8px; bottom: 8px; display: flex; gap: 6px; pointer-events: none; }
.map-stats span, .map-btn { display: inline-flex; align-items: center; gap: 4px; padding: 4px 9px; border-radius: 999px; font-size: .8rem;
  background: color-mix(in srgb, var(--card-background-color, #fff) 82%, transparent); backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px); box-shadow: 0 1px 3px rgba(0,0,0,.18); }
.map-stats ha-icon, .map-btn ha-icon { --mdc-icon-size: 16px; color: var(--secondary-text-color); }
.map-btn { position: absolute; right: 8px; bottom: 8px; padding: 6px; }
.ver { text-align: right; font-size: .65rem; color: var(--secondary-text-color); opacity: .6; margin: 6px 12px 0; }
.alert { display: flex; gap: 10px; align-items: flex-start; margin: 0 12px 8px; padding: 10px 12px; border-radius: 12px; font-size: .85rem; }
.alert ha-icon { --mdc-icon-size: 22px; flex: none; }
.alert .t { font-weight: 600; }
.alert .d { margin-top: 2px; opacity: .85; line-height: 1.35; }
.alert.err { background: color-mix(in srgb, var(--error-color, #db4437) 14%, transparent); color: var(--error-color, #db4437); }
.alert.warn { background: color-mix(in srgb, var(--warning-color, #ffa600) 16%, transparent); color: var(--primary-text-color); }
.alert.warn ha-icon { color: var(--warning-color, #ffa600); }
.row.nowrap { flex-wrap: nowrap; min-height: 34px; }
.scroll-x { overflow-x: auto; scrollbar-width: none; min-width: 0; }
.scroll-x::-webkit-scrollbar { display: none; }
.chips.line { flex-wrap: nowrap; }
.chips.line .chip { white-space: nowrap; flex: none; }
.icon-btn { padding: 6px; border-radius: 999px; flex: none; }
.map-empty { padding: 48px 16px; text-align: center; color: var(--secondary-text-color); }
.room-label { font-weight: 600; paint-order: stroke; stroke: rgba(0,0,0,.55); fill: #fff; cursor: pointer; }
.a-sel, .a-zone, .a-draw, .a-halo, .a-pt { fill: var(--primary-color); stroke: var(--primary-color); }
.a-sel { fill-opacity: .22; } .a-zone { fill-opacity: .2; } .a-draw { fill-opacity: .15; }
.a-halo { fill-opacity: .25; stroke: none; } .a-pt { stroke: #fff; }
.a-nogo { fill: var(--error-color, #db4437); fill-opacity: .25; stroke: var(--error-color, #db4437); }
.a-nomop { fill: var(--info-color, #039be5); fill-opacity: .25; stroke: var(--info-color, #039be5); }
.l-wall { stroke: var(--error-color, #db4437); } .l-draw { stroke: var(--primary-color); }
.room-label.sel { fill: var(--primary-color); stroke: #fff; }

.tabs { display: flex; gap: 4px; margin: 10px 12px 0; padding: 4px; border-radius: 12px; background: var(--secondary-background-color); }
.tabs button { flex: 1; }
button { font: inherit; color: inherit; border: none; background: none; cursor: pointer; border-radius: 10px;
  padding: 8px 6px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
button:disabled { opacity: .4; cursor: default; }
button ha-icon { --mdc-icon-size: 20px; }
.tabs button.on { background: var(--card-background-color, #fff); color: var(--primary-color); box-shadow: 0 1px 3px rgba(0,0,0,.15); }
.tabs button span, .tools button span { font-size: .8rem; }

.panel { margin: 10px 12px 0; display: flex; flex-direction: column; gap: 10px; }
.hint { color: var(--secondary-text-color); font-size: .85rem; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { padding: 6px 12px; border-radius: 999px; border: 1px solid var(--divider-color); font-size: .85rem; }
.chip.on { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: var(--primary-color); }
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.row .grow { flex: 1; }
.stepper { display: inline-flex; align-items: center; border: 1px solid var(--divider-color); border-radius: 999px; }
.stepper button { padding: 4px 10px; }
.stepper b { min-width: 28px; text-align: center; font-size: .9rem; }
.primary { background: var(--primary-color); color: var(--text-primary-color, #fff); padding: 8px 16px; border-radius: 999px; }
.ghost { border: 1px solid var(--divider-color); padding: 7px 14px; border-radius: 999px; }
.tools { display: flex; flex-wrap: wrap; gap: 4px; }
.tools button { border: 1px solid var(--divider-color); padding: 6px 10px; }
.tools button.on { border-color: var(--primary-color); color: var(--primary-color); }

.controls { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 12px 0; }
.controls button { flex-direction: column; padding: 10px 4px; background: var(--secondary-background-color); border-radius: 14px; font-size: .8rem; }
.controls button ha-icon { --mdc-icon-size: 24px; }
.controls button.main { background: var(--primary-color); color: var(--text-primary-color, #fff); }

.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(90px, 1fr)); gap: 8px; margin: 12px 12px 0; }
.stat { background: var(--secondary-background-color); border-radius: 12px; padding: 8px 10px; }
.stat .v { font-weight: 600; }
.stat .k { color: var(--secondary-text-color); font-size: .75rem; }

details { margin: 12px 12px 0; border-top: 1px solid var(--divider-color); padding-top: 8px; }
summary { cursor: pointer; font-weight: 600; padding: 4px 0; list-style: none; display: flex; align-items: center; gap: 8px; }
summary::-webkit-details-marker { display: none; }
summary::after { content: "▸"; margin-left: auto; transition: transform .2s; color: var(--secondary-text-color); }
details[open] summary::after { transform: rotate(90deg); }
.settings-body { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; padding: 6px 0; }
.setting label { display: block; color: var(--secondary-text-color); font-size: .75rem; margin-bottom: 3px; }
.setting select { width: 100%; font: inherit; padding: 7px 8px; border-radius: 10px; border: 1px solid var(--divider-color);
  background: var(--card-background-color, #fff); color: var(--primary-text-color); }
.sched { display: flex; flex-direction: column; gap: 6px; padding: 6px 0; }
.job { display: flex; align-items: center; gap: 12px; padding: 6px 6px 6px 12px; border-radius: 12px; background: var(--secondary-background-color); }
.job .what { flex: 1; display: flex; align-items: baseline; justify-content: flex-start; gap: 10px; padding: 4px 0; min-width: 0; text-align: left; }
.job .what b { white-space: nowrap; font-size: 1.05rem; font-weight: 600; }
.job .what span { color: var(--secondary-text-color); font-size: .82rem; }
.job.off .what { opacity: .55; }
.sw { width: 42px; height: 24px; padding: 3px; border-radius: 999px; background: var(--divider-color); justify-content: flex-start; flex: none; }
.sw i { width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: transform .15s; }
.sw.on { background: var(--primary-color); } .sw.on i { transform: translateX(18px); }
.job-edit { display: flex; flex-direction: column; gap: 10px; padding: 10px 12px; border-radius: 12px; background: var(--secondary-background-color); }
.job-edit input, .job-edit select { max-width: 100%; font: inherit; padding: 6px 10px; border-radius: 10px; border: 1px solid var(--divider-color); background: var(--card-background-color, #fff); color: var(--primary-text-color); }
.job-edit .pick { display: flex; gap: 4px; }
.job-edit .pick .chip { flex: 1; padding: 6px 2px; font-size: .78rem; white-space: nowrap; }
.job-edit .pick + .hint { margin-bottom: -6px; }
.job-edit .wet { display: flex; align-items: center; gap: 8px; }
.job-edit .wet input { flex: 1; min-width: 0; padding: 0; accent-color: var(--primary-color); }
.job-edit .days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
.job-edit .days .chip { padding: 6px 0; font-size: .78rem; }
.cons { display: flex; flex-direction: column; gap: 8px; padding: 6px 0; }
.con { display: grid; grid-template-columns: 1fr auto auto; gap: 8px; align-items: center; }
.con .bar { grid-column: 1 / -1; height: 6px; border-radius: 3px; background: var(--divider-color); overflow: hidden; }
.con .bar i { display: block; height: 100%; background: var(--primary-color); }
.con .bar i.low { background: var(--warning-color, #ffa600); }
.con .bar i.out { background: var(--error-color, #db4437); }
.con .pct { color: var(--secondary-text-color); font-size: .85rem; }
.toast { margin: 10px 12px 0; padding: 8px 12px; border-radius: 10px; font-size: .85rem;
  background: color-mix(in srgb, var(--primary-color) 14%, transparent); }
.toast.err { background: color-mix(in srgb, var(--error-color, #db4437) 16%, transparent); color: var(--error-color, #db4437); }
`;

class VacuumControlCard extends Base {
  constructor() {
    super();
    this._mode = "rooms";
    this._sel = [];
    this._zones = [];
    this._point = null;
    this._repeats = 1;
    this._edit = null;
    this._tool = "select";
    this._drag = null;
    this._line = null;
    this._toastMsg = null;
    this._built = false;
  }

  static getStubConfig(hass) {
    const ids = Object.keys(hass.states).filter((e) => e.startsWith("vacuum."));
    const dreame = ids.find((e) => hass.entities?.[e]?.platform === DOMAIN);
    return { entity: dreame || ids[0] || "" };
  }

  static getConfigElement() {
    return document.createElement("vacuum-control-card-editor");
  }

  setConfig(config) {
    if (!config || !config.entity) throw new Error("Set 'entity' to your vacuum entity");
    this._config = {
      show_map: true,
      show_schedule: true,
      show_settings: true,
      show_consumables: true,
      max_zones: 5,
      map_display: "inline",
      map_height: 220,
      layout: "auto",
      room_names: true,
      ...config,
    };
    this._built = false;
    if (this._hass) this._build();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (!this._built) return this._build();
    if (!old || (this._watch || []).some((id) => old.states[id] !== hass.states[id])) this._update();
  }

  getCardSize() {
    return 9;
  }

  /* ---------------- data ---------------- */

  get _vac() {
    return this._hass.states[this._config.entity];
  }

  _deviceEntities() {
    const reg = this._hass.entities || {};
    const dev = reg[this._config.entity]?.device_id;
    if (!dev) return [];
    return Object.values(reg)
      .filter((e) => e.device_id === dev && !e.hidden && this._hass.states[e.entity_id])
      .map((e) => e.entity_id);
  }

  _find(ents, domain, suffix) {
    // Shortest match wins, so "_cleaning_time" doesn't pick "_total_cleaning_time".
    return ents
      .filter((e) => e.startsWith(domain + ".") && e.endsWith(suffix))
      .sort((a, b) => a.length - b.length)[0];
  }

  _collect() {
    const ents = this._deviceEntities();
    const st = this._hass.states;
    let camera = this._config.map_entity;
    // Main live map is camera.<name>_map; saved maps are _map_1, _map_2…; wifi maps contain "wifi".
    const allCams = ents.filter((e) => e.startsWith("camera."));
    if (!camera) {
      const live = allCams.filter((e) => !/wifi|_map_data$/.test(e));
      camera =
        live.find((e) => /_map$/.test(e)) ||
        live.find((e) => st[e].attributes.calibration_points) ||
        live[0];
    }
    // Fallback when the device registry gives nothing (e.g. entity not linked to a device).
    if (!camera) {
      const base = this._config.entity.replace(/^vacuum\./, "");
      if (st[`camera.${base}_map`]) camera = `camera.${base}_map`;
    }
    this._diag = { deviceEntities: ents.length, cameras: allCams, camera: camera || null };
    const settings = this._config.settings
      ? this._config.settings.filter((e) => st[e])
      : SETTING_KEYS.map((k) => this._find(ents, "select", "_" + k)).filter(Boolean);
    const resets = ents.filter((e) => e.startsWith("button.") && e.includes("reset_"));
    const consumables = ents
      .filter((e) => e.startsWith("sensor.") && e.endsWith("_left") && st[e].attributes.unit_of_measurement === "%")
      .map((e) => {
        const reset = resets.find((b) => e.endsWith("_" + b.split("reset_").pop() + "_left"));
        return { entity: e, reset };
      });
    this._ents = {
      camera,
      battery: this._find(ents, "sensor", "_battery_level"),
      area: this._find(ents, "sensor", "_cleaned_area"),
      time: this._find(ents, "sensor", "_cleaning_time"),
      error: this._find(ents, "sensor", "_error"),
      room: this._find(ents, "sensor", "_current_room"),
      settings,
      consumables,
    };
    const e = this._ents;
    this._watch = [
      this._config.entity,
      e.camera,
      e.battery,
      e.area,
      e.time,
      e.error,
      e.room,
      ...e.settings,
      ...e.consumables.map((c) => c.entity),
    ].filter(Boolean);
  }

  _map() {
    const cam = this._ents.camera && this._hass.states[this._ents.camera];
    if (!cam) return null;
    const a = cam.attributes;
    return {
      picture: a.entity_picture,
      t: solveAffine(a.calibration_points),
      rooms: parseRooms(a.rooms),
      nogo: (a.no_go_areas || []).map(areaToRect).filter(Boolean),
      nomop: (a.no_mopping_areas || []).map(areaToRect).filter(Boolean),
      walls: (a.virtual_walls || []).map(wallToLine).filter(Boolean),
      robot: a.vacuum_position && a.vacuum_position.x != null ? a.vacuum_position : null,
      charger: a.charger_position && a.charger_position.x != null ? a.charger_position : null,
    };
  }

  _name(id) {
    const s = this._hass.states[id];
    if (!s) return id;
    const full = s.attributes.friendly_name || id;
    const dev = this._vac?.attributes.friendly_name;
    return dev && full.startsWith(dev + " ") ? full.slice(dev.length + 1) : full;
  }

  _fmt(id, state) {
    const s = this._hass.states[id];
    if (!s) return "";
    try {
      return this._hass.formatEntityState ? this._hass.formatEntityState(s, state) : state ?? s.state;
    } catch (_) {
      return state ?? s.state;
    }
  }

  /* ---------------- services ---------------- */

  async _call(domain, service, data = {}, ok) {
    try {
      await this._hass.callService(domain, service, { entity_id: this._config.entity, ...data });
      if (ok) this._toast(ok);
      return true;
    } catch (err) {
      this._toast(err?.message || String(err), true);
      return false;
    }
  }

  _toast(msg, err = false) {
    this._toastMsg = { msg, err };
    this._renderToast();
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this._toastMsg = null;
      this._renderToast();
    }, 5000);
  }

  /* ---------------- render ---------------- */

  _build() {
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>${STYLE}</style>
      <ha-card>
        <div class="head"></div>
        <div class="alert" hidden></div>
        ${this._config.show_map ? `<div class="map-backdrop" data-action="popup-close" hidden></div>
        <div class="map-section${this._popupOnly ? " popup-only" : ""}">
          <div class="popup-head"><span class="name">Map</span>
            <button class="icon-btn" data-action="popup-close" title="Close"><ha-icon icon="mdi:close"></ha-icon></button></div>
          <div class="map-wrap">
            <div class="map-fit"><div class="map-inner"><img alt=""><svg xmlns="http://www.w3.org/2000/svg"></svg></div></div>
            <div class="map-stats"></div>
            <button class="map-btn" data-action="popup-open" title="Open large map"><ha-icon icon="mdi:arrow-expand"></ha-icon></button>
            <div class="map-empty" hidden>No map available yet</div>
          </div>
          <div class="tabs"></div><div class="panel"></div>
          <div class="popup-actions"></div>
        </div>` : ""}
        <div class="toast" hidden></div>
        <div class="controls"></div>
        ${this._config.show_map ? "" : `<div class="stats"></div>`}
        ${this._config.show_schedule ? `<details class="schedule" hidden><summary><ha-icon icon="mdi:calendar-clock"></ha-icon>Schedule</summary><div class="sched"></div></details>` : ""}
        ${this._config.show_settings ? `<details class="settings"><summary><ha-icon icon="mdi:tune-variant"></ha-icon>Cleaning settings</summary><div class="settings-body"></div></details>` : ""}
        ${this._config.show_consumables ? `<details class="consumables"><summary><ha-icon icon="mdi:wrench-clock"></ha-icon>Maintenance</summary><div class="cons"></div></details>` : ""}
        <div class="ver">v${VERSION}</div>
      </ha-card>`;
    this._img = root.querySelector("img");
    this._svg = root.querySelector("svg");
    this._section = root.querySelector(".map-section");
    this._card = root.querySelector("ha-card");
    if (this._img) {
      // Inline the map always takes map_height px, whatever its shape, so several cards line up.
      const h = Math.max(80, Math.min(1000, Number(this._config.map_height) || 220));
      this._section.style.setProperty("--map-h", `${h}px`);
      this._card.style.setProperty("--map-min", `${h}px`);
      const tall = this._config.height; // side by side: number = px, or any CSS length
      if (tall != null && tall !== "") this._card.style.setProperty("--side-h", /^\d+(\.\d+)?$/.test(String(tall)) ? `${tall}px` : String(tall));
      this._img.addEventListener("load", () => {
        const { naturalWidth: w, naturalHeight: h } = this._img;
        this._svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
        this._svg.setAttribute("preserveAspectRatio", "none");
        this._section.style.setProperty("--map-aspect", String(w / h));
        this._drawOverlay();
      });
      this._svg.addEventListener("pointerdown", (e) => this._onDown(e));
      this._svg.addEventListener("pointermove", (e) => this._onMove(e));
      this._svg.addEventListener("pointerup", (e) => this._onUp(e));
      this._svg.addEventListener("pointercancel", () => {
        this._drag = null;
        this._drawOverlay();
      });
    }
    root.addEventListener("click", (e) => this._onClick(e));
    root.addEventListener("change", (e) => this._onChange(e));
    this._built = true;
    this._userToggled = this._openWatched = false;
    this._openKey = this._openNext = null;
    this._watchWidth();
    this._update();
  }

  /** Side by side or stacked follows the width the card gets. */
  _watchWidth() {
    this._ro?.disconnect();
    const fit = () => {
      this._card?.classList.toggle("side", sideBySide(this._config, this.clientWidth));
      this._openWhereRoom();
    };
    this._ro = new ResizeObserver(fit);
    this._ro.observe(this);
    fit();
  }

  /**
   * Side by side leaves space under the controls: settings and maintenance stay open there as far as they fit.
   * Decided again only when something about the space changes, and never after the user opened or closed one.
   */
  _openWhereRoom() {
    const card = this._card;
    const last = card?.querySelector(".ver");
    if (this._userToggled || !last?.offsetHeight) return; // not laid out yet: the resize observer calls again
    const side = card.classList.contains("side");
    const body = card.querySelectorAll(".chip, .setting, .con, .job").length;
    const key = [side, innerWidth, innerHeight, this._mode, body].join();
    if (key === this._openKey || (key === this._openNext && this._openTimer)) return;
    this._openNext = key;
    // wait until the page has settled: right after loading, widths and heights still move
    clearTimeout(this._openTimer);
    this._openTimer = setTimeout(() => {
      this._openTimer = 0;
      if (!this._userToggled && card === this._card && last.offsetHeight) {
        this._openKey = key;
        this._openParts(card, last, side);
      }
    }, 300);
  }

  _openParts(card, last, side) {
    const parts = [...card.querySelectorAll("details:not([hidden])")];
    if (!this._openWatched) {
      this._openWatched = true;
      for (const d of parts) d.querySelector("summary").addEventListener("click", () => (this._userToggled = true));
    }
    for (const d of parts) d.open = false;
    if (!side) return;
    const room = parseFloat(getComputedStyle(card).minHeight) - 12;
    for (const d of parts) {
      d.open = true;
      if (!d.classList.contains("schedule") && last.offsetTop + last.offsetHeight > room) d.open = false; // the schedule always shows
    }
  }

  connectedCallback() {
    if (this._built) this._watchWidth();
  }

  _update() {
    if (!this._hass || !this._built) return;
    this._collect();
    const vac = this._vac;
    const root = this.shadowRoot;
    if (!vac) {
      root.querySelector(".head").innerHTML = `<div class="title"><div class="name">Entity not found: ${esc(this._config.entity)}</div></div>`;
      return;
    }
    this._renderHead();
    if (this._config.show_map) {
      this._renderMap();
      this._renderTabs();
      this._renderPanel();
    }
    this._renderAlert();
    this._renderControls();
    this._renderStats();
    if (this._config.show_schedule) this._renderSchedule();
    if (this._config.show_settings) this._renderSettings();
    if (this._config.show_consumables) this._renderConsumables();
    this._openWhereRoom();
  }

  _renderHead() {
    const vac = this._vac;
    const e = this._ents;
    const st = this._hass.states;
    const battery = e.battery ? Number(st[e.battery].state) : vac.attributes.battery_level;
    const icon = battery >= 95 ? "mdi:battery" : `mdi:battery-${Math.max(10, Math.round((battery || 0) / 10) * 10)}`;
    const room = e.room && !["unavailable", "unknown"].includes(st[e.room].state) ? this._fmt(e.room) : "";
    this.shadowRoot.querySelector(".head").innerHTML = `
      <div class="title">
        <div class="name">${esc(this._config.title || vac.attributes.friendly_name || this._config.entity)}</div>
        <div class="sub">${esc(this._fmt(this._config.entity))}${room ? " · " + esc(room) : ""}</div>
      </div>
      ${battery != null && !Number.isNaN(battery) ? `<span class="pill"><ha-icon icon="${icon}"></ha-icon>${Math.round(battery)}%</span>` : ""}`;
  }

  /** Error/warning from the integration's error sensor, as a full-width banner. */
  _renderAlert() {
    const el = this.shadowRoot.querySelector(".alert");
    const id = this._ents.error;
    const s = id && this._hass.states[id];
    const raw = s?.state;
    const icon = s?.attributes.icon || "";
    if (!s || !raw || ["no_error", "unavailable", "unknown", "none", ""].includes(raw) || icon.includes("check-circle")) {
      el.hidden = true;
      return;
    }
    const warn = icon.includes("alert-outline") && !icon.includes("circle");
    let title = this._fmt(id);
    // Untranslated state: turn "main_brush_tangled" into "Main brush tangled".
    if (!title || title === raw) title = raw.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
    const desc = String(s.attributes.description || "").trim();
    el.hidden = false;
    el.className = "alert " + (warn ? "warn" : "err");
    el.innerHTML = `<ha-icon icon="${warn ? "mdi:alert-outline" : "mdi:alert-circle-outline"}"></ha-icon>
      <div><div class="t">${esc(title)}</div>${desc && desc.toLowerCase() !== title.toLowerCase() ? `<div class="d">${esc(desc)}</div>` : ""}</div>`;
  }

  get _popupOnly() {
    return this._config.map_display === "popup";
  }

  _setPopup(open) {
    if (!this._section) return;
    this._popupOpen = open;
    this._section.classList.toggle("open", open);
    this.shadowRoot.querySelector(".map-backdrop").hidden = !open;
    if (open) {
      this._escHandler = (e) => e.key === "Escape" && this._setPopup(false);
      window.addEventListener("keydown", this._escHandler);
    } else if (this._escHandler) {
      window.removeEventListener("keydown", this._escHandler);
    }
    this._renderControls();
  }

  disconnectedCallback() {
    this._ro?.disconnect();
    clearTimeout(this._openTimer);
    this._openTimer = 0;
    if (this._popupOpen) this._setPopup(false);
  }

  _renderMapStats() {
    const el = this.shadowRoot.querySelector(".map-stats");
    if (!el) return;
    const e = this._ents;
    const st = this._hass.states;
    const chip = (id, icon) =>
      id && st[id] && !["unavailable", "unknown"].includes(st[id].state)
        ? `<span><ha-icon icon="${icon}"></ha-icon>${esc(this._fmt(id))}</span>`
        : "";
    const html = chip(e.area, "mdi:texture-box") + chip(e.time, "mdi:timer-outline");
    el.innerHTML = html;
    el.hidden = !html || !this._mapData;
  }

  _renderMap() {
    const m = this._map();
    const empty = this.shadowRoot.querySelector(".map-empty");
    if (!m || !m.picture) {
      this._img.hidden = true;
      this._svg.style.display = "none";
      empty.hidden = false;
      const d = this._diag || {};
      const cam = d.camera && this._hass.states[d.camera];
      empty.innerHTML = `No map available yet
        <div class="diag">${esc(
          [
            `vacuum: ${this._config.entity}`,
            `entities on device: ${d.deviceEntities}`,
            `cameras on device: ${d.cameras?.join(", ") || "none"}`,
            `map camera: ${d.camera || "none"}${cam ? ` (state: ${cam.state})` : d.camera ? " (not in states)" : ""}`,
            cam ? `entity_picture: ${cam.attributes.entity_picture ? "yes" : "no"}` : "",
            cam ? `attributes: ${Object.keys(cam.attributes).join(", ")}` : "",
          ]
            .filter(Boolean)
            .join("\n")
        )}</div>`;
      this._mapData = null;
      this._renderMapStats();
      this.shadowRoot.querySelector(".map-btn").hidden = true;
      return;
    }
    empty.hidden = true;
    this._img.hidden = false;
    this._svg.style.display = "";
    this.shadowRoot.querySelector(".map-btn").hidden = false;
    this._mapData = m;
    this._renderMapStats();
    if (this._img.getAttribute("src") !== m.picture) this._img.setAttribute("src", m.picture);
    else this._drawOverlay();
  }

  _renderTabs() {
    this.shadowRoot.querySelector(".tabs").innerHTML = MODES.map(
      (m) =>
        `<button data-action="mode" data-v="${m.id}" class="${this._mode === m.id ? "on" : ""}" title="${m.label}"><ha-icon icon="${m.icon}"></ha-icon><span>${m.label}</span></button>`
    ).join("");
  }

  _roomChips(oneLine = false) {
    const rooms = this._mapData?.rooms || [];
    if (!rooms.length) return `<div class="hint">No rooms on this map yet.</div>`;
    return `<div class="chips${oneLine ? " line" : ""}">${rooms
      .map((r) => {
        const i = this._sel.indexOf(r.id);
        return `<button class="chip ${i >= 0 ? "on" : ""}" data-action="room" data-v="${r.id}">${i >= 0 ? i + 1 + ". " : ""}${esc(r.label)}</button>`;
      })
      .join("")}</div>`;
  }

  _repeatsHtml() {
    return `<span class="stepper"><button data-action="rep" data-v="-1">−</button><b>${this._repeats}×</b><button data-action="rep" data-v="1">+</button></span>`;
  }

  _renderPanel() {
    const p = this.shadowRoot.querySelector(".panel");
    const ready = !!this._mapData?.t;
    let html = "";
    // Rooms / Zone / Go to: one compact line; the Start button runs the selection.
    if (this._mode === "rooms") {
      html = `<div class="row nowrap">
          ${this._sel.length ? this._repeatsHtml() : ""}
          <div class="grow scroll-x">${this._roomChips(true)}</div>
          ${this._sel.length ? `<button class="icon-btn" data-action="clear" title="Clear selection"><ha-icon icon="mdi:close"></ha-icon></button>` : ""}
        </div>`;
    } else if (this._mode === "zone") {
      html = `<div class="row nowrap">
          ${this._zones.length ? this._repeatsHtml() : ""}
          <div class="grow scroll-x">${
            this._zones.length
              ? `<div class="chips line">${this._zones.map((_, i) => `<button class="chip" data-action="del-zone" data-v="${i}">Zone ${i + 1} ✕</button>`).join("")}</div>`
              : `<div class="hint">${ready ? `Drag on the map to draw up to ${this._config.max_zones} zones.` : "Map calibration not available yet."}</div>`
          }</div>
        </div>`;
    } else if (this._mode === "goto") {
      html = `<div class="hint">${
        !ready ? "Map calibration not available yet." : this._point ? "Press Go to send the robot there." : "Tap the map where the robot should go."
      }</div>`;
    } else if (this._mode === "edit") {
      const n = this._sel.length;
      const hint = {
        select: "Tap rooms to select them, then rename or merge.",
        nogo: "Drag on the map to draw a no-go zone.",
        nomop: "Drag on the map to draw a no-mop zone.",
        wall: "Drag on the map to draw a virtual wall.",
        erase: "Tap a zone or wall to remove it.",
        split: n === 1 ? "Draw a line across the selected room to split it." : "Select exactly one room first, then draw the split line.",
      }[this._tool];
      html = `<div class="tools">${TOOLS.map(
        (t) => `<button data-action="tool" data-v="${t.id}" class="${this._tool === t.id ? "on" : ""}"><ha-icon icon="${t.icon}"></ha-icon><span>${t.label}</span></button>`
      ).join("")}</div>
        <div class="hint">${hint}</div>
        ${this._tool === "select" || this._tool === "split" ? this._roomChips() : ""}
        <div class="row">
          <button class="ghost" data-action="rename" ${n === 1 ? "" : "disabled"}><ha-icon icon="mdi:rename"></ha-icon>Rename</button>
          <button class="ghost" data-action="merge" ${n === 2 ? "" : "disabled"}><ha-icon icon="mdi:set-merge"></ha-icon>Merge</button>
          <span class="grow"></span>
          <button class="ghost" data-action="edit-cancel" ${this._edit?.dirty ? "" : "disabled"}>Discard</button>
          <button class="primary" data-action="edit-save" ${this._edit?.dirty ? "" : "disabled"}><ha-icon icon="mdi:content-save"></ha-icon>Save zones</button>
        </div>`;
    }
    p.innerHTML = html;
    this._renderControls(); // main button label follows the selection
    const drawing = this._mode === "zone" || (this._mode === "edit" && ["nogo", "nomop", "wall", "split"].includes(this._tool));
    this._svg.style.touchAction = drawing ? "none" : "";
    this._svg.style.cursor = drawing ? "crosshair" : "pointer";
  }

  /** What the main button does right now: pause, or run the current selection, or a full clean. */
  _mainAction() {
    const s = this._vac.state;
    if (s === "cleaning" || s === "returning") return { action: "pause", icon: "mdi:pause", label: "Pause" };
    const n = this._sel.length;
    if (this._mode === "rooms" && n) return { action: "clean-rooms", icon: "mdi:play", label: `Clean ${n} room${n === 1 ? "" : "s"}` };
    const z = this._zones.length;
    if (this._mode === "zone" && z) return { action: "clean-zones", icon: "mdi:play", label: `Clean ${z} zone${z === 1 ? "" : "s"}` };
    if (this._mode === "goto" && this._point) return { action: "goto", icon: "mdi:map-marker-right", label: "Go" };
    return { action: "start", icon: "mdi:play", label: s === "paused" ? "Resume" : "Clean all" };
  }

  _renderControls() {
    if (!this._vac) return;
    const btn = (action, icon, label, cls = "") =>
      `<button data-action="${action}" class="${cls}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`;
    const main = this._mainAction();
    const showMapBtn = this._config.show_map && this._popupOnly;
    const controls = this.shadowRoot.querySelector(".controls");
    controls.classList.toggle("five", showMapBtn);
    controls.innerHTML = [
      btn(main.action, main.icon, main.label, "main"),
      showMapBtn ? btn("popup-open", "mdi:map-outline", "Map") : "",
      btn("stop", "mdi:stop", "Stop"),
      btn("dock", "mdi:home-import-outline", "Dock"),
      btn("locate", "mdi:map-marker-question", "Locate"),
    ].join("");
    // The popup has its own main button so a selection can be cleaned without closing it.
    const pa = this.shadowRoot.querySelector(".popup-actions");
    if (pa) {
      pa.innerHTML = `<button class="primary big" data-action="${main.action}"><ha-icon icon="${main.icon}"></ha-icon>${main.label}</button>
        <button class="ghost" data-action="stop"><ha-icon icon="mdi:stop"></ha-icon>Stop</button>
        <button class="ghost" data-action="dock"><ha-icon icon="mdi:home-import-outline"></ha-icon>Dock</button>`;
    }
  }

  _renderStats() {
    const e = this._ents;
    const st = this._hass.states;
    const stat = (id, k) =>
      id && st[id] && !["unavailable", "unknown"].includes(st[id].state)
        ? `<div class="stat"><div class="v">${esc(this._fmt(id))}</div><div class="k">${k}</div></div>`
        : "";
    const html = stat(e.area, "Cleaned area") + stat(e.time, "Cleaning time");
    const el = this.shadowRoot.querySelector(".stats");
    if (!el) return; // with the map on, these sit on top of the map instead
    el.innerHTML = html;
    el.hidden = !html;
  }

  /* The schedule lives on the robot: changes made here show up in its app and the other way round. */
  _jobs() {
    const s = this._vac?.attributes.schedule;
    return Array.isArray(s) ? s : [];
  }

  /** 13:00 or 1:00 PM, as set in the user's Home Assistant profile. */
  _clock(time) {
    const f = this._hass.locale?.time_format;
    const lang = f === "system" ? undefined : this._hass.locale?.language;
    const [h, m] = String(time).split(":").map(Number);
    return new Date(2000, 0, 1, h, m).toLocaleTimeString(lang, { hour: "numeric", minute: "2-digit", ...(f === "12" || f === "24" ? { hour12: f === "12" } : {}) });
  }

  _roomsOf(job) {
    if (!job.options?.length) return "All rooms";
    const names = job.options.map((id) => this._mapData?.rooms.find((r) => String(r.id) === String(id))?.label);
    return names.every(Boolean) ? names.join(", ") : `${names.length} rooms`;
  }

  /** "Vacuum + mop · Max", plus the rooms when it isn't the whole floor. */
  _whatOf(job) {
    const kind = jobKind(job);
    return kind && !job.options?.length ? kind : [kind, this._roomsOf(job)].filter(Boolean).join(" · ");
  }

  _renderSchedule(force = false) {
    const box = this.shadowRoot.querySelector("details.schedule");
    if (!box) return;
    // robots without a readable schedule: nothing to show
    box.hidden = !Array.isArray(this._vac.attributes.schedule);
    if (box.hidden) return;
    const jobs = this._jobs();
    const key = JSON.stringify([jobs, this._mapData?.rooms.length, this._jobBusy]);
    if (!force && (this._job || key === this._jobKey)) return; // keep what is being typed
    this._jobKey = key;
    const d = this._job;
    const edit = () => {
      const pick = (name, list) => `<div class="pick">${list.map(([v, t]) => `<button class="chip ${d.kind[name] === v ? "on" : ""}" data-action="job-set" data-v="${name}:${v}">${t}</button>`).join("")}</div>`;
      const kind = !d.kind
        ? ""
        : `${pick("mode", Object.entries(JOB_MODES).map(([v, t]) => [Number(v), t]))}
        ${d.kind.mode === 3 ? "" : `<div class="hint">Suction</div>${pick("suction", JOB_SUCTION.map((t, i) => [i, t]))}`}
        ${d.kind.mode === 1 ? "" : `<label class="wet"><span class="hint">Mop: dry</span><input type="range" min="1" max="32" value="${d.kind.wet}" data-job="wet" aria-label="Mop wetness"><span class="hint">wet</span></label>`}`;
      return `<div class="job-edit">
        <div class="row"><input type="time" data-job="time" aria-label="Time" value="${esc(d.time)}"><span class="hint">${d.repeats.includes("1") ? esc(dayText(d.repeats)) : "Once, at the next time"}</span></div>
        <div class="days">${SCHEDULE_DAYS.map((n, i) => `<button class="chip ${d.repeats[i] === "1" ? "on" : ""}" data-action="job-day" data-v="${i}">${n}</button>`).join("")}</div>
        ${kind}
        <div class="row"><button class="primary" data-action="job-save">Save</button><button class="ghost" data-action="job-cancel">Cancel</button><span class="grow"></span>
          ${d.id ? `<button class="ghost" data-action="job-delete" title="Delete"><ha-icon icon="mdi:delete-outline"></ha-icon></button>` : ""}</div></div>`;
    };
    box.querySelector(".sched").innerHTML =
      jobs
        .map((j) =>
          d?.id === j.id
            ? edit()
            : `<div class="job ${j.enabled ? "" : "off"}"><button class="what" data-action="job-edit" data-v="${j.id}"><b>${esc(this._clock(j.time))}</b><span>${esc(dayText(j.repeats, j.once))} · ${esc(this._whatOf(j))}</span></button>
              <button class="sw ${j.enabled ? "on" : ""}" role="switch" aria-checked="${j.enabled}" aria-label="${esc(this._clock(j.time))}" data-action="job-toggle" data-v="${j.id}" ${this._jobBusy ? "disabled" : ""}><i></i></button></div>`
        )
        .join("") +
      (d && !d.id ? edit() : jobs.length ? `<div class="row"><button class="ghost" data-action="job-add"><ha-icon icon="mdi:plus"></ha-icon>Add time</button></div>` : `<div class="hint">Nothing planned. Create the first time in the robot's app; after that it can be changed and copied here.</div>`);
  }

  /** Always changes the newest list the robot reported, so nothing set in the app gets lost. */
  async _saveJobs(change, ok) {
    if (this._jobBusy) return false;
    this._jobBusy = true;
    const next = change(this._jobs().map((j) => ({ ...j })));
    const done = await this._call(DOMAIN, "vacuum_set_property", { key: "SCHEDULE", value: scheduleText(next) }, ok);
    this._jobBusy = false;
    return done;
  }

  async _jobAction(action, v) {
    const jobs = this._jobs();
    const d = this._job;
    this._userToggled = true; // keep the section open while it is used
    if (action === "job-edit") {
      const j = jobs.find((x) => String(x.id) === v);
      if (j) this._job = { id: j.id, time: j.time, repeats: j.repeats, kind: readJob(j) };
    } else if (action === "job-add") {
      const like = jobs.find((j) => !j.options?.length) || jobs[0];
      this._job = { id: 0, time: "09:00", repeats: "1111111", like: like.id, kind: readJob(like) };
    } else if (action === "job-cancel") {
      this._job = null;
    } else if (action === "job-day" && d) {
      const i = Number(v);
      d.repeats = d.repeats.slice(0, i) + (d.repeats[i] === "1" ? "0" : "1") + d.repeats.slice(i + 1);
    } else if (action === "job-set" && d?.kind) {
      const [name, n] = v.split(":");
      d.kind[name] = Number(n);
    } else if (action === "job-toggle") {
      await this._saveJobs((l) => l.map((j) => (String(j.id) === v ? { ...j, enabled: !j.enabled } : j)), "Schedule sent to the robot.");
    } else if (action === "job-save" && d) {
      if (!/^\d\d:\d\d$/.test(d.time)) return this._toast("Please enter a time.", true);
      const set = { time: d.time, repeats: d.repeats, once: !d.repeats.includes("1") };
      const done = (j) => (d.kind && readJob(j) ? writeJob({ ...j, ...set }, d.kind) : { ...j, ...set });
      const saved = await this._saveJobs((l) => {
        if (d.id) return l.map((j) => (j.id === d.id ? done(j) : j));
        const like = l.find((j) => j.id === d.like) || l[0];
        return [...l, { ...done(like), options: null, id: Math.max(...l.map((j) => j.id)) + 1, enabled: true, invalid: false }];
      }, "Schedule sent to the robot.");
      if (saved) this._job = null;
    } else if (action === "job-delete" && d) {
      if (!confirm(`Delete the cleaning at ${this._clock(d.time)}?`)) return;
      if (await this._call(DOMAIN, "vacuum_call_action", { key: "delete_scheduled_task", value: String(d.id) }, "Deleted.")) this._job = null;
    }
    this._renderSchedule(true);
  }

  _renderSettings() {
    const body = this.shadowRoot.querySelector(".settings-body");
    if (this.shadowRoot.activeElement?.tagName === "SELECT") return; // don't close an open dropdown
    const st = this._hass.states;
    body.innerHTML =
      this._ents.settings
        .map((id) => {
          const s = st[id];
          const opts = s.attributes.options || [];
          const off = s.state === "unavailable";
          return `<div class="setting"><label>${esc(this._name(id))}</label>
            <select data-entity="${id}" ${off ? "disabled" : ""}>${opts
              .map((o) => `<option value="${esc(o)}" ${o === s.state ? "selected" : ""}>${esc(this._fmt(id, o))}</option>`)
              .join("")}</select></div>`;
        })
        .join("") || `<div class="hint">No setting entities found for this vacuum.</div>`;
  }

  _renderConsumables() {
    const st = this._hass.states;
    this.shadowRoot.querySelector(".cons").innerHTML =
      this._ents.consumables
        .map(({ entity, reset }) => {
          const v = Number(st[entity].state);
          const ok = !Number.isNaN(v);
          const cls = !ok ? "" : v <= 5 ? "out" : v <= 20 ? "low" : "";
          return `<div class="con"><span>${esc(this._name(entity).replace(/ left$/i, ""))}</span>
            <span class="pct">${ok ? Math.round(v) + "%" : esc(st[entity].state)}</span>
            ${reset ? `<button class="ghost" data-action="reset" data-v="${reset}" title="Reset"><ha-icon icon="mdi:restore"></ha-icon></button>` : "<span></span>"}
            <div class="bar"><i class="${cls}" style="width:${ok ? Math.max(0, Math.min(100, v)) : 0}%"></i></div></div>`;
        })
        .join("") || `<div class="hint">No consumable sensors found.</div>`;
  }

  _renderToast() {
    const el = this.shadowRoot?.querySelector(".toast");
    if (!el) return;
    el.hidden = !this._toastMsg;
    el.className = "toast" + (this._toastMsg?.err ? " err" : "");
    el.textContent = this._toastMsg?.msg || "";
  }

  /* ---------------- overlay ---------------- */

  _drawOverlay() {
    const m = this._mapData;
    if (!this._svg || !m || !m.t || !this._img.naturalWidth) {
      if (this._svg) this._svg.innerHTML = "";
      return;
    }
    const t = m.t;
    const W = this._img.naturalWidth;
    const sw = W / 250; // stroke width relative to image size
    const fs = W / 36;
    const poly = (r) => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]].map(([x, y]) => toMap(t, x, y).join(",")).join(" ");
    const line = (l, cls, dash = "") => {
      const [a, b] = [toMap(t, l[0], l[1]), toMap(t, l[2], l[3])];
      return `<line class="${cls}" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke-width="${sw * 1.6}" stroke-linecap="round" ${dash} />`;
    };
    let out = "";
    const showRooms = this._mode === "rooms" || (this._mode === "edit" && (this._tool === "select" || this._tool === "split"));

    if (showRooms) {
      for (const r of m.rooms) {
        if (this._sel.includes(r.id)) {
          out += `<polygon class="a-sel" points="${poly([r.x0, r.y0, r.x1, r.y1])}" stroke-width="${sw}" />`;
        }
      }
      for (const r of m.rooms) {
        const [cx, cy] = toMap(t, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2);
        const i = this._sel.indexOf(r.id);
        if (this._config.room_names === false) continue; // the map picture has its own; the buttons show the order
        out += `<text class="room-label ${i >= 0 ? "sel" : ""}" data-room="${r.id}" x="${cx}" y="${cy}" font-size="${fs}" stroke-width="${fs / 6}" text-anchor="middle" dominant-baseline="middle">${i >= 0 ? i + 1 + ". " : ""}${esc(r.label)}</text>`;
      }
    }

    if (this._mode === "zone") {
      this._zones.forEach((z, i) => {
        const [cx, cy] = toMap(t, (z[0] + z[2]) / 2, (z[1] + z[3]) / 2);
        out += `<polygon class="a-zone" points="${poly(z)}" stroke-width="${sw}" stroke-dasharray="${sw * 3} ${sw * 2}" />
          <text class="room-label" x="${cx}" y="${cy}" font-size="${fs}" stroke-width="${fs / 6}" text-anchor="middle" dominant-baseline="middle">${i + 1}</text>`;
      });
    }

    if (this._mode === "goto" && this._point) {
      const [x, y] = toMap(t, this._point[0], this._point[1]);
      out += `<circle class="a-halo" cx="${x}" cy="${y}" r="${sw * 6}" /><circle class="a-pt" cx="${x}" cy="${y}" r="${sw * 2.5}" stroke-width="${sw}" />`;
    }

    if (this._mode === "edit" && this._edit) {
      for (const z of this._edit.zones) out += `<polygon class="a-nogo" points="${poly(z)}" stroke-width="${sw}" />`;
      for (const z of this._edit.nomops) out += `<polygon class="a-nomop" points="${poly(z)}" stroke-width="${sw}" />`;
      for (const w of this._edit.walls) out += line(w, "l-wall");
      if (this._line) out += line(this._line, "l-draw",`stroke-dasharray="${sw * 3} ${sw * 2}"`);
    }

    if (this._drag) {
      const [x0, y0] = this._drag.start;
      const [x1, y1] = this._drag.cur;
      if (this._drag.kind === "line") out += line([x0, y0, x1, y1], "l-draw", `stroke-dasharray="${sw * 3} ${sw * 2}"`);
      else out += `<polygon class="a-draw" points="${poly([x0, y0, x1, y1])}" stroke-width="${sw}" />`;
    }
    this._svg.innerHTML = out;
  }

  /* ---------------- interaction ---------------- */

  _pt(ev) {
    const t = this._mapData?.t;
    const m = this._svg.getScreenCTM();
    if (!t || !m) return null;
    const p = this._svg.createSVGPoint();
    p.x = ev.clientX;
    p.y = ev.clientY;
    const q = p.matrixTransform(m.inverse());
    return toVacuum(t, q.x, q.y);
  }

  _dragKind() {
    if (this._mode === "zone") return "rect";
    if (this._mode !== "edit") return null;
    if (this._tool === "nogo" || this._tool === "nomop") return "rect";
    if (this._tool === "wall" || this._tool === "split") return "line";
    return null;
  }

  _onDown(ev) {
    const kind = this._dragKind();
    const p = this._pt(ev);
    if (!p) return;
    if (!kind) {
      this._tapStart = p;
      return;
    }
    ev.preventDefault();
    this._svg.setPointerCapture?.(ev.pointerId);
    this._drag = { kind, start: p, cur: p };
  }

  _onMove(ev) {
    if (!this._drag) return;
    const p = this._pt(ev);
    if (!p) return;
    this._drag.cur = p;
    this._drawOverlay();
  }

  _onUp(ev) {
    const p = this._pt(ev);
    if (!this._drag) {
      if (p && this._tapStart && Math.hypot(p[0] - this._tapStart[0], p[1] - this._tapStart[1]) < MIN_ZONE_MM) this._onTap(p, ev);
      this._tapStart = null;
      return;
    }
    const d = this._drag;
    this._drag = null;
    if (p) d.cur = p;
    const [x0, y0] = d.start;
    const [x1, y1] = d.cur;
    if (Math.abs(x1 - x0) < MIN_ZONE_MM && Math.abs(y1 - y0) < MIN_ZONE_MM) return this._drawOverlay();
    if (this._mode === "zone") {
      if (this._zones.length >= this._config.max_zones) this._toast(`Up to ${this._config.max_zones} zones.`, true);
      else this._zones.push(normRect(x0, y0, x1, y1));
    } else if (this._tool === "nogo") this._edit.zones.push(normRect(x0, y0, x1, y1));
    else if (this._tool === "nomop") this._edit.nomops.push(normRect(x0, y0, x1, y1));
    else if (this._tool === "wall") this._edit.walls.push([x0, y0, x1, y1].map(Math.round));
    else if (this._tool === "split") {
      this._line = [x0, y0, x1, y1].map(Math.round);
      this._drawOverlay();
      return this._split();
    }
    if (this._edit && this._mode === "edit") this._edit.dirty = true;
    this._renderPanel();
    this._drawOverlay();
  }

  _onTap(p, ev) {
    const label = ev.target?.closest?.("[data-room]");
    if (this._mode === "rooms" || (this._mode === "edit" && (this._tool === "select" || this._tool === "split"))) {
      const room = label ? { id: Number(label.dataset.room) } : pickRoom(this._mapData.rooms, p[0], p[1]);
      if (room) this._toggleRoom(room.id);
    } else if (this._mode === "goto") {
      this._point = p.map(Math.round);
      this._renderPanel();
      this._drawOverlay();
    } else if (this._mode === "edit" && this._tool === "erase") {
      this._erase(p);
    }
  }

  _toggleRoom(id) {
    const i = this._sel.indexOf(id);
    if (i >= 0) this._sel.splice(i, 1);
    else this._sel.push(id);
    this._renderPanel();
    this._drawOverlay();
  }

  _erase([x, y]) {
    const e = this._edit;
    const wi = e.walls.findIndex((w) => distToSegment(x, y, ...w) < WALL_HIT_MM);
    if (wi >= 0) e.walls.splice(wi, 1);
    else {
      const zi = e.zones.findIndex((z) => inRect(z, x, y));
      if (zi >= 0) e.zones.splice(zi, 1);
      else {
        const mi = e.nomops.findIndex((z) => inRect(z, x, y));
        if (mi >= 0) e.nomops.splice(mi, 1);
        else return;
      }
    }
    e.dirty = true;
    this._renderPanel();
    this._drawOverlay();
  }

  _startEdit() {
    const m = this._mapData || { nogo: [], nomop: [], walls: [] };
    this._edit = { zones: m.nogo.map((z) => [...z]), nomops: m.nomop.map((z) => [...z]), walls: m.walls.map((w) => [...w]), dirty: false };
    this._line = null;
  }

  async _split() {
    if (this._sel.length !== 1) {
      this._line = null;
      this._drawOverlay();
      return this._toast("Select exactly one room to split.", true);
    }
    const room = this._mapData.rooms.find((r) => r.id === this._sel[0]);
    if (confirm(`Split "${room?.label ?? this._sel[0]}" along this line?`)) {
      await this._call(DOMAIN, "vacuum_split_segments", { segment: this._sel[0], line: this._line }, "Split sent to the robot.");
      this._sel = [];
    }
    this._line = null;
    this._renderPanel();
    this._drawOverlay();
  }

  _onChange(ev) {
    const field = ev.target.dataset?.job;
    if (field && this._job) {
      if (field === "wet") this._job.kind.wet = Number(ev.target.value);
      else this._job[field] = ev.target.value.slice(0, 5);
      return;
    }
    const sel = ev.target.closest?.("select[data-entity]");
    if (!sel) return;
    this._hass.callService("select", "select_option", { entity_id: sel.dataset.entity, option: sel.value }).catch((err) => this._toast(err.message, true));
    sel.blur();
  }

  async _onClick(ev) {
    const b = ev.target.closest?.("[data-action]");
    if (!b || b.disabled) return;
    const v = b.dataset.v;
    switch (b.dataset.action) {
      case "mode":
        if (this._mode === "edit" && v !== "edit" && this._edit?.dirty && !confirm("Discard unsaved zone changes?")) return;
        this._mode = v;
        this._sel = [];
        this._point = null;
        if (v === "edit") {
          this._tool = "select";
          this._startEdit();
        } else this._edit = null;
        this._renderTabs();
        this._renderPanel();
        this._drawOverlay();
        break;
      case "room":
        this._toggleRoom(Number(v));
        break;
      case "rep":
        this._repeats = Math.max(1, Math.min(3, this._repeats + Number(v)));
        this._renderPanel();
        break;
      case "clear":
        this._sel = [];
        this._renderPanel();
        this._drawOverlay();
        break;
      case "clean-rooms":
        if (await this._call(DOMAIN, "vacuum_clean_segment", { segments: [...this._sel], repeats: this._repeats }, "Room cleaning started.")) {
          this._sel = [];
          this._renderPanel();
          this._drawOverlay();
        }
        break;
      case "popup-open":
        this._setPopup(true);
        break;
      case "popup-close":
        this._setPopup(false);
        break;
      case "del-zone":
        this._zones.splice(Number(v), 1);
        this._renderPanel();
        this._drawOverlay();
        break;
      case "clean-zones":
        if (await this._call(DOMAIN, "vacuum_clean_zone", { zone: this._zones.map((z) => [...z]), repeats: this._repeats }, "Zone cleaning started.")) {
          this._zones = [];
          this._renderPanel();
          this._drawOverlay();
        }
        break;
      case "goto":
        if (await this._call(DOMAIN, "vacuum_goto", { x: this._point[0], y: this._point[1] }, "Robot is on its way.")) {
          this._point = null;
          this._renderPanel();
          this._drawOverlay();
        }
        break;
      case "tool":
        this._tool = v;
        if (v !== "select" && v !== "split") this._sel = [];
        this._renderPanel();
        this._drawOverlay();
        break;
      case "rename": {
        const room = this._mapData.rooms.find((r) => r.id === this._sel[0]);
        const name = prompt("New room name", room?.label || "");
        if (name && name.trim()) {
          await this._call(DOMAIN, "vacuum_rename_segment", { segment_id: this._sel[0], segment_name: name.trim() }, "Room renamed.");
          this._sel = [];
          this._renderPanel();
        }
        break;
      }
      case "merge":
        if (confirm("Merge the two selected rooms?")) {
          await this._call(DOMAIN, "vacuum_merge_segments", { segments: [...this._sel] }, "Merge sent to the robot.");
          this._sel = [];
          this._renderPanel();
          this._drawOverlay();
        }
        break;
      case "edit-cancel":
        this._startEdit();
        this._renderPanel();
        this._drawOverlay();
        break;
      case "edit-save":
        await this._call(
          DOMAIN,
          "vacuum_set_restricted_zone",
          { walls: this._edit.walls, zones: this._edit.zones, no_mops: this._edit.nomops },
          "Zones saved."
        );
        this._edit.dirty = false;
        this._renderPanel();
        break;
      case "start":
        await this._call("vacuum", "start");
        break;
      case "pause":
        await this._call("vacuum", "pause");
        break;
      case "stop":
        await this._call("vacuum", "stop");
        break;
      case "dock":
        await this._call("vacuum", "return_to_base");
        break;
      case "job-edit":
      case "job-add":
      case "job-cancel":
      case "job-day":
      case "job-set":
      case "job-toggle":
      case "job-save":
      case "job-delete":
        await this._jobAction(b.dataset.action, v);
        break;
      case "locate":
        await this._call("vacuum", "locate");
        break;
      case "reset": {
        if (!confirm(`Reset ${this._name(v)}?`)) return;
        try {
          await this._hass.callService("button", "press", { entity_id: v });
          this._toast("Reset done.");
        } catch (err) {
          this._toast(err.message, true);
        }
        break;
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Visual editor                                                      */
/* ------------------------------------------------------------------ */

const SCHEMA = [
  { name: "entity", required: true, selector: { entity: { domain: "vacuum" } } },
  { name: "map_entity", selector: { entity: { domain: "camera" } } },
  { name: "title", selector: { text: {} } },
  {
    type: "grid",
    name: "",
    schema: [
      {
        name: "map_display",
        selector: {
          select: {
            mode: "dropdown",
            options: [
              { value: "inline", label: "On the card (scaled)" },
              { value: "popup", label: "Popup only (Map button)" },
            ],
          },
        },
      },
      { name: "map_height", selector: { number: { min: 80, max: 800, step: 10, mode: "box", unit_of_measurement: "px" } } },
      { name: "height", selector: { text: {} } },
      {
        name: "layout",
        selector: {
          select: {
            mode: "dropdown",
            options: [
              { value: "auto", label: "Automatic (map on the right when there is room)" },
              { value: "stacked", label: "Always below each other" },
              { value: "side", label: "Always side by side (not on phones)" },
            ],
          },
        },
      },
    ],
  },
  {
    type: "grid",
    name: "",
    schema: [
      { name: "show_map", selector: { boolean: {} } },
      { name: "show_schedule", selector: { boolean: {} } },
      { name: "show_settings", selector: { boolean: {} } },
      { name: "show_consumables", selector: { boolean: {} } },
      { name: "room_names", selector: { boolean: {} } },
    ],
  },
];

const LABELS = {
  entity: "Vacuum",
  map_entity: "Map camera (optional, found automatically)",
  title: "Title (optional)",
  map_display: "Map",
  map_height: "Map height on the card",
  layout: "Layout",
  height: "Card height side by side (px, or e.g. calc(100vh - 200px); empty = as needed)",
  show_map: "Map",
  show_schedule: "Schedule (stored on the robot, same as in its app)",
  show_settings: "Cleaning settings",
  show_consumables: "Maintenance",
  room_names: "Room names on the map (off if the map picture already has them)",
};

class VacuumControlCardEditor extends Base {
  setConfig(config) {
    this._config = { show_map: true, show_schedule: true, show_settings: true, show_consumables: true, map_display: "inline", map_height: 220, layout: "auto", room_names: true, ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  _render() {
    if (!this._hass || !this._config) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => LABELS[s.name] || s.name;
      this._form.addEventListener("value-changed", (e) => {
        this._config = e.detail.value;
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: this._config }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.schema = SCHEMA;
    this._form.data = this._config;
  }
}

if (globalThis.customElements && !customElements.get("vacuum-control-card")) {
  customElements.define("vacuum-control-card", VacuumControlCard);
  customElements.define("vacuum-control-card-editor", VacuumControlCardEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "vacuum-control-card",
    name: "Vacuum Control Card",
    description: "Map, room/zone cleaning, map editing, settings and maintenance for Dreame vacuums.",
    preview: false,
  });
  console.info(`%c VACUUM-CONTROL-CARD %c ${VERSION} `, "background:#3f51b5;color:#fff", "background:#ddd;color:#000");
}
