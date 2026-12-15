// Rotation engine: pure functions. No DOM, no storage, no clock reads unless `now` is omitted.
// Recommendations are based only on the user's log and are never medical advice.

import { DAY_MS, WEAR_DEVICE_TYPE_SET } from './constants.js';
import { ZONES, ZONE_BY_ID, ZONE_ORDER, SHORTCUT_ORDER, isZoneId } from './zones.js';

export function isWearDevice(deviceType) {
  return WEAR_DEVICE_TYPE_SET.has(deviceType);
}

export function toMs(value) {
  if (value === null || value === undefined) return NaN;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  return new Date(value).getTime();
}

export function getActivePlacements(placements) {
  return (placements || []).filter((p) => p && isWearDevice(p.deviceType) && !p.end);
}

/** Zones with at least one unresolved skin-concern flag, regardless of device type. */
function unresolvedConcernZoneIds(placements) {
  const flagged = new Set();
  for (const p of placements || []) {
    if (!p || !isZoneId(p.zoneId)) continue;
    if (Array.isArray(p.concerns) && p.concerns.length > 0 && !p.concernsResolved) flagged.add(p.zoneId);
  }
  return flagged;
}

/**
 * Per-zone statistics for one device type.
 * restDays counts full days since the last use; a last use in the future counts as 0 rest days.
 * uses30 / uses90 count starts in the last 30 / 90 days, excluding future-dated starts.
 */
export function computeZoneStats(placements, { deviceType, now = Date.now(), ignoreId = null } = {}) {
  const list = (placements || []).filter((p) => p && p.id !== ignoreId);
  const flagged = unresolvedConcernZoneIds(list);
  const stats = new Map();

  for (const zone of ZONES) {
    stats.set(zone.id, {
      zoneId: zone.id,
      lastUsedMs: null,
      restDays: null,
      uses30: 0,
      uses90: 0,
      totalUses: 0,
      flagged: flagged.has(zone.id),
      active: false,
    });
  }

  for (const p of list) {
    if (!p || !isZoneId(p.zoneId)) continue;
    const stat = stats.get(p.zoneId);
    if (!stat) continue;

    if (p.deviceType === deviceType) {
      if (isWearDevice(p.deviceType) && !p.end) stat.active = true;
      const startMs = toMs(p.start);
      if (Number.isFinite(startMs)) {
        if (stat.lastUsedMs === null || startMs > stat.lastUsedMs) stat.lastUsedMs = startMs;
        if (startMs <= now) {
          stat.totalUses += 1;
          if (startMs >= now - 30 * DAY_MS) stat.uses30 += 1;
          if (startMs >= now - 90 * DAY_MS) stat.uses90 += 1;
        }
      }
    }
  }

  for (const stat of stats.values()) {
    if (stat.lastUsedMs === null) {
      stat.restDays = null;
    } else {
      const effectiveLast = Math.min(stat.lastUsedMs, now);
      stat.restDays = Math.max(0, Math.floor((now - effectiveLast) / DAY_MS));
    }
  }

  return stats;
}

export function isResting(stat, minRestDays = 0) {
  if (!stat || stat.lastUsedMs === null) return false;
  return Number(stat.restDays || 0) < Number(minRestDays || 0);
}

/**
 * Rank visible zones for one device type by rest days, longest first.
 * Never-used zones rank first. Hidden, flagged (unresolved), active, and zones inside the
 * minimum rest period are not recommended. Ties prefer fewer uses in 90 / 30 days.
 */
export function rankRestedZones({
  placements = [],
  deviceType,
  visibleZoneIds = [],
  minRestDays = 0,
  now = Date.now(),
  limit = 3,
  ignoreId = null,
} = {}) {
  const visible = new Set(visibleZoneIds);
  const stats = computeZoneStats(placements, { deviceType, now, ignoreId });
  const candidates = [];

  for (const zone of ZONES) {
    if (!visible.has(zone.id)) continue;
    const stat = stats.get(zone.id);
    if (!stat) continue;
    if (stat.flagged || stat.active) continue;
    if (isResting(stat, minRestDays)) continue;
    candidates.push({
      zoneId: zone.id,
      restDays: stat.restDays,
      neverUsed: stat.lastUsedMs === null,
      lastUsedMs: stat.lastUsedMs,
      uses30: stat.uses30,
      uses90: stat.uses90,
    });
  }

  candidates.sort((a, b) => {
    const aRest = a.neverUsed ? Infinity : a.restDays;
    const bRest = b.neverUsed ? Infinity : b.restDays;
    if (aRest !== bRest) return bRest - aRest;
    if (a.uses90 !== b.uses90) return a.uses90 - b.uses90;
    if (a.uses30 !== b.uses30) return a.uses30 - b.uses30;
    return ZONE_ORDER.get(a.zoneId) - ZONE_ORDER.get(b.zoneId);
  });

  return candidates.slice(0, Math.max(0, limit)).map((item, index) => ({ ...item, rank: index + 1 }));
}

/** Map every zone to what the log-mode body map needs. */
export function buildLogZoneStates({
  placements = [],
  deviceType,
  visibleZoneIds = [],
  minRestDays = 0,
  now = Date.now(),
  ignoreId = null,
} = {}) {
  const visible = new Set(visibleZoneIds);
  const stats = computeZoneStats(placements, { deviceType, now, ignoreId });
  const recommended = rankRestedZones({ placements, deviceType, visibleZoneIds, minRestDays, now, ignoreId });
  const rankByZone = new Map(recommended.map((item) => [item.zoneId, item.rank]));
  const states = new Map();

  for (const zone of ZONES) {
    if (!visible.has(zone.id)) continue;
    const stat = stats.get(zone.id);
    states.set(zone.id, {
      stat,
      recommendedRank: rankByZone.get(zone.id) || null,
      resting: isResting(stat, minRestDays),
      flagged: Boolean(stat && stat.flagged),
      active: Boolean(stat && stat.active),
    });
  }
  return { states, recommended, stats };
}

/** Fixed count bands keep legends simple and identical across windows. */
export function heatLevel(count) {
  const n = Number(count) || 0;
  if (n <= 0) return 0;
  if (n === 1) return 1;
  if (n <= 3) return 2;
  if (n <= 6) return 3;
  if (n <= 10) return 4;
  return 5;
}

function isInWindow(startMs, { now = Date.now(), windowDays = null } = {}) {
  if (!Number.isFinite(startMs)) return false;
  if (startMs > now) return false;
  if (windowDays === null || windowDays === undefined) return true;
  return startMs >= now - windowDays * DAY_MS;
}

/**
 * Usage counts for the heatmap. `deviceType` may be 'all'. Only visible zones are returned.
 * Future-dated starts are not counted.
 */
export function computeHeatmapCounts({
  placements = [],
  deviceType = 'all',
  windowDays = null,
  now = Date.now(),
  visibleZoneIds = null,
} = {}) {
  const allowed = visibleZoneIds ? new Set(visibleZoneIds) : null;
  const counts = new Map();
  for (const zone of ZONES) {
    if (!allowed || allowed.has(zone.id)) counts.set(zone.id, 0);
  }

  let total = 0;
  for (const p of placements || []) {
    if (!p || !isZoneId(p.zoneId) || !counts.has(p.zoneId)) continue;
    if (deviceType !== 'all' && p.deviceType !== deviceType) continue;
    if (!isInWindow(toMs(p.start), { now, windowDays })) continue;
    counts.set(p.zoneId, counts.get(p.zoneId) + 1);
    total += 1;
  }

  let max = 0;
  for (const n of counts.values()) if (n > max) max = n;

  return { counts, total, max, deviceType, windowDays };
}

/**
 * Rotation health for one device in the last `windowDays` (default 60).
 * Only visible zones count toward the available set; placements outside visible zones are left out.
 */
export function getRotationEvenness({
  placements = [],
  deviceType,
  visibleZoneIds = [],
  windowDays = 60,
  now = Date.now(),
} = {}) {
  const visible = new Set(visibleZoneIds);
  const byZone = new Map();
  let total = 0;

  for (const p of placements || []) {
    if (!p || p.deviceType !== deviceType || !visible.has(p.zoneId)) continue;
    if (!isInWindow(toMs(p.start), { now, windowDays })) continue;
    byZone.set(p.zoneId, (byZone.get(p.zoneId) || 0) + 1);
    total += 1;
  }

  const zoneCounts = [...visible]
    .map((zoneId) => ({ zoneId, count: byZone.get(zoneId) || 0 }))
    .filter((item) => ZONE_BY_ID.has(item.zoneId))
    .sort((a, b) => b.count - a.count || ZONE_ORDER.get(a.zoneId) - ZONE_ORDER.get(b.zoneId));

  for (const item of zoneCounts) item.share = total > 0 ? item.count / total : 0;

  const usedZones = zoneCounts.filter((item) => item.count > 0).length;
  const top = total > 0 ? zoneCounts[0] : null;

  return {
    windowDays,
    availableZones: visible.size,
    usedZones,
    total,
    topZoneId: top ? top.zoneId : null,
    topShare: top ? top.count / total : null,
    zoneCounts,
    spread: !top ? 'none' : top.count / total > 0.5 ? 'concentrated' : 'spread',
  };
}

/**
 * "Same side, next zone" for quick injection logging.
 * Starts after the last used zone on that side, skips hidden / flagged / active zones,
 * prefers zones outside the minimum rest period, and falls back to a resting zone if needed.
 * Returns { zoneId, side, resting, lastZoneId } or null.
 */
export function getNextSameSideZone({
  placements = [],
  deviceType = 'injection',
  visibleZoneIds = [],
  minRestDays = 0,
  now = Date.now(),
} = {}) {
  let last = null;
  let lastMs = -Infinity;
  for (const p of placements || []) {
    if (!p || p.deviceType !== deviceType) continue;
    const startMs = toMs(p.start);
    if (!Number.isFinite(startMs)) continue;
    if (startMs >= lastMs) {
      lastMs = startMs;
      last = p;
    }
  }
  if (!last) return null;
  const lastZone = ZONE_BY_ID.get(last.zoneId);
  if (!lastZone) return null;

  const visible = new Set(visibleZoneIds);
  const stats = computeZoneStats(placements, { deviceType, now });
  const sideOrder = SHORTCUT_ORDER.filter((id) => ZONE_BY_ID.get(id).side === lastZone.side);
  const startIndex = sideOrder.indexOf(lastZone.id);
  if (startIndex === -1) return null;

  const candidates = [];
  for (let step = 1; step < sideOrder.length; step += 1) {
    const zoneId = sideOrder[(startIndex + step) % sideOrder.length];
    if (zoneId === lastZone.id || !visible.has(zoneId)) continue;
    const stat = stats.get(zoneId);
    if (!stat || stat.flagged || stat.active) continue;
    candidates.push({ zoneId, stat, resting: isResting(stat, minRestDays) });
  }
  if (candidates.length === 0) return null;

  const chosen = candidates.find((item) => !item.resting) || candidates[0];
  return {
    zoneId: chosen.zoneId,
    side: lastZone.side,
    resting: chosen.resting,
    lastZoneId: lastZone.id,
  };
}

/** Day counter for an active sensor or infusion set. Overdue placements keep counting past Y. */
export function getDayInfo(placement, nominalDays, now = Date.now()) {
  const startMs = toMs(placement && placement.start);
  const startValid = Number.isFinite(startMs);
  const elapsedMs = startValid ? Math.max(0, now - startMs) : 0;
  const elapsedDays = elapsedMs / DAY_MS;
  const total = Math.max(1, Number(nominalDays) || 1);
  const dayNumber = Math.floor(elapsedMs / DAY_MS) + 1;
  const startsLater = startValid && startMs > now;
  return {
    dayNumber,
    nominalDays: total,
    elapsedDays,
    overdue: elapsedMs >= total * DAY_MS,
    startsLater,
    progress: Math.min(1, elapsedDays / total),
  };
}

export function getDuePlacements(placements, wearDays = {}, now = Date.now()) {
  return getActivePlacements(placements).filter((p) => {
    const nominal = Math.max(1, Number(wearDays[p.deviceType]) || 1);
    const info = getDayInfo(p, nominal, now);
    return info.overdue && !info.startsLater;
  });
}

export function sortByStartDesc(placements) {
  return [...(placements || [])].sort((a, b) => toMs(b.start) - toMs(a.start));
}

export function sortByStartAsc(placements) {
  return [...(placements || [])].sort((a, b) => toMs(a.start) - toMs(b.start));
}
