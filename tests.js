// SokeriMap self-tests. Pure functions only: no DOM, storage, network or clock reads.
// Run in a browser from tests.html, or with: node tests.js

import { APP_NAME, DAY_MS, MIN_SAMPLE_SIZE, SCHEMA_VERSION } from './js/constants.js';
import { ALL_ZONE_IDS, getPresetZoneIds } from './js/zones.js';
import {
  computeZoneStats, rankRestedZones, isResting, buildLogZoneStates, heatLevel,
  computeHeatmapCounts, getRotationEvenness, getNextSameSideZone, getDayInfo, getDuePlacements,
} from './js/rotation.js';
import {
  monthToSeason, seasonForDate, summarizeWear, computeZoneWearStats, computeGroupWearStats,
  computeSeasonStats, computeMonthStats, computeConcernTimeline, median, actualWearDays,
  endedEarly, isEnough,
} from './js/analytics.js';
import {
  createInitialState, createDefaultSettings, validatePlacement, validateImportPayload,
  applyImport, migrateState, repairStoredState, serializeExport, serializeSokeriExport, sanitizeSuggestionList,
  mergeSuggestionLists,
} from './js/schema.js';
import { generateDemoData } from './js/demo.js';
import { monthKey } from './js/util.js';

const NOW = new Date(2026, 5, 15, 12, 0, 0, 0).getTime();
const DAY = DAY_MS;
const iso = (ms) => new Date(ms).toISOString();
const localIso = (year, month, day, hour = 12) => new Date(year, month, day, hour, 0, 0, 0).toISOString();

let sequence = 0;
function placement(overrides = {}) {
  sequence += 1;
  return {
    id: `test-${String(sequence).padStart(3, '0')}`,
    deviceType: 'sensor',
    zoneId: 'abd-l-upper',
    start: iso(NOW - 10 * DAY),
    end: iso(NOW - 5 * DAY),
    endReason: 'completed',
    brand: 'Dexcom G7',
    adhesive: 'Skin Tac',
    skinPrep: '',
    notes: '',
    needleLength: null,
    concerns: [],
    concernsResolved: false,
    isDemo: false,
    ...overrides,
  };
}

const results = [];
let currentGroup = 'General';

function group(name) { currentGroup = name; }

function test(name, fn) {
  try {
    fn();
    results.push({ group: currentGroup, name, ok: true });
  } catch (error) {
    results.push({ group: currentGroup, name, ok: false, error: error && error.stack ? error.stack : String(error) });
  }
}

function assert(condition, message = 'Expected a truthy value') {
  if (!condition) throw new Error(message);
}

function eq(actual, expected, label = 'value') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}

function close(actual, expected, label = 'value', epsilon = 1e-9) {
  if (typeof actual !== 'number' || Number.isNaN(actual) || Math.abs(actual - expected) > epsilon) {
    throw new Error(`${label}: expected ${expected}, got ${actual}`);
  }
}

function ok(result, label = 'result') {
  assert(result && result.ok, `${label}: expected ok, got ${JSON.stringify(result && result.errors)}`);
}

// ---------------------------------------------------------------------------
// Season and month mapping
// ---------------------------------------------------------------------------
group('Season mapping');

test('north hemisphere maps months to seasons', () => {
  eq(monthToSeason(0, 'north'), 'winter');
  eq(monthToSeason(1, 'north'), 'winter');
  eq(monthToSeason(2, 'north'), 'spring');
  eq(monthToSeason(5, 'north'), 'summer');
  eq(monthToSeason(8, 'north'), 'autumn');
  eq(monthToSeason(11, 'north'), 'winter');
});

test('south hemisphere flips the seasons', () => {
  eq(monthToSeason(0, 'south'), 'summer');
  eq(monthToSeason(2, 'south'), 'autumn');
  eq(monthToSeason(5, 'south'), 'winter');
  eq(monthToSeason(8, 'south'), 'spring');
  eq(monthToSeason(11, 'south'), 'summer');
});

test('month indexes wrap and invalid dates return null', () => {
  eq(monthToSeason(12, 'north'), 'winter');
  eq(monthToSeason(-1, 'north'), 'winter');
  eq(seasonForDate('not a date', 'north'), null);
});

// ---------------------------------------------------------------------------
// Wear statistics and minimum sample size
// ---------------------------------------------------------------------------
group('Wear statistics');

test('median handles odd and even samples', () => {
  eq(median([3, 1, 2]), 2);
  eq(median([1, 2, 3, 4]), 2.5);
  eq(median([]), null);
});

test('summarizeWear averages actual wear and counts early ends', () => {
  const list = [
    placement({ id: 'wear-1', start: iso(NOW - 30 * DAY), end: iso(NOW - 20 * DAY), endReason: 'completed' }),
    placement({ id: 'wear-2', start: iso(NOW - 20 * DAY), end: iso(NOW - 15 * DAY), endReason: 'fell_off' }),
    placement({ id: 'wear-3', start: iso(NOW - 15 * DAY), end: iso(NOW - 12 * DAY), endReason: 'failed' }),
    placement({ id: 'wear-active', start: iso(NOW - 2 * DAY), end: null, endReason: null }),
  ];
  const summary = summarizeWear(list);
  eq(summary.n, 3);
  close(summary.avgWear, 6, 'average wear');
  close(summary.medianWear, 5, 'median wear');
  eq(summary.earlyCount, 2);
  close(summary.earlyRate, 2 / 3, 'early rate');
  close(actualWearDays(list[0]), 10, 'actual wear days');
  eq(endedEarly(list[0]), false);
  eq(endedEarly(list[1]), true);
});

test('minimum sample gate is three by default', () => {
  eq(MIN_SAMPLE_SIZE, 3);
  eq(isEnough(2), false);
  eq(isEnough(3), true);
  eq(isEnough(4, 5), false);
});

test('zone wear stats mark small groups as not enough', () => {
  const list = [
    placement({ id: 'zone-1', zoneId: 'abd-l-upper', start: iso(NOW - 30 * DAY), end: iso(NOW - 20 * DAY) }),
    placement({ id: 'zone-2', zoneId: 'abd-l-upper', start: iso(NOW - 20 * DAY), end: iso(NOW - 15 * DAY) }),
    placement({ id: 'zone-3', zoneId: 'abd-l-upper', start: iso(NOW - 15 * DAY), end: iso(NOW - 12 * DAY) }),
    placement({ id: 'zone-4', zoneId: 'abd-r-upper', start: iso(NOW - 10 * DAY), end: iso(NOW - 5 * DAY) }),
  ];
  const rows = computeZoneWearStats(list, { deviceType: 'sensor', minSample: 3 });
  const left = rows.find((row) => row.zoneId === 'abd-l-upper');
  const right = rows.find((row) => row.zoneId === 'abd-r-upper');
  eq(left.n, 3);
  eq(left.enough, true);
  close(left.avgWear, 6, 'left average');
  eq(right.n, 1);
  eq(right.enough, false);
});

test('group wear stats merge case-insensitive adhesive names', () => {
  const list = [
    placement({ id: 'group-1', adhesive: 'Skin Tac', start: iso(NOW - 30 * DAY), end: iso(NOW - 20 * DAY) }),
    placement({ id: 'group-2', adhesive: 'skin tac', start: iso(NOW - 20 * DAY), end: iso(NOW - 15 * DAY) }),
    placement({ id: 'group-3', adhesive: 'None', start: iso(NOW - 15 * DAY), end: iso(NOW - 12 * DAY) }),
  ];
  const rows = computeGroupWearStats(list, { deviceType: 'sensor', field: 'adhesive', minSample: 3 });
  const skinTac = rows.find((row) => row.key === 'skin tac');
  eq(skinTac.n, 2);
  eq(skinTac.display, 'Skin Tac');
  eq(skinTac.enough, false);
  eq(rows.find((row) => row.key === 'none').n, 1);
});

test('season stats use the selected hemisphere', () => {
  const list = [];
  for (let i = 0; i < 3; i += 1) {
    list.push(placement({ id: `winter-${i}`, start: localIso(2026, 0, 10 + i), end: localIso(2026, 0, 20 + i) }));
    list.push(placement({ id: `summer-${i}`, start: localIso(2026, 6, 10 + i), end: localIso(2026, 6, 20 + i) }));
  }
  const north = computeSeasonStats(list, { deviceType: 'sensor', hemisphere: 'north', minSample: 3 });
  eq(north.find((row) => row.season === 'winter').n, 3);
  eq(north.find((row) => row.season === 'summer').n, 3);
  eq(north.find((row) => row.season === 'spring').n, 0);

  const south = computeSeasonStats(list, { deviceType: 'sensor', hemisphere: 'south', minSample: 3 });
  eq(south.find((row) => row.season === 'winter').n, 3);
  eq(south.find((row) => row.season === 'summer').n, 3);
  eq(south.find((row) => row.season === 'winter').avgWear, 10);
});

test('month stats group by calendar month', () => {
  const list = [];
  for (let i = 0; i < 3; i += 1) {
    list.push(placement({ id: `jan-${i}`, start: localIso(2026, 0, 10 + i), end: localIso(2026, 0, 20 + i) }));
    list.push(placement({ id: `jul-${i}`, start: localIso(2026, 6, 10 + i), end: localIso(2026, 6, 20 + i) }));
  }
  const rows = computeMonthStats(list, { deviceType: 'sensor', minSample: 3 });
  eq(rows.length, 12);
  eq(rows[0].n, 3);
  eq(rows[6].n, 3);
  eq(rows[1].n, 0);
});

test('concern timeline counts each concern by zone and month', () => {
  const list = [
    placement({ id: 'concern-1', zoneId: 'abd-l-upper', start: localIso(2026, 4, 10), end: localIso(2026, 4, 15), concerns: ['lump', 'redness'] }),
    placement({ id: 'concern-2', zoneId: 'abd-l-upper', start: localIso(2026, 5, 1), end: localIso(2026, 5, 5), concerns: ['pain'] }),
    placement({ id: 'concern-3', zoneId: 'abd-r-upper', deviceType: 'injection', start: localIso(2026, 5, 2), end: localIso(2026, 5, 2), concerns: ['itching'] }),
    placement({ id: 'concern-future', zoneId: 'abd-l-upper', start: localIso(2026, 5, 20), end: localIso(2026, 5, 21), concerns: ['lump'] }),
    placement({ id: 'concern-invalid', zoneId: 'abd-l-upper', start: localIso(2026, 5, 3), end: localIso(2026, 5, 4), concerns: ['not-a-concern'] }),
  ];
  const timeline = computeConcernTimeline(list, { months: 3, now: new Date(NOW), deviceType: 'all' });
  eq(timeline.months.length, 3);
  eq(timeline.months[2].key, monthKey(new Date(2026, 5, 1)));
  eq(timeline.total, 4);
  const left = timeline.rows.find((row) => row.zoneId === 'abd-l-upper');
  eq(left.total, 3);
  eq(left.byMonth[monthKey(new Date(2026, 4, 1))], 2);
  eq(left.byMonth[monthKey(new Date(2026, 5, 1))], 1);
  const sensorOnly = computeConcernTimeline(list, { months: 3, now: new Date(NOW), deviceType: 'sensor' });
  eq(sensorOnly.total, 3);
});

// ---------------------------------------------------------------------------
// Rotation engine
// ---------------------------------------------------------------------------
group('Rotation engine');

test('rest days and use counts are computed per device type', () => {
  const list = [
    placement({ id: 'stat-1', deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW - 10.9 * DAY), end: iso(NOW - 10.9 * DAY) }),
    placement({ id: 'stat-2', deviceType: 'sensor', zoneId: 'abd-l-upper', start: iso(NOW - 2 * DAY), end: null, endReason: null, concerns: ['lump'], concernsResolved: false }),
    placement({ id: 'stat-future', deviceType: 'injection', zoneId: 'abd-r-upper', start: iso(NOW + 2 * DAY), end: iso(NOW + 2 * DAY) }),
  ];
  const stats = computeZoneStats(list, { deviceType: 'injection', now: NOW });
  const left = stats.get('abd-l-upper');
  eq(left.restDays, 10);
  eq(left.uses30, 1);
  eq(left.uses90, 1);
  eq(left.flagged, true, 'sensor concern should flag the zone for every device');
  const future = stats.get('abd-r-upper');
  eq(future.restDays, 0);
  eq(future.uses30, 0);
  eq(future.totalUses, 0);
});

test('isResting uses the configured minimum rest period', () => {
  eq(isResting({ lastUsedMs: NOW - 13 * DAY, restDays: 13 }, 14), true);
  eq(isResting({ lastUsedMs: NOW - 14 * DAY, restDays: 14 }, 14), false);
  eq(isResting({ lastUsedMs: null, restDays: null }, 14), false);
});

test('recommendations rank never-used and longest-rested zones first', () => {
  const visible = ['abd-l-upper', 'abd-r-upper', 'thigh-l-upper', 'thigh-r-upper', 'arm-l'];
  const list = [
    placement({ id: 'rank-1', deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW - 40 * DAY), end: iso(NOW - 40 * DAY) }),
    placement({ id: 'rank-2', deviceType: 'injection', zoneId: 'abd-r-upper', start: iso(NOW - 20 * DAY), end: iso(NOW - 20 * DAY) }),
    placement({ id: 'rank-3', deviceType: 'injection', zoneId: 'thigh-l-upper', start: iso(NOW - 5 * DAY), end: iso(NOW - 5 * DAY) }),
    placement({ id: 'rank-4', deviceType: 'injection', zoneId: 'arm-l', start: iso(NOW - 1 * DAY), end: iso(NOW - 1 * DAY) }),
  ];
  const recs = rankRestedZones({ placements: list, deviceType: 'injection', visibleZoneIds: visible, minRestDays: 14, now: NOW });
  eq(recs.length, 3);
  eq(recs[0].zoneId, 'thigh-r-upper');
  eq(recs[0].neverUsed, true);
  eq(recs[1].zoneId, 'abd-l-upper');
  eq(recs[2].zoneId, 'abd-r-upper');
  eq(recs.map((item) => item.rank), [1, 2, 3]);
});

test('hidden, flagged, active and resting zones are excluded', () => {
  const visible = ['abd-l-upper', 'abd-r-upper', 'thigh-l-upper', 'thigh-r-upper'];
  const list = [
    placement({ id: 'exclude-1', deviceType: 'sensor', zoneId: 'abd-l-upper', start: iso(NOW - 20 * DAY), end: iso(NOW - 10 * DAY) }),
    placement({ id: 'exclude-2', deviceType: 'sensor', zoneId: 'abd-r-upper', start: iso(NOW - 2 * DAY), end: null, endReason: null }),
    placement({ id: 'exclude-3', deviceType: 'injection', zoneId: 'thigh-l-upper', start: iso(NOW - 30 * DAY), end: iso(NOW - 30 * DAY), concerns: ['lump'], concernsResolved: false }),
    placement({ id: 'exclude-4', deviceType: 'sensor', zoneId: 'thigh-r-upper', start: iso(NOW - 1 * DAY), end: iso(NOW - 1 * DAY) }),
  ];
  const recs = rankRestedZones({ placements: list, deviceType: 'sensor', visibleZoneIds: visible, minRestDays: 7, now: NOW });
  const ids = recs.map((item) => item.zoneId);
  assert(!ids.includes('abd-r-upper'), 'active sensor zone must not be recommended');
  assert(!ids.includes('thigh-l-upper'), 'unresolved concern must exclude the zone');
  assert(!ids.includes('thigh-r-upper'), 'zone inside minimum rest must not be recommended');
  eq(ids, ['abd-l-upper']);

  const hidden = rankRestedZones({ placements: list, deviceType: 'sensor', visibleZoneIds: ['abd-l-upper'], minRestDays: 0, now: NOW });
  eq(hidden.map((item) => item.zoneId), ['abd-l-upper']);
});

test('resolved concerns do not exclude a zone', () => {
  const list = [
    placement({ id: 'resolved-1', deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW - 30 * DAY), end: iso(NOW - 30 * DAY), concerns: ['redness'], concernsResolved: true }),
  ];
  const recs = rankRestedZones({ placements: list, deviceType: 'injection', visibleZoneIds: ['abd-l-upper'], minRestDays: 0, now: NOW });
  eq(recs.map((item) => item.zoneId), ['abd-l-upper']);
});

test('log zone states carry recommendation, rest and flag markers', () => {
  const visible = ['abd-l-upper', 'abd-r-upper'];
  const list = [
    placement({ id: 'state-1', deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW - 2 * DAY), end: iso(NOW - 2 * DAY) }),
    placement({ id: 'state-2', deviceType: 'injection', zoneId: 'abd-r-upper', start: iso(NOW - 30 * DAY), end: iso(NOW - 30 * DAY), concerns: ['pain'], concernsResolved: false }),
  ];
  const built = buildLogZoneStates({ placements: list, deviceType: 'injection', visibleZoneIds: visible, minRestDays: 14, now: NOW });
  eq(built.recommended.map((item) => item.zoneId), []);
  eq(built.states.get('abd-l-upper').resting, true);
  eq(built.states.get('abd-r-upper').flagged, true);
});

test('heat levels use fixed count bands', () => {
  eq([0, 1, 2, 3, 4, 6, 7, 10, 11].map(heatLevel), [0, 1, 2, 2, 3, 3, 4, 4, 5]);
});

test('heatmap counts respect window, device and visible zones', () => {
  const list = [
    placement({ id: 'heat-1', deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW - 5 * DAY), end: iso(NOW - 5 * DAY) }),
    placement({ id: 'heat-2', deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW - 40 * DAY), end: iso(NOW - 40 * DAY) }),
    placement({ id: 'heat-3', deviceType: 'sensor', zoneId: 'abd-l-upper', start: iso(NOW - 5 * DAY), end: iso(NOW - 5 * DAY) }),
    placement({ id: 'heat-4', deviceType: 'injection', zoneId: 'abd-r-upper', start: iso(NOW - 5 * DAY), end: iso(NOW - 5 * DAY) }),
    placement({ id: 'heat-future', deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW + 1 * DAY), end: iso(NOW + 1 * DAY) }),
  ];
  const all = computeHeatmapCounts({ placements: list, deviceType: 'all', windowDays: 30, now: NOW, visibleZoneIds: ['abd-l-upper'] });
  eq(all.counts.get('abd-l-upper'), 2);
  eq(all.total, 2);
  eq(all.counts.has('abd-r-upper'), false);
  const injections = computeHeatmapCounts({ placements: list, deviceType: 'injection', windowDays: 30, now: NOW, visibleZoneIds: ['abd-l-upper'] });
  eq(injections.counts.get('abd-l-upper'), 1);
  const ninety = computeHeatmapCounts({ placements: list, deviceType: 'injection', windowDays: 90, now: NOW, visibleZoneIds: ['abd-l-upper'] });
  eq(ninety.counts.get('abd-l-upper'), 2);
});

test('rotation evenness reports used zones and concentration', () => {
  const visible = ['abd-l-upper', 'abd-r-upper', 'thigh-l-upper', 'thigh-r-upper'];
  const list = [];
  for (let i = 0; i < 6; i += 1) list.push(placement({ id: `even-a-${i}`, deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW - (i + 1) * DAY), end: iso(NOW - (i + 1) * DAY) }));
  for (let i = 0; i < 4; i += 1) list.push(placement({ id: `even-b-${i}`, deviceType: 'injection', zoneId: 'abd-r-upper', start: iso(NOW - (i + 1) * DAY), end: iso(NOW - (i + 1) * DAY) }));
  const even = getRotationEvenness({ placements: list, deviceType: 'injection', visibleZoneIds: visible, windowDays: 60, now: NOW });
  eq(even.usedZones, 2);
  eq(even.availableZones, 4);
  eq(even.total, 10);
  close(even.topShare, 0.6, 'top share');
  eq(even.spread, 'concentrated');
});

test('same-side shortcut skips hidden and flagged zones', () => {
  const visible = ['arm-l', 'abd-l-upper', 'abd-l-lower', 'flank-l', 'buttock-l'];
  const list = [
    placement({ id: 'quick-last', deviceType: 'injection', zoneId: 'arm-l', start: iso(NOW - 1 * DAY), end: iso(NOW - 1 * DAY) }),
    placement({ id: 'quick-old', deviceType: 'injection', zoneId: 'abd-l-lower', start: iso(NOW - 30 * DAY), end: iso(NOW - 30 * DAY) }),
    placement({ id: 'quick-flag', deviceType: 'injection', zoneId: 'abd-l-upper', start: iso(NOW - 20 * DAY), end: iso(NOW - 20 * DAY), concerns: ['lump'], concernsResolved: false }),
  ];
  const next = getNextSameSideZone({ placements: list, deviceType: 'injection', visibleZoneIds: visible, minRestDays: 14, now: NOW });
  eq(next.zoneId, 'abd-l-lower');
  eq(next.side, 'left');
  eq(next.lastZoneId, 'arm-l');
  eq(next.resting, false);
  const fallback = getNextSameSideZone({ placements: list, deviceType: 'injection', visibleZoneIds: ['arm-l', 'abd-l-lower'], minRestDays: 365, now: NOW });
  eq(fallback.zoneId, 'abd-l-lower');
  eq(fallback.resting, true);
  eq(getNextSameSideZone({ placements: [], deviceType: 'injection', visibleZoneIds: visible, now: NOW }), null);
});

test('day counters and due reminders', () => {
  const active = placement({ id: 'day-1', start: iso(NOW - 2.5 * DAY), end: null, endReason: null });
  const info = getDayInfo(active, 10, NOW);
  eq(info.dayNumber, 3);
  eq(info.nominalDays, 10);
  close(info.progress, 0.25, 'progress');
  eq(info.overdue, false);
  const overdue = getDayInfo(placement({ id: 'day-2', start: iso(NOW - 11 * DAY), end: null, endReason: null }), 10, NOW);
  eq(overdue.overdue, true);
  eq(overdue.dayNumber, 12);
  const future = getDayInfo(placement({ id: 'day-3', start: iso(NOW + 1 * DAY), end: null, endReason: null }), 10, NOW);
  eq(future.startsLater, true);
  eq(future.dayNumber, 1);
  const due = getDuePlacements([
    placement({ id: 'due-sensor', deviceType: 'sensor', start: iso(NOW - 11 * DAY), end: null, endReason: null }),
    placement({ id: 'due-set', deviceType: 'infusion', start: iso(NOW - 1 * DAY), end: null, endReason: null }),
  ], { sensor: 10, infusion: 3 }, NOW);
  eq(due.map((item) => item.id), ['due-sensor']);
});

// ---------------------------------------------------------------------------
// Import validation and state repair
// ---------------------------------------------------------------------------
group('Import and schema');

test('valid placement is normalised', () => {
  const result = validatePlacement(placement({ id: 'valid-1' }), { now: NOW });
  ok(result);
  eq(result.value.id, 'valid-1');
  eq(result.value.endReason, 'completed');
});

test('injection without an end becomes a completed point record', () => {
  const result = validatePlacement(placement({ id: 'valid-injection', deviceType: 'injection', end: undefined, endReason: undefined }), { now: NOW });
  ok(result);
  eq(result.value.end, result.value.start);
  eq(result.value.endReason, 'completed');
});

test('invalid placements are rejected with specific codes', () => {
  const cases = [
    [{ ...placement({ id: 'bad-id' }), id: 'bad id!' }, 'invalidId'],
    [{ ...placement({ id: 'bad-device' }), deviceType: 'pill' }, 'invalidDevice'],
    [{ ...placement({ id: 'bad-zone' }), zoneId: 'nose' }, 'invalidZone'],
    [{ ...placement({ id: 'bad-start' }), start: 'not a date' }, 'invalidStart'],
    [{ ...placement({ id: 'bad-end' }), end: 'not a date' }, 'invalidEnd'],
    [{ ...placement({ id: 'bad-reason' }), end: iso(NOW - 5 * DAY), endReason: 'bogus' }, 'invalidEndReason'],
    [{ ...placement({ id: 'bad-missing-reason' }), end: iso(NOW - 5 * DAY), endReason: null }, 'endWithoutReason'],
    [{ ...placement({ id: 'bad-reason-no-end' }), end: null, endReason: 'completed' }, 'endReasonWithoutEnd'],
    [{ ...placement({ id: 'bad-order' }), start: iso(NOW - 2 * DAY), end: iso(NOW - 5 * DAY) }, 'endBeforeStart'],
    [{ ...placement({ id: 'bad-concern' }), concerns: ['lump', 'bogus'] }, 'invalidConcerns'],
    [{ ...placement({ id: 'bad-future' }), start: iso(NOW + 400 * DAY), end: iso(NOW + 400 * DAY) }, 'dateRange'],
  ];
  for (const [raw, code] of cases) {
    const result = validatePlacement(raw, { now: NOW });
    eq(result.ok, false, code);
    assert(result.errors.some((error) => error.code === code), `${code}: got ${JSON.stringify(result.errors)}`);
  }
});

test('duplicate placement IDs are rejected', () => {
  const result = validatePlacement(placement({ id: 'dup-1' }), { now: NOW, seenIds: new Set(['dup-1']) });
  eq(result.ok, false);
  assert(result.errors.some((error) => error.code === 'duplicateId'));
});

function validImportPayload() {
  const sensor = placement({ id: 'import-sensor', deviceType: 'sensor', start: iso(NOW - 20 * DAY), end: iso(NOW - 10 * DAY) });
  const injection = placement({ id: 'import-injection', deviceType: 'injection', start: iso(NOW - 3 * DAY), end: iso(NOW - 3 * DAY) });
  return {
    app: APP_NAME,
    exportVersion: 1,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: iso(NOW),
    settings: createDefaultSettings(),
    placements: [sensor, injection],
  };
}

test('valid import payload produces a preview', () => {
  const validation = validateImportPayload(validImportPayload(), { existingPlacements: [], now: NOW });
  ok(validation);
  eq(validation.preview.total, 2);
  eq(validation.preview.byDevice.sensor, 1);
  eq(validation.preview.byDevice.injection, 1);
  eq(validation.preview.activeCount, 0);
  eq(validation.preview.settingsIncluded, true);
  eq(validation.sanitized.placements.length, 2);
});

test('import rejects wrong app, version, duplicates and invalid settings', () => {
  const wrongApp = { ...validImportPayload(), app: 'Other App' };
  eq(validateImportPayload(wrongApp, { now: NOW }).ok, false);
  assert(validateImportPayload(wrongApp, { now: NOW }).errors.some((error) => error.code === 'invalidApp'));

  const wrongVersion = { ...validImportPayload(), schemaVersion: 99 };
  eq(validateImportPayload(wrongVersion, { now: NOW }).ok, false);
  assert(validateImportPayload(wrongVersion, { now: NOW }).errors.some((error) => error.code === 'unsupportedVersion'));

  const duplicate = validImportPayload();
  duplicate.placements = [duplicate.placements[0], { ...duplicate.placements[0] }];
  eq(validateImportPayload(duplicate, { now: NOW }).ok, false);
  assert(validateImportPayload(duplicate, { now: NOW }).errors.some((error) => error.code === 'duplicateId'));

  const badSettings = validImportPayload();
  badSettings.settings = { ...badSettings.settings, language: 'ja' };
  eq(validateImportPayload(badSettings, { now: NOW }).ok, false);
  assert(validateImportPayload(badSettings, { now: NOW }).errors.some((error) => error.code === 'invalidSettingsField' && error.field === 'language'));
});

test('import preview counts duplicates against existing records', () => {
  const payload = validImportPayload();
  const existing = [payload.placements[0]];
  const validation = validateImportPayload(payload, { existingPlacements: existing, now: NOW });
  ok(validation);
  eq(validation.preview.duplicateCount, 1);
  eq(validation.preview.newCount, 1);
});

test('merge import keeps existing records and skips duplicates', () => {
  const payload = validImportPayload();
  const validation = validateImportPayload(payload, { existingPlacements: [payload.placements[0]], now: NOW });
  const current = createInitialState();
  current.placements = [payload.placements[0]];
  const merged = applyImport(current, validation, 'merge', { now: NOW });
  eq(merged.added, 1);
  eq(merged.skipped, 1);
  eq(merged.state.placements.length, 2);
  eq(merged.state.settings.language, 'en');
});

test('replace import swaps records and applies imported settings', () => {
  const payload = validImportPayload();
  payload.settings = { ...payload.settings, language: 'en', onboarded: false };
  const validation = validateImportPayload(payload, { existingPlacements: [], now: NOW });
  const current = createInitialState();
  current.placements = [placement({ id: 'old-record' })];
  const replaced = applyImport(current, validation, 'replace', { now: NOW });
  eq(replaced.state.placements.length, 2);
  eq(replaced.state.settings.language, 'en');
  eq(replaced.state.settings.onboarded, true);
  eq(replaced.added, 2);
});

test('merge import merges suggestion lists', () => {
  const payload = validImportPayload();
  payload.settings = { ...payload.settings, brands: { ...payload.settings.brands, sensor: ['NewSensor', 'Dexcom G7'] } };
  const validation = validateImportPayload(payload, { existingPlacements: [], now: NOW });
  const current = createInitialState();
  const merged = applyImport(current, validation, 'merge', { now: NOW });
  assert(merged.state.settings.brands.sensor.includes('NewSensor'));
  eq(merged.state.settings.brands.sensor.filter((item) => item === 'Dexcom G7').length, 1);
});

test('migration accepts current and unversioned state, rejects newer and corrupt state', () => {
  const current = migrateState({ schemaVersion: 1, settings: createDefaultSettings(), placements: [] });
  ok(current);
  eq(current.fromVersion, 1);
  const unversioned = migrateState({ settings: {}, placements: [] });
  ok(unversioned);
  eq(unversioned.fromVersion, 1);
  eq(migrateState({ schemaVersion: 2, settings: {}, placements: [] }).code, 'newer');
  eq(migrateState({}).code, 'corrupt');
  eq(migrateState({ schemaVersion: '1' }).code, 'corrupt');
});

test('repair drops invalid records and normalises settings', () => {
  const valid = placement({ id: 'repair-valid', start: iso(NOW - 10 * DAY), end: iso(NOW - 5 * DAY) });
  const repaired = repairStoredState({
    schemaVersion: 1,
    settings: { language: 'ja', devices: { injection: false, infusion: false, sensor: false } },
    placements: [valid, { id: 'broken' }],
  }, { now: NOW });
  ok(repaired);
  eq(repaired.dropped, 1);
  eq(repaired.state.placements.length, 1);
  eq(repaired.state.settings.language, 'en');
  eq(repaired.state.settings.devices.injection, true);
  eq(repairStoredState({ schemaVersion: 1, settings: {}, placements: 'nope' }, { now: NOW }).code, 'corrupt');
});

test('export envelope has the expected shape', () => {
  const state = createInitialState();
  const exported = serializeExport(state, new Date(NOW));
  eq(exported.app, APP_NAME);
  eq(exported.schemaVersion, SCHEMA_VERSION);
  eq(exported.exportedAt, iso(NOW));
  eq(Array.isArray(exported.placements), true);
  eq(exported.placements.length, 0);
});

const withSitesState = () => {
  const state = createInitialState();
  state.placements = [
    placement({
      id: 'site-sensor', deviceType: 'sensor', zoneId: 'abd-l-upper',
      start: iso(NOW - 12 * DAY), end: iso(NOW - 2 * DAY), endReason: 'fell_off',
      brand: 'Dexcom G7', adhesive: 'Skin Tac', notes: 'itchy day 3',
    }),
    placement({
      id: 'site-injection', deviceType: 'injection', zoneId: 'abd-r-upper',
      start: iso(NOW - DAY), end: iso(NOW - DAY), endReason: 'completed',
      needleLength: 4, brand: 'NovoPen',
    }),
    placement({
      id: 'site-active', deviceType: 'sensor', zoneId: 'arm-r',
      start: iso(NOW - 3 * DAY), end: null, endReason: null,
      concerns: ['itching'], isDemo: true,
    }),
  ];
  return state;
};

test('sokeri export writes envelope 1.1 with sites', () => {
  const exported = serializeSokeriExport(withSitesState(), { version: '1.1.2' }, new Date(NOW));
  eq(exported.format, 'sokeri');
  eq(exported.version, '1.1');
  eq(exported.generator.tool, 'sokerimap');
  eq(exported.generator.version, '1.1.2');
  eq(exported.exportedAt, iso(NOW));
  eq(exported.subject.timeZone, 'UTC');
  for (const key of ['readings', 'meals', 'doses', 'cycles', 'notes']) {
    eq(Array.isArray(exported[key]) && exported[key].length, 0);
  }
  eq(exported.sites.length, 3);
  eq(exported.sites[0].device, 'sensor');
  eq(exported.sites[0].zone, 'abd-l-upper');
  eq(exported.sites[0].at, iso(NOW - 12 * DAY));
  eq(exported.sites[0].endedBecause, 'fell_off');
  eq(exported.sites[0].brand, 'Dexcom G7');
  eq(exported.sites[1].needleMm, 4);
  eq(exported.sites[1].end, iso(NOW - DAY));
  eq('end' in exported.sites[2], false);
  eq(exported.sites[2].sample, true);
  eq(exported.sites[2].concerns.join(','), 'itching');
});

test('sokeri import accepts the envelope and round-trips records', () => {
  const state = withSitesState();
  const exported = serializeSokeriExport(state, { version: '1.1.2' }, new Date(NOW));
  const validation = validateImportPayload(exported, { existingPlacements: [], now: NOW });
  ok(validation);
  eq(validation.preview.total, 3);
  eq(validation.preview.byDevice.sensor, 2);
  eq(validation.preview.byDevice.injection, 1);
  eq(validation.preview.activeCount, 1);
  eq(validation.preview.settingsIncluded, false);
  const replaced = applyImport(createInitialState(), validation, 'replace', { now: NOW });
  eq(replaced.state.placements.length, 3);
  const sensor = replaced.state.placements.find((p) => p.id === 'site-sensor');
  eq(sensor.endReason, 'fell_off');
  eq(sensor.end, iso(NOW - 2 * DAY));
  eq(sensor.brand, 'Dexcom G7');
  eq(sensor.adhesive, 'Skin Tac');
  eq(sensor.notes, 'itchy day 3');
  const injection = replaced.state.placements.find((p) => p.id === 'site-injection');
  eq(injection.needleLength, 4);
  eq(injection.endReason, 'completed');
  const active = replaced.state.placements.find((p) => p.id === 'site-active');
  eq(active.end, null);
  eq(active.endReason, null);
  eq(active.isDemo, true);
  eq(active.concerns.join(','), 'itching');
  const merged = applyImport(createInitialState(), validation, 'merge', { now: NOW });
  eq(merged.added, 3);
  const again = validateImportPayload(exported, { existingPlacements: replaced.state.placements, now: NOW });
  eq(again.preview.duplicateCount, 3);
});

test('sokeri import rejects a wrong version, missing sites and bad records', () => {
  const exported = serializeSokeriExport(withSitesState(), {}, new Date(NOW));
  const wrongVersion = validateImportPayload({ ...exported, version: '2.0' }, { now: NOW });
  eq(wrongVersion.ok, false);
  assert(wrongVersion.errors.some((e) => e.code === 'sokeriVersion'));
  const oldVersion = validateImportPayload({ ...exported, version: '1.0' }, { now: NOW });
  eq(oldVersion.ok, false);
  assert(oldVersion.errors.some((e) => e.code === 'sokeriNoSites'));
  const noSites = validateImportPayload({ ...exported, sites: undefined }, { now: NOW });
  eq(noSites.ok, false);
  assert(noSites.errors.some((e) => e.code === 'sokeriNoSites'));
  const emptySites = validateImportPayload({ ...exported, sites: [] }, { now: NOW });
  ok(emptySites);
  eq(emptySites.preview.total, 0);
  const badZone = validateImportPayload(
    { ...exported, sites: [{ device: 'sensor', zone: 'not-a-zone', at: iso(NOW) }] },
    { now: NOW },
  );
  eq(badZone.ok, false);
  assert(badZone.errors.some((e) => e.code === 'invalidZone' && e.index === 1));
  const noReason = validateImportPayload(
    { ...exported, sites: [{ device: 'sensor', zone: 'arm-r', at: iso(NOW - DAY), end: iso(NOW) }] },
    { now: NOW },
  );
  eq(noReason.ok, false);
  assert(noReason.errors.some((e) => e.code === 'endWithoutReason'));
  const duplicate = validateImportPayload(
    {
      ...exported,
      sites: [
        { id: 'same', device: 'sensor', zone: 'arm-r', at: iso(NOW - 2 * DAY) },
        { id: 'same', device: 'sensor', zone: 'arm-l', at: iso(NOW - DAY) },
      ],
    },
    { now: NOW },
  );
  eq(duplicate.ok, false);
  assert(duplicate.errors.some((e) => e.code === 'duplicateId'));
});

test('a site without an id gets a stable id and no end stays in place', () => {
  const envelope = {
    format: 'sokeri',
    version: '1.1',
    sites: [
      { device: 'sensor', zone: 'arm-r', at: iso(NOW - 2 * DAY) },
      { id: 'kept', device: 'infusion', zone: 'abd-l-upper', at: iso(NOW - DAY), end: iso(NOW), endedBecause: 'skin_reaction' },
    ],
  };
  const validation = validateImportPayload(envelope, { existingPlacements: [], now: NOW });
  ok(validation);
  eq(validation.sanitized.placements[0].id, `sokeri-${Date.parse(iso(NOW - 2 * DAY))}-1`);
  eq(validation.sanitized.placements[0].end, null);
  eq(validation.sanitized.placements[1].id, 'kept');
  eq(validation.sanitized.placements[1].endReason, 'skin_reaction');
});

test('suggestion lists trim, dedupe and fall back safely', () => {
  eq(sanitizeSuggestionList([' Skin Tac ', 'skin tac', 'Tegaderm', '', 5], ['fallback']), ['Skin Tac', 'Tegaderm']);
  eq(sanitizeSuggestionList('not an array', ['fallback']), ['fallback']);
  const merged = mergeSuggestionLists(createDefaultSettings(), { brands: { sensor: ['NewSensor', 'Dexcom G7'] }, adhesives: [], skinPreps: [] });
  assert(merged.brands.sensor.includes('NewSensor'));
  eq(merged.brands.sensor.filter((item) => item === 'Dexcom G7').length, 1);
});

// ---------------------------------------------------------------------------
// Demo data and presets
// ---------------------------------------------------------------------------
group('Demo data and presets');

test('presets expose the expected zone sets', () => {
  const adult = getPresetZoneIds('adult');
  const kids = getPresetZoneIds('kids');
  const pregnancy = getPresetZoneIds('pregnancy');
  eq(adult.length, 18);
  assert(kids.includes('calf-l') && kids.includes('calf-r'));
  assert(!pregnancy.includes('abd-l-upper'));
  eq(new Set(ALL_ZONE_IDS).size, ALL_ZONE_IDS.length);
});

test('demo data is deterministic, marked and removable', () => {
  const first = generateDemoData({ now: new Date(NOW), days: 90, seed: 12345 });
  const second = generateDemoData({ now: new Date(NOW), days: 90, seed: 12345 });
  eq(first.length, second.length);
  eq(first.map((item) => item.id), second.map((item) => item.id));
  assert(first.length > 200, `expected a realistic sample, got ${first.length}`);
  assert(first.every((item) => item.isDemo === true));
  eq(new Set(first.map((item) => item.id)).size, first.length);
  eq(first.filter((item) => item.deviceType === 'sensor' && !item.end).length, 1);
  eq(first.filter((item) => item.deviceType === 'infusion' && !item.end).length, 1);
  eq(first.filter((item) => item.deviceType === 'sensor' && item.end).length, 8);
  eq(first.filter((item) => item.deviceType === 'infusion' && item.end).length, 29);
  assert(first.filter((item) => item.deviceType === 'injection').length > 150);
  assert(first.every((item) => Date.parse(item.start) <= NOW));
  for (let i = 1; i < first.length; i += 1) {
    assert(Date.parse(first[i - 1].start) <= Date.parse(first[i].start), 'demo data should be sorted by start');
  }
  for (const item of first) {
    const validated = validatePlacement(item, { now: NOW });
    assert(validated.ok, `demo record ${item.id} should validate: ${JSON.stringify(validated.errors)}`);
  }
});

// ---------------------------------------------------------------------------
// Run and report
// ---------------------------------------------------------------------------
export function runTests() {
  const passed = results.filter((item) => item.ok).length;
  const failed = results.length - passed;
  return { results, passed, failed, total: results.length };
}

function renderBrowserReport(summary) {
  const root = document.getElementById('test-results');
  if (!root) return;
  const groups = new Map();
  for (const item of summary.results) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group).push(item);
  }
  const groupHtml = [...groups.entries()].map(([name, items]) => `
    <section class="test-group">
      <h2>${name}</h2>
      <ul class="test-list">
        ${items.map((item) => `<li class="test-item ${item.ok ? 'is-pass' : 'is-fail'}">
          <span class="test-mark" aria-hidden="true">${item.ok ? '✓' : '✕'}</span>
          <span><strong>${item.name}</strong>${item.ok ? '' : `<pre>${item.error.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))}</pre>`}</span>
        </li>`).join('')}
      </ul>
    </section>`).join('');

  root.innerHTML = `
    <div class="test-summary ${summary.failed ? 'is-fail' : 'is-pass'}" role="status">
      <strong>${summary.failed ? 'Some tests failed' : 'All tests passed'}</strong>
      <span>${summary.passed} passed · ${summary.failed} failed · ${summary.total} total</span>
    </div>
    ${groupHtml}`;
  document.documentElement.dataset.tests = summary.failed ? 'fail' : 'pass';
}

const summary = runTests();
if (typeof document !== 'undefined') {
  renderBrowserReport(summary);
  window.__SITE_MAP_TEST_RESULTS__ = summary;
} else {
  for (const item of summary.results) {
    if (!item.ok) console.error(`FAIL [${item.group}] ${item.name}\n${item.error}`);
  }
  console.log(`\nSokeriMap tests: ${summary.passed} passed, ${summary.failed} failed, ${summary.total} total`);
  if (summary.failed > 0) process.exitCode = 1;
}
