import test from "node:test";
import assert from "node:assert/strict";
import {
  solveAffine,
  toMap,
  toVacuum,
  areaToRect,
  wallToLine,
  pickRoom,
  parseRooms,
  normRect,
  distToSegment,
  sideBySide,
  scheduleText,
  dayText,
  jobKind,
  readJob,
  writeJob,
} from "../vacuum-control-card.js";

// Calibration as the integration publishes it: vacuum (0,0),(1000,0),(0,1000) -> image pixels.
// This one is a 90° rotated map with 20 mm per pixel.
const CAL = [
  { vacuum: { x: 0, y: 0 }, map: { x: 400, y: 300 } },
  { vacuum: { x: 1000, y: 0 }, map: { x: 400, y: 250 } },
  { vacuum: { x: 0, y: 1000 }, map: { x: 450, y: 300 } },
];

test("affine transform maps calibration points exactly", () => {
  const t = solveAffine(CAL);
  for (const p of CAL) {
    const [x, y] = toMap(t, p.vacuum.x, p.vacuum.y);
    assert.ok(Math.abs(x - p.map.x) < 1e-9 && Math.abs(y - p.map.y) < 1e-9);
  }
});

test("toVacuum inverts toMap", () => {
  const t = solveAffine(CAL);
  const [mx, my] = toMap(t, -2345, 6789);
  const [vx, vy] = toVacuum(t, mx, my);
  assert.ok(Math.abs(vx + 2345) < 1e-6 && Math.abs(vy - 6789) < 1e-6);
});

test("solveAffine rejects bad input", () => {
  assert.equal(solveAffine(null), null);
  assert.equal(solveAffine(CAL.slice(0, 2)), null);
  const collinear = [CAL[0], CAL[1], { vacuum: { x: 2000, y: 0 }, map: { x: 400, y: 200 } }];
  assert.equal(solveAffine(collinear), null);
});

test("areaToRect handles dicts and arrays", () => {
  assert.deepEqual(areaToRect({ x0: 10, y0: 20, x1: 300, y1: 20, x2: 300, y2: 400, x3: 10, y3: 400 }), [10, 20, 300, 400]);
  assert.deepEqual(areaToRect([300, 400, 10, 20]), [10, 20, 300, 400]);
  assert.equal(areaToRect({}), null);
});

test("wallToLine handles dicts and arrays", () => {
  assert.deepEqual(wallToLine({ x0: 1.4, y0: 2, x1: 3, y1: 4.6 }), [1, 2, 3, 5]);
  assert.deepEqual(wallToLine([1, 2, 3, 4]), [1, 2, 3, 4]);
  assert.equal(wallToLine([1, 2]), null);
});

test("parseRooms and pickRoom choose the smallest containing room", () => {
  const rooms = parseRooms({
    1: { room_id: 1, name: "Living", x0: 0, y0: 0, x1: 5000, y1: 5000 },
    2: { room_id: 2, name: "Bath", custom_name: "Guest bath", x0: 1000, y0: 1000, x1: 2000, y1: 2000 },
  });
  assert.equal(rooms.length, 2);
  assert.equal(rooms[1].label, "Guest bath");
  assert.equal(pickRoom(rooms, 1500, 1500).id, 2);
  assert.equal(pickRoom(rooms, 4000, 4000).id, 1);
  assert.equal(pickRoom(rooms, 9000, 9000), null);
});

test("normRect and distToSegment", () => {
  assert.deepEqual(normRect(5, 9, 1, 2), [1, 2, 5, 9]);
  assert.equal(distToSegment(0, 5, -10, 0, 10, 0), 5);
  assert.equal(distToSegment(20, 0, -10, 0, 10, 0), 10);
});

test("controls sit beside the map only when there is room", () => {
  const c = { show_map: true, map_display: "inline", layout: "auto" };
  assert.equal(sideBySide(c, 1200), true);
  assert.equal(sideBySide(c, 600), false);
  assert.equal(sideBySide({ ...c, layout: "stacked" }, 1200), false);
  assert.equal(sideBySide({ ...c, layout: "side" }, 700), true);
  assert.equal(sideBySide({ ...c, layout: "side" }, 380), false);
  assert.equal(sideBySide({ ...c, map_display: "popup" }, 1200), false);
  assert.equal(sideBySide({ ...c, show_map: false }, 1200), false);
});

test("the schedule goes back to the robot exactly as it came", () => {
  const list = [
    { id: 1, enabled: true, invalid: false, time: "11:00", repeats: "1111111", once: false, map_id: "0", suction_level: 32, water_volume: 331350033, options: null },
    { id: 3, enabled: false, invalid: false, time: "13:00", repeats: "1001000", once: false, map_id: "0", suction_level: 16, water_volume: 331350049, options: ["1", "4"] },
  ];
  assert.equal(scheduleText(list), "1-1-11:00-1111111-1-0-32-331350033-0;3-0-13:00-1001000-1-0-16-331350049-1,4");
  assert.equal(dayText("1111111", false), "Every day");
  assert.equal(dayText("0111110", false), "Weekdays");
  assert.equal(dayText("1000001", false), "Weekend");
  assert.equal(dayText("1001000", false), "Sun, Wed");
  assert.equal(dayText("0000000", true), "Once");
});

test("mode, suction and wetness as the robot's app stores them", () => {
  const j = (suction_level, water_volume) => ({ suction_level, water_volume });
  assert.equal(jobKind(j(16, 0x10c00011)), "Vacuum · Quiet");
  assert.equal(jobKind(j(16, 0x11c00011)), "Vacuum · Standard");
  assert.equal(jobKind(j(32, 0x13c00011)), "Vacuum · Max");
  assert.equal(jobKind(j(16, 0x13c00031)), "Mop");
  assert.deepEqual(readJob(j(1, 0x13c00021)), { mode: 2, suction: 3, wet: 1 });
  assert.equal(jobKind(j(2, 3)), ""); // a robot that stores plain levels
  assert.deepEqual(writeJob(j(16, 0x10c00011), { mode: 2, suction: 3, wet: 32 }), j(32, 0x13c00021));
  assert.deepEqual(writeJob(j(32, 0x13c00014), readJob(j(32, 0x13c00014))), j(32, 0x13c00014)); // unknown bits stay
});
