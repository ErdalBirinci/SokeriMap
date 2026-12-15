// Deterministic, fictional sample data for previewing the app and its charts.
// Every record has isDemo: true and can be removed in one tap.

import { DAY_MS, CONCERNS } from './constants.js';
import { monthToSeason } from './analytics.js';
import { clamp } from './util.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ADHESIVE_MOD = {
  'skin tac': -0.11,
  tegaderm: -0.04,
  simpatch: -0.05,
  iv3000: 0,
  'opsite flexifix': -0.06,
  none: 0.12,
  '': 0.07,
};

const SENSOR_BRANDS = ['Dexcom G7', 'FreeStyle Libre 3', 'Medtronic Simplera'];
const INFUSION_BRANDS = ['Medtronic Quick-set', 'Tandem Autosoft 90', 'Omnipod'];
const INJECTION_BRANDS = ['NovoPen', 'FlexPen', 'Humapen'];
const SENSOR_ADHESIVES = ['Skin Tac', 'Tegaderm', 'None'];
const INFUSION_ADHESIVES = ['Tegaderm', 'Simpatch', 'Skin Tac', 'None', 'IV3000', 'Opsite Flexifix'];
const SENSOR_ZONES = ['abd-l-upper', 'abd-r-upper', 'thigh-l-upper', 'abd-l-upper', 'abd-r-upper', 'thigh-l-upper', 'abd-l-upper', 'abd-r-upper'];
const INFUSION_ZONES = [
  'thigh-l-upper', 'thigh-r-upper', 'abd-l-upper', 'abd-r-upper', 'buttock-l', 'buttock-r',
  'thigh-l-mid', 'thigh-r-mid', 'flank-l', 'flank-r', 'abd-l-lower', 'abd-r-lower',
];
const INJECTION_SEQUENCE = {
  left: ['arm-l', 'abd-l-upper', 'abd-l-mid', 'abd-l-lower', 'flank-l', 'buttock-l', 'thigh-l-upper', 'thigh-l-mid', 'thigh-l-lower'],
  right: ['arm-r', 'abd-r-upper', 'abd-r-mid', 'abd-r-lower', 'flank-r', 'buttock-r', 'thigh-r-upper', 'thigh-r-mid', 'thigh-r-lower'],
};

function seasonModifier(date, hemisphere = 'north') {
  const season = monthToSeason(date.getMonth(), hemisphere);
  if (season === 'summer') return 0.10;
  if (season === 'winter') return 0.02;
  return 0;
}

function failureReason(rng) {
  const r = rng();
  if (r < 0.58) return 'fell_off';
  if (r < 0.82) return 'failed';
  if (r < 0.94) return 'skin_reaction';
  return 'other';
}

/**
 * Generate roughly 90 days of realistic fictional placements.
 * Includes completed and early-ended sensors / sets plus two active wear records.
 */
export function generateDemoData({ now = new Date(), days = 90, seed = 20261215 } = {}) {
  const nowDate = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  const rng = mulberry32(seed);
  const records = [];
  const unresolvedZones = new Set();
  let counter = 0;

  const nextId = (type) => {
    counter += 1;
    return `demo-${type}-${String(counter).padStart(3, '0')}`;
  };

  // Local calendar day at a given hour. Day 0 is today; older days have larger numbers.
  const localDay = (daysAgo, hour = 12, minute = 0) => {
    const date = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate(), hour, minute, 0, 0);
    date.setDate(date.getDate() - daysAgo);
    return date;
  };

  const pickConcern = (zoneId, force = null) => {
    const chance = force ? 1 : 0.18;
    if (rng() > chance) return { concerns: [], concernsResolved: false };
    const concerns = [force || CONCERNS[Math.floor(rng() * CONCERNS.length)]];
    // Keep at most one zone with an unresolved concern so recommendations stay useful.
    let unresolved = false;
    if (!unresolvedZones.has(zoneId) && unresolvedZones.size < 1 && rng() < 0.55) {
      unresolved = true;
      unresolvedZones.add(zoneId);
    }
    return { concerns, concernsResolved: !unresolved };
  };

  // ----- CGM sensors: 8 ended sensors + 1 active sensor -----
  const sensorStartsAgo = [89, 78, 67, 56, 45, 34, 23, 13];
  sensorStartsAgo.forEach((daysAgo, index) => {
    const start = localDay(daysAgo, 20, 0);
    const brand = SENSOR_BRANDS[index % SENSOR_BRANDS.length];
    const adhesive = SENSOR_ADHESIVES[index % SENSOR_ADHESIVES.length];
    const zoneId = SENSOR_ZONES[index % SENSOR_ZONES.length];
    const brandMod = brand === 'Dexcom G7' ? -0.04 : brand === 'Medtronic Simplera' ? 0.05 : -0.01;
    const failChance = clamp(0.15 + (ADHESIVE_MOD[adhesive.toLowerCase()] ?? 0) + brandMod + seasonModifier(start), 0.03, 0.6);
    const failed = rng() < failChance;
    const wearDays = failed ? 2.6 + rng() * 5.6 : 10 + rng() * 0.35;
    const end = new Date(start.getTime() + wearDays * DAY_MS);
    const reason = failed ? failureReason(rng) : 'completed';
    const concernInfo = pickConcern(zoneId, reason === 'skin_reaction' ? 'redness' : null);
    records.push({
      id: nextId('sensor'),
      deviceType: 'sensor',
      zoneId,
      start: start.toISOString(),
      end: end.toISOString(),
      endReason: reason,
      brand,
      adhesive,
      skinPrep: index % 2 === 0 ? 'Alcohol swab' : 'Soap and water',
      notes: '',
      needleLength: null,
      concerns: concernInfo.concerns,
      concernsResolved: concernInfo.concernsResolved,
      isDemo: true,
    });
  });

  // Active sensor, started two days ago.
  records.push({
    id: nextId('sensor'),
    deviceType: 'sensor',
    zoneId: 'arm-l',
    start: localDay(2, 20, 0).toISOString(),
    end: null,
    endReason: null,
    brand: 'Dexcom G7',
    adhesive: 'Skin Tac',
    skinPrep: 'Alcohol swab',
    notes: '',
    needleLength: null,
    concerns: [],
    concernsResolved: false,
    isDemo: true,
  });

  // ----- Infusion sets: 29 ended sets + 1 active set, changed roughly every 3 days -----
  const setStartsAgo = [];
  for (let d = 88; d >= 4; d -= 3) setStartsAgo.push(d);
  setStartsAgo.forEach((daysAgo, index) => {
    const start = localDay(daysAgo, 9, 0);
    const brand = INFUSION_BRANDS[index % INFUSION_BRANDS.length];
    const adhesive = INFUSION_ADHESIVES[index % INFUSION_ADHESIVES.length];
    let zoneId = INFUSION_ZONES[index % INFUSION_ZONES.length];
    if (unresolvedZones.has(zoneId)) zoneId = INFUSION_ZONES[(index + 1) % INFUSION_ZONES.length];
    const brandMod = brand === 'Medtronic Quick-set' ? -0.02 : brand === 'Omnipod' ? -0.03 : 0.04;
    const failChance = clamp(0.21 + (ADHESIVE_MOD[adhesive.toLowerCase()] ?? 0) + brandMod + seasonModifier(start) * 0.9, 0.04, 0.62);
    const failed = rng() < failChance;
    const wearDays = failed ? 0.65 + rng() * 1.75 : 2.86 + rng() * 0.08;
    const end = new Date(start.getTime() + wearDays * DAY_MS);
    const reason = failed ? failureReason(rng) : 'completed';
    const concernInfo = pickConcern(zoneId, reason === 'skin_reaction' ? 'itching' : null);
    records.push({
      id: nextId('infusion'),
      deviceType: 'infusion',
      zoneId,
      start: start.toISOString(),
      end: end.toISOString(),
      endReason: reason,
      brand,
      adhesive,
      skinPrep: index % 3 === 0 ? 'Soap and water' : 'Alcohol swab',
      notes: '',
      needleLength: null,
      concerns: concernInfo.concerns,
      concernsResolved: concernInfo.concernsResolved,
      isDemo: true,
    });
  });

  const activeSetZone = unresolvedZones.has('abd-r-lower') ? 'abd-l-lower' : 'abd-r-lower';
  records.push({
    id: nextId('infusion'),
    deviceType: 'infusion',
    zoneId: activeSetZone,
    start: localDay(1, 19, 0).toISOString(),
    end: null,
    endReason: null,
    brand: 'Tandem Autosoft 90',
    adhesive: 'Simpatch',
    skinPrep: 'Alcohol swab',
    notes: '',
    needleLength: null,
    concerns: [],
    concernsResolved: false,
    isDemo: true,
  });

  // ----- Injections: about 2 per day, with a lunch injection on some days -----
  const sideCursor = { left: 2, right: 5 };
  let sideToggle = 0;
  for (let daysAgo = days - 1; daysAgo >= 0; daysAgo -= 1) {
    const times = [8, 19];
    if (daysAgo % 2 === 0) times.push(13);
    times.sort((a, b) => a - b);
    for (const hour of times) {
      const start = localDay(daysAgo, hour, Math.floor(rng() * 25));
      if (start.getTime() > nowDate.getTime()) continue;

      const side = sideToggle % 2 === 0 ? 'left' : 'right';
      sideToggle += 1;
      let zoneId = null;
      // Occasionally use the same abdomen zone so balance charts show a real pattern.
      if (rng() < 0.16) {
        const preferred = side === 'left' ? ['abd-l-mid', 'abd-l-upper'] : ['abd-r-mid', 'abd-r-upper'];
        zoneId = preferred.find((id) => !unresolvedZones.has(id)) || null;
      }
      if (!zoneId) {
        const sequence = INJECTION_SEQUENCE[side];
        for (let step = 0; step < sequence.length; step += 1) {
          const candidate = sequence[(sideCursor[side] + step) % sequence.length];
          if (!unresolvedZones.has(candidate) || step === sequence.length - 1) {
            zoneId = candidate;
            sideCursor[side] = (sideCursor[side] + step + 1) % sequence.length;
            break;
          }
        }
      }

      const hasBrand = rng() < 0.7;
      const concernRoll = rng();
      records.push({
        id: nextId('injection'),
        deviceType: 'injection',
        zoneId,
        start: start.toISOString(),
        end: start.toISOString(),
        endReason: 'completed',
        brand: hasBrand ? INJECTION_BRANDS[Math.floor(rng() * INJECTION_BRANDS.length)] : '',
        adhesive: '',
        skinPrep: '',
        notes: '',
        needleLength: [4, 5, 6][Math.floor(rng() * 3)],
        concerns: concernRoll < 0.025 ? [CONCERNS[Math.floor(rng() * 3)]] : [],
        concernsResolved: concernRoll < 0.025,
        isDemo: true,
      });
    }
  }

  return records.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

