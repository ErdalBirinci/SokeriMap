// Descriptive analytics: pure functions over the user's own placement log.
// Nothing here interprets a result medically. Small groups stay under the minimum sample size.

import { DAY_MS, MIN_SAMPLE_SIZE, CONCERN_SET, WEAR_DEVICE_TYPE_SET } from './constants.js';
import { ZONES, ZONE_ORDER } from './zones.js';
import { monthKey, startOfLocalMonth } from './util.js';

const SEASON_ORDER = ['winter', 'spring', 'summer', 'autumn'];
const MONTH_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const NORTH_SEASONS = [
  'winter', 'winter', 'spring', 'spring', 'spring', 'summer',
  'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter',
];
const HEMISPHERE_FLIP = { winter: 'summer', summer: 'winter', spring: 'autumn', autumn: 'spring' };

function toMs(value) {
  if (value instanceof Date) return value.getTime();
  return new Date(value).getTime();
}

export function isEnough(n, minSample = MIN_SAMPLE_SIZE) {
  return Number(n) >= Number(minSample);
}

/**
 * Map a zero-based month to a season.
 * North: Dec-Feb winter, Mar-May spring, Jun-Aug summer, Sep-Nov autumn.
 * South: the opposite season for the same month.
 */
export function monthToSeason(monthIndex, hemisphere = 'north') {
  const month = ((Number(monthIndex) % 12) + 12) % 12;
  const north = NORTH_SEASONS[month];
  if (hemisphere === 'south') return HEMISPHERE_FLIP[north];
  return north;
}

export function seasonForDate(dateInput, hemisphere = 'north') {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return null;
  return monthToSeason(date.getMonth(), hemisphere);
}

/** Ended sensor / infusion-set placements for one device type, with valid start and end. */
function endedWearPlacements(placements, deviceType) {
  return (placements || []).filter((p) => {
    if (!p || p.deviceType !== deviceType || !WEAR_DEVICE_TYPE_SET.has(p.deviceType)) return false;
    if (!p.end) return false;
    const startMs = toMs(p.start);
    const endMs = toMs(p.end);
    return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs;
  });
}

/** Actual wear time in days, or null when it cannot be calculated. */
export function actualWearDays(placement) {
  if (!placement || !placement.end) return null;
  const startMs = toMs(placement.start);
  const endMs = toMs(placement.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return (endMs - startMs) / DAY_MS;
}

/** Ended early = any end reason other than "completed". Other reasons count as early ends too. */
export function endedEarly(placement) {
  return Boolean(placement && placement.end && placement.endReason && placement.endReason !== 'completed');
}

export function median(values) {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

/** Average wear days, median wear days, and early-end count/rate for a list of ended placements. */
export function summarizeWear(list) {
  const valid = (list || []).filter((p) => p && actualWearDays(p) !== null);
  const wear = valid.map((p) => actualWearDays(p));
  const n = valid.length;
  const earlyCount = valid.filter(endedEarly).length;
  return {
    n,
    avgWear: n > 0 ? wear.reduce((sum, v) => sum + v, 0) / n : null,
    medianWear: median(wear),
    earlyCount,
    earlyRate: n > 0 ? earlyCount / n : null,
  };
}

/** Wear statistics per zone for ended placements of one device type. Only zones with at least one ended record. */
export function computeZoneWearStats(placements, { deviceType, minSample = MIN_SAMPLE_SIZE, zones = ZONES } = {}) {
  const ended = endedWearPlacements(placements, deviceType);
  const byZone = new Map();
  for (const p of ended) {
    if (!byZone.has(p.zoneId)) byZone.set(p.zoneId, []);
    byZone.get(p.zoneId).push(p);
  }
  const rows = [];
  for (const zone of zones) {
    const list = byZone.get(zone.id);
    if (!list || list.length === 0) continue;
    const summary = summarizeWear(list);
    rows.push({
      zoneId: zone.id,
      ...summary,
      enough: isEnough(summary.n, minSample),
    });
  }
  return rows;
}

function normalizedGroupKey(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Group ended placements by a text field ('adhesive' or 'brand').
 * Keys are case-insensitive; the first spelling seen is kept as the display label.
 */
export function computeGroupWearStats(placements, { deviceType, field = 'adhesive', minSample = MIN_SAMPLE_SIZE } = {}) {
  const ended = endedWearPlacements(placements, deviceType);
  const groups = new Map();
  for (const p of ended) {
    const raw = String(p[field] ?? '').replace(/\s+/g, ' ').trim();
    const key = normalizedGroupKey(raw);
    if (!groups.has(key)) groups.set(key, { key, display: raw, list: [] });
    groups.get(key).list.push(p);
  }
  const rows = [...groups.values()].map(({ key, display, list }) => {
    const summary = summarizeWear(list);
    return {
      key,
      display,
      ...summary,
      enough: isEnough(summary.n, minSample),
    };
  });
  rows.sort((a, b) => {
    const aRate = a.earlyRate === null ? -1 : a.earlyRate;
    const bRate = b.earlyRate === null ? -1 : b.earlyRate;
    if (aRate !== bRate) return bRate - aRate;
    if (a.n !== b.n) return b.n - a.n;
    return a.key.localeCompare(b.key);
  });
  return rows;
}

/** Mean wear time and early-end rate for one season (all years together). */
export function computeSeasonStats(placements, { deviceType, hemisphere = 'north', minSample = MIN_SAMPLE_SIZE } = {}) {
  const ended = endedWearPlacements(placements, deviceType);
  const bySeason = new Map(SEASON_ORDER.map((season) => [season, []]));
  for (const p of ended) {
    const season = seasonForDate(p.start, hemisphere);
    if (season && bySeason.has(season)) bySeason.get(season).push(p);
  }
  return SEASON_ORDER.map((season) => {
    const summary = summarizeWear(bySeason.get(season));
    return { season, ...summary, enough: isEnough(summary.n, minSample) };
  });
}

/** Mean wear time and early-end rate for each calendar month (0 = January), all years together. */
export function computeMonthStats(placements, { deviceType, minSample = MIN_SAMPLE_SIZE } = {}) {
  const ended = endedWearPlacements(placements, deviceType);
  const byMonth = new Map(MONTH_INDEXES.map((month) => [month, []]));
  for (const p of ended) {
    const date = new Date(p.start);
    if (Number.isNaN(date.getTime())) continue;
    byMonth.get(date.getMonth()).push(p);
  }
  return MONTH_INDEXES.map((month) => {
    const summary = summarizeWear(byMonth.get(month));
    return { month, ...summary, enough: isEnough(summary.n, minSample) };
  });
}

/**
 * Skin-concern counts by zone and calendar month for the last `months` months (including this month).
 * deviceType 'all' includes every device. Counts only; no interpretation.
 */
export function computeConcernTimeline(placements, { months = 6, now = new Date(), deviceType = 'all' } = {}) {
  const count = Math.min(36, Math.max(1, Math.floor(Number(months) || 6)));
  const nowDate = now instanceof Date ? now : new Date(now);
  const current = startOfLocalMonth(nowDate);
  const first = new Date(current.getFullYear(), current.getMonth() - (count - 1), 1, 0, 0, 0, 0);

  const monthList = [];
  for (let i = 0; i < count; i += 1) {
    const start = new Date(first.getFullYear(), first.getMonth() + i, 1, 0, 0, 0, 0);
    const end = new Date(first.getFullYear(), first.getMonth() + i + 1, 1, 0, 0, 0, 0);
    monthList.push({ key: monthKey(start), year: start.getFullYear(), month: start.getMonth(), startMs: start.getTime(), endMs: end.getTime() });
  }

  const nowMs = nowDate.getTime();
  const rows = new Map();
  let total = 0;

  for (const p of placements || []) {
    if (!p || !Array.isArray(p.concerns) || p.concerns.length === 0) continue;
    if (deviceType !== 'all' && p.deviceType !== deviceType) continue;
    const startDate = new Date(p.start);
    const startMs = startDate.getTime();
    if (!Number.isFinite(startMs) || startMs > nowMs) continue;
    const index = (startDate.getFullYear() - first.getFullYear()) * 12 + (startDate.getMonth() - first.getMonth());
    if (index < 0 || index >= count) continue;

    const accepted = p.concerns.filter((c) => CONCERN_SET.has(c));
    if (accepted.length === 0) continue;

    if (!rows.has(p.zoneId)) {
      const byMonth = {};
      for (const m of monthList) byMonth[m.key] = 0;
      const byType = {};
      rows.set(p.zoneId, { zoneId: p.zoneId, total: 0, byMonth, byType });
    }
    const row = rows.get(p.zoneId);
    const key = monthList[index].key;
    for (const concern of accepted) {
      row.total += 1;
      row.byMonth[key] += 1;
      row.byType[concern] = (row.byType[concern] || 0) + 1;
      total += 1;
    }
  }

  const sortedRows = [...rows.values()].sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    return (ZONE_ORDER.get(a.zoneId) ?? 999) - (ZONE_ORDER.get(b.zoneId) ?? 999);
  });

  return { months: monthList, rows: sortedRows, total, count };
}

