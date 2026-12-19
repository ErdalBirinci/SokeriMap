// Versioned state schema, strict import validation, and pure import merge helpers.

import {
  APP_NAME, LEGACY_APP_NAME, SCHEMA_VERSION, EXPORT_VERSION, SOKERI_FORMAT, SOKERI_VERSION, DEVICE_TYPES, DEVICE_TYPE_SET, END_REASONS,
  CONCERN_SET, LANGUAGES, THEMES, HEMISPHERES, PRESETS, LIMITS, DAY_MS,
} from './constants.js';
import { getPresetZoneIds, isZoneId, sortZoneIds, presetForZoneIds } from './zones.js';
import { addSuggestion, deepClone, isPlainObject, round } from './util.js';

const MIN_DATE_MS = Date.UTC(2000, 0, 1);
const MAX_DEVICE_TEXT = LIMITS.maxTextLength;
const MAX_NOTES = LIMITS.maxNotesLength;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,120}$/;

const DEFAULT_SUGGESTIONS = {
  brands: {
    injection: ['NovoPen', 'FlexPen', 'Humapen'],
    infusion: ['Medtronic Quick-set', 'Tandem Autosoft 90', 'Omnipod'],
    sensor: ['Dexcom G7', 'FreeStyle Libre 3', 'Medtronic Simplera'],
  },
  adhesives: ['None', 'Skin Tac', 'Tegaderm', 'Simpatch', 'IV3000', 'Opsite Flexifix'],
  skinPreps: ['None', 'Alcohol swab', 'Soap and water'],
};

export function createDefaultSettings() {
  return {
    language: 'en',
    hemisphere: 'north',
    theme: 'auto',
    largeText: false,
    devices: { injection: true, infusion: true, sensor: true },
    preset: 'adult',
    visibleZones: getPresetZoneIds('adult'),
    wearDays: { sensor: 10, infusion: 3 },
    restDays: { injection: 14, infusion: 14, sensor: 7 },
    brands: {
      injection: [...DEFAULT_SUGGESTIONS.brands.injection],
      infusion: [...DEFAULT_SUGGESTIONS.brands.infusion],
      sensor: [...DEFAULT_SUGGESTIONS.brands.sensor],
    },
    adhesives: [...DEFAULT_SUGGESTIONS.adhesives],
    skinPreps: [...DEFAULT_SUGGESTIONS.skinPreps],
    onboarded: false,
    acknowledgedAt: null,
  };
}

export function createInitialState() {
  return { schemaVersion: SCHEMA_VERSION, settings: createDefaultSettings(), placements: [] };
}

function validIso(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export function sanitizeSuggestionList(value, fallback = [], maxItems = LIMITS.maxSuggestionItems) {
  if (!Array.isArray(value)) return [...fallback];
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const clean = item.replace(/\s+/g, ' ').trim().slice(0, LIMITS.maxSuggestionLength);
    if (!clean) continue;
    if (out.some((existing) => existing.toLowerCase() === clean.toLowerCase())) continue;
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeInt(value, min, max, fallback) {
  const num = typeof value === 'string' ? Number(value) : value;
  if (typeof num !== 'number' || !Number.isFinite(num)) return fallback;
  const int = Math.round(num);
  if (int < min || int > max) return fallback;
  return int;
}

/** Forgiving settings normalisation for local storage. Never throws. */
export function normalizeSettings(raw, base = createDefaultSettings()) {
  const defaults = deepClone(base);
  const src = isPlainObject(raw) ? raw : {};

  const out = {
    ...defaults,
    language: LANGUAGES.includes(src.language) ? src.language : defaults.language,
    hemisphere: HEMISPHERES.includes(src.hemisphere) ? src.hemisphere : defaults.hemisphere,
    theme: THEMES.includes(src.theme) ? src.theme : defaults.theme,
    largeText: typeof src.largeText === 'boolean' ? src.largeText : defaults.largeText,
    acknowledgedAt: src.acknowledgedAt === null ? null : (validIso(src.acknowledgedAt) || defaults.acknowledgedAt),
    onboarded: typeof src.onboarded === 'boolean' ? src.onboarded : defaults.onboarded,
  };

  const devices = { ...defaults.devices };
  if (isPlainObject(src.devices)) {
    for (const type of DEVICE_TYPES) {
      if (typeof src.devices[type] === 'boolean') devices[type] = src.devices[type];
    }
  }
  if (!DEVICE_TYPES.some((type) => devices[type])) devices.injection = true;
  out.devices = devices;

  if (Array.isArray(src.visibleZones)) {
    const unique = [];
    for (const id of src.visibleZones) {
      if (typeof id === 'string' && isZoneId(id) && !unique.includes(id)) unique.push(id);
    }
    out.visibleZones = sortZoneIds(unique);
  } else {
    out.visibleZones = [...defaults.visibleZones];
  }

  if (PRESETS.includes(src.preset)) out.preset = src.preset;
  else out.preset = presetForZoneIds(out.visibleZones);

  out.wearDays = {
    sensor: sanitizeInt(src.wearDays && src.wearDays.sensor, 1, 30, defaults.wearDays.sensor),
    infusion: sanitizeInt(src.wearDays && src.wearDays.infusion, 1, 14, defaults.wearDays.infusion),
  };
  out.restDays = {
    injection: sanitizeInt(src.restDays && src.restDays.injection, 0, 365, defaults.restDays.injection),
    infusion: sanitizeInt(src.restDays && src.restDays.infusion, 0, 365, defaults.restDays.infusion),
    sensor: sanitizeInt(src.restDays && src.restDays.sensor, 0, 365, defaults.restDays.sensor),
  };

  out.brands = {};
  for (const type of DEVICE_TYPES) {
    const rawList = isPlainObject(src.brands) ? src.brands[type] : undefined;
    out.brands[type] = sanitizeSuggestionList(rawList, defaults.brands[type]);
  }
  out.adhesives = sanitizeSuggestionList(src.adhesives, defaults.adhesives);
  out.skinPreps = sanitizeSuggestionList(src.skinPreps, defaults.skinPreps);
  return out;
}

function placementError(index, code, extra = {}) {
  return { code, index, ...extra };
}

/**
 * Strictly validate one placement for import / backup restore.
 * Returns { ok, value, errors }. Extra unknown fields are dropped.
 */
export function validatePlacement(raw, { index = 0, now = Date.now(), seenIds = new Set(), recordNumber = null } = {}) {
  const label = recordNumber ?? index + 1;
  const push = (code, extra = {}) => placementError(label, code, extra);

  if (!isPlainObject(raw)) return { ok: false, value: null, errors: [push('placementNotObject')] };
  const errors = [];

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!ID_PATTERN.test(id)) errors.push(push('invalidId'));
  else if (seenIds.has(id)) errors.push(push('duplicateId'));

  if (!DEVICE_TYPE_SET.has(raw.deviceType)) errors.push(push('invalidDevice'));
  if (!isZoneId(raw.zoneId)) errors.push(push('invalidZone'));

  const maxDateMs = now + 366 * DAY_MS;
  const startMs = typeof raw.start === 'string' ? Date.parse(raw.start) : NaN;
  let startIso = null;
  if (!Number.isFinite(startMs)) errors.push(push('invalidStart'));
  else if (startMs < MIN_DATE_MS || startMs > maxDateMs) errors.push(push('dateRange'));
  else startIso = new Date(startMs).toISOString();

  let endMs = null;
  let endIso = null;
  const hasEnd = raw.end !== null && raw.end !== undefined;
  if (hasEnd) {
    endMs = typeof raw.end === 'string' ? Date.parse(raw.end) : NaN;
    if (!Number.isFinite(endMs)) errors.push(push('invalidEnd'));
    else if (endMs < MIN_DATE_MS || endMs > maxDateMs) errors.push(push('dateRange'));
    else endIso = new Date(endMs).toISOString();
  }

  let endReason = raw.endReason ?? null;
  if (endReason !== null && !END_REASONS.includes(endReason)) {
    errors.push(push(hasEnd ? 'invalidEndReason' : 'endReasonWithoutEnd'));
    endReason = null;
  } else if (hasEnd && endReason === null) {
    errors.push(push('endWithoutReason'));
  } else if (!hasEnd && endReason !== null) {
    errors.push(push('endReasonWithoutEnd'));
  }

  if (Number.isFinite(startMs) && endMs !== null && Number.isFinite(endMs) && endMs < startMs) {
    errors.push(push('endBeforeStart'));
  }

  const concerns = [];
  if (raw.concerns !== undefined && raw.concerns !== null) {
    if (!Array.isArray(raw.concerns)) {
      errors.push(push('invalidConcerns'));
    } else {
      for (const c of raw.concerns) {
        if (!CONCERN_SET.has(c)) {
          errors.push(push('invalidConcerns'));
          break;
        }
        if (!concerns.includes(c)) concerns.push(c);
      }
    }
  }

  const concernsResolved = raw.concernsResolved === undefined ? false : raw.concernsResolved;
  if (typeof concernsResolved !== 'boolean') errors.push(push('invalidField', { field: 'concernsResolved' }));

  const textFields = {};
  for (const field of ['brand', 'adhesive', 'skinPrep']) {
    const value = raw[field] === undefined || raw[field] === null ? '' : raw[field];
    if (typeof value !== 'string' || value.length > MAX_DEVICE_TEXT) errors.push(push('invalidField', { field }));
    else textFields[field] = value.trim();
  }
  const notes = raw.notes === undefined || raw.notes === null ? '' : raw.notes;
  if (typeof notes !== 'string' || notes.length > MAX_NOTES) errors.push(push('invalidField', { field: 'notes' }));

  let needleLength = null;
  if (raw.deviceType === 'injection' && raw.needleLength !== undefined && raw.needleLength !== null && raw.needleLength !== '') {
    const num = typeof raw.needleLength === 'number' ? raw.needleLength : (typeof raw.needleLength === 'string' ? Number(raw.needleLength) : NaN);
    if (!Number.isFinite(num) || num <= 0 || num > 20) errors.push(push('invalidField', { field: 'needleLength' }));
    else needleLength = round(num, 2);
  }

  const isDemo = raw.isDemo === undefined ? false : raw.isDemo;
  if (typeof isDemo !== 'boolean') errors.push(push('invalidField', { field: 'isDemo' }));

  if (errors.length > 0) return { ok: false, value: null, errors };

  let finalEnd = endIso;
  let finalReason = endReason;
  // Injections are point-in-time records. A missing end becomes start + completed.
  if (raw.deviceType === 'injection' && finalEnd === null) {
    finalEnd = startIso;
    finalReason = 'completed';
  }
  if (raw.deviceType === 'injection') finalReason = END_REASONS.includes(finalReason) ? finalReason : 'completed';

  return {
    ok: true,
    errors: [],
    value: {
      id,
      deviceType: raw.deviceType,
      zoneId: raw.zoneId,
      start: startIso,
      end: finalEnd,
      endReason: finalReason,
      brand: textFields.brand ?? '',
      adhesive: textFields.adhesive ?? '',
      skinPrep: textFields.skinPrep ?? '',
      notes: notes.trim(),
      needleLength: raw.deviceType === 'injection' ? needleLength : null,
      concerns,
      concernsResolved: Boolean(concernsResolved),
      isDemo: Boolean(isDemo),
    },
  };
}

function validateSettingsForImport(raw) {
  const errors = [];
  if (!isPlainObject(raw)) return { errors: [{ code: 'invalidSettings' }], value: null };
  const add = (field) => errors.push({ code: 'invalidSettingsField', field });

  if (raw.language !== undefined && !LANGUAGES.includes(raw.language)) add('language');
  if (raw.hemisphere !== undefined && !HEMISPHERES.includes(raw.hemisphere)) add('hemisphere');
  if (raw.theme !== undefined && !THEMES.includes(raw.theme)) add('theme');
  if (raw.largeText !== undefined && typeof raw.largeText !== 'boolean') add('largeText');
  if (raw.onboarded !== undefined && typeof raw.onboarded !== 'boolean') add('onboarded');
  if (raw.acknowledgedAt !== undefined && raw.acknowledgedAt !== null && !validIso(raw.acknowledgedAt)) add('acknowledgedAt');

  if (raw.devices !== undefined) {
    if (!isPlainObject(raw.devices)) add('devices');
    else {
      for (const type of DEVICE_TYPES) {
        if (raw.devices[type] !== undefined && typeof raw.devices[type] !== 'boolean') add(`devices.${type}`);
      }
      const merged = { ...createDefaultSettings().devices, ...raw.devices };
      if (!DEVICE_TYPES.some((type) => merged[type] === true)) add('devices');
    }
  }
  if (raw.wearDays !== undefined) {
    if (!isPlainObject(raw.wearDays)) add('wearDays');
    else {
      if (raw.wearDays.sensor !== undefined && sanitizeInt(raw.wearDays.sensor, 1, 30, null) === null) add('wearDays.sensor');
      if (raw.wearDays.infusion !== undefined && sanitizeInt(raw.wearDays.infusion, 1, 14, null) === null) add('wearDays.infusion');
    }
  }
  if (raw.restDays !== undefined) {
    if (!isPlainObject(raw.restDays)) add('restDays');
    else {
      for (const type of DEVICE_TYPES) {
        if (raw.restDays[type] !== undefined && sanitizeInt(raw.restDays[type], 0, 365, null) === null) add(`restDays.${type}`);
      }
    }
  }
  if (raw.preset !== undefined && !PRESETS.includes(raw.preset)) add('preset');
  if (raw.visibleZones !== undefined) {
    if (!Array.isArray(raw.visibleZones) || raw.visibleZones.some((id) => typeof id !== 'string' || !isZoneId(id))) add('visibleZones');
  }
  if (raw.brands !== undefined) {
    if (!isPlainObject(raw.brands)) add('brands');
    else {
      for (const type of DEVICE_TYPES) {
        if (raw.brands[type] !== undefined && !Array.isArray(raw.brands[type])) add(`brands.${type}`);
      }
    }
  }
  for (const field of ['adhesives', 'skinPreps']) {
    if (raw[field] !== undefined && !Array.isArray(raw[field])) add(field);
  }

  if (errors.length > 0) return { errors, value: null };
  // Imported settings are complete enough to stand alone: start from defaults, then apply the file.
  return { errors: [], value: normalizeSettings(raw, createDefaultSettings()) };
}

/**
 * Strictly validate an export envelope before import.
 * Accepts the JSON object from SokeriMap. Never mutates the payload.
 */
export function validateImportPayload(payload, { existingPlacements = [], now = Date.now() } = {}) {
  const errors = [];
  if (!isPlainObject(payload)) {
    return { ok: false, errors: [{ code: 'notObject' }], sanitized: null, preview: null };
  }
  if (payload.format === SOKERI_FORMAT) {
    const converted = sokeriEnvelopeToBackup(payload);
    if (!converted.ok) {
      return { ok: false, errors: converted.errors, sanitized: null, preview: null };
    }
    payload = converted.backup;
  }
  if (payload.app !== APP_NAME && payload.app !== LEGACY_APP_NAME) errors.push({ code: 'invalidApp' });
  if (payload.schemaVersion !== SCHEMA_VERSION) errors.push({ code: 'unsupportedVersion' });

  let rawPlacements = payload.placements;
  if (!Array.isArray(rawPlacements)) {
    errors.push({ code: 'missingPlacements' });
    rawPlacements = [];
  } else if (rawPlacements.length > LIMITS.maxImportRecords) {
    errors.push({ code: 'tooManyRecords' });
    rawPlacements = [];
  }

  const normalized = [];
  const seen = new Set();
  for (let i = 0; i < rawPlacements.length; i += 1) {
    const result = validatePlacement(rawPlacements[i], { index: i, now, seenIds: seen, recordNumber: i + 1 });
    if (result.ok) {
      seen.add(result.value.id);
      normalized.push(result.value);
    } else {
      errors.push(...result.errors);
      if (errors.length >= 60) break;
    }
  }

  let importedSettings = null;
  let settingsIncluded = false;
  if (payload.settings !== undefined && payload.settings !== null) {
    settingsIncluded = true;
    const settingsResult = validateSettingsForImport(payload.settings);
    if (settingsResult.errors.length > 0) errors.push(...settingsResult.errors);
    else importedSettings = settingsResult.value;
  }

  if (errors.length > 0) {
    return { ok: false, errors: errors.slice(0, 60), sanitized: null, preview: null };
  }

  const existingIds = new Set((existingPlacements || []).map((p) => p && p.id).filter(Boolean));
  const byDevice = { injection: 0, infusion: 0, sensor: 0 };
  let duplicateCount = 0;
  let demoCount = 0;
  let concernCount = 0;
  let activeCount = 0;
  let earliest = null;
  let latest = null;
  for (const p of normalized) {
    byDevice[p.deviceType] += 1;
    if (existingIds.has(p.id)) duplicateCount += 1;
    if (p.isDemo) demoCount += 1;
    if (p.concerns.length > 0) concernCount += 1;
    if (!p.end) activeCount += 1;
    const ms = Date.parse(p.start);
    if (earliest === null || ms < earliest) earliest = ms;
    if (latest === null || ms > latest) latest = ms;
  }

  return {
    ok: true,
    errors: [],
    sanitized: { placements: normalized, settings: importedSettings },
    preview: {
      total: normalized.length,
      newCount: normalized.length - duplicateCount,
      duplicateCount,
      byDevice,
      demoCount,
      concernCount,
      activeCount,
      earliestStart: earliest === null ? null : new Date(earliest).toISOString(),
      latestStart: latest === null ? null : new Date(latest).toISOString(),
      settingsIncluded,
      sample: normalized.slice(0, 5),
    },
  };
}

/**
 * Schema migration stub. Bump SCHEMA_VERSION and add a case below when the shape changes.
 * Returns { ok, state?, code?, fromVersion? }. A newer version is never overwritten.
 */
export function migrateState(raw) {
  if (!isPlainObject(raw)) return { ok: false, code: 'corrupt' };
  let version = raw.schemaVersion;
  if (version === undefined) {
    // Unversioned state from before versioning is treated as version 1 only when it looks like state.
    if (!Array.isArray(raw.placements) && !isPlainObject(raw.settings)) return { ok: false, code: 'corrupt' };
    version = 1;
  }
  if (!Number.isInteger(version) || version < 1) return { ok: false, code: 'corrupt' };
  if (version > SCHEMA_VERSION) return { ok: false, code: 'newer' };

  // Version 1 is the current shape. Add migration steps here when SCHEMA_VERSION changes.
  const state = deepClone(raw);
  state.schemaVersion = SCHEMA_VERSION;
  return { ok: true, state, fromVersion: version };
}

/** Forgiving repair of local state: keep valid records, drop damaged ones, normalise settings. */
export function repairStoredState(raw, { now = Date.now() } = {}) {
  const migrated = migrateState(raw);
  if (!migrated.ok) return migrated;

  const state = migrated.state;
  if (state.placements !== undefined && !Array.isArray(state.placements)) return { ok: false, code: 'corrupt' };
  const rawPlacements = Array.isArray(state.placements) ? state.placements : [];
  const settings = normalizeSettings(state.settings, createDefaultSettings());
  const placements = [];
  const seen = new Set();
  let dropped = 0;
  for (let i = 0; i < rawPlacements.length && placements.length < LIMITS.maxPlacements; i += 1) {
    const result = validatePlacement(rawPlacements[i], { index: i, now, seenIds: seen, recordNumber: i + 1 });
    if (result.ok) {
      seen.add(result.value.id);
      placements.push(result.value);
    } else {
      dropped += 1;
    }
  }
  if (rawPlacements.length > LIMITS.maxPlacements) dropped += rawPlacements.length - LIMITS.maxPlacements;

  return {
    ok: true,
    state: { schemaVersion: SCHEMA_VERSION, settings, placements },
    dropped,
    fromVersion: migrated.fromVersion,
  };
}

export function serializeExport(state, now = new Date()) {
  return {
    app: APP_NAME,
    exportVersion: EXPORT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: deepClone(state.settings),
    placements: deepClone(state.placements),
  };
}

const SOKERI_VERSION_RE = /^1\.\d+$/;
const SOKERI_SITE_ID = /^[A-Za-z0-9._:-]{1,120}$/;

/** Write the shared .sokeri.json envelope (version 1.1) from SokeriMap records. */
export function serializeSokeriExport(state, { version = SOKERI_VERSION } = {}, now = new Date()) {
  const sites = (state.placements || []).map((p) => {
    const site = { id: p.id, device: p.deviceType, zone: p.zoneId, at: p.start };
    if (p.end) {
      site.end = p.end;
      site.endedBecause = END_REASONS.includes(p.endReason) ? p.endReason : 'completed';
    }
    if (p.brand) site.brand = p.brand;
    if (p.adhesive) site.adhesive = p.adhesive;
    if (p.skinPrep) site.skinPrep = p.skinPrep;
    if (typeof p.needleLength === 'number') site.needleMm = p.needleLength;
    if (Array.isArray(p.concerns) && p.concerns.length > 0) site.concerns = [...p.concerns];
    if (p.notes) site.notes = p.notes;
    if (p.isDemo) site.sample = true;
    return site;
  });
  return {
    format: SOKERI_FORMAT,
    version: SOKERI_VERSION,
    generator: { tool: 'sokerimap', version: String(version || SOKERI_VERSION) },
    exportedAt: new Date(now).toISOString(),
    units: { glucose: 'mmol/L', insulin: 'U', carbohydrate: 'g', ketones: 'mmol/L' },
    subject: { type: 'self', timeZone: 'UTC' },
    readings: [],
    meals: [],
    doses: [],
    cycles: [],
    notes: [],
    sites,
  };
}

/**
 * Turn a .sokeri.json envelope (version 1.1 or later) into the backup shape
 * validateImportPayload already checks, one raw placement per site record.
 * A site without a usable id gets a stable id from its time and position.
 */
export function sokeriEnvelopeToBackup(envelope) {
  const version = typeof envelope.version === 'string' ? envelope.version : '';
  if (!SOKERI_VERSION_RE.test(version)) {
    return { ok: false, errors: [{ code: 'sokeriVersion' }], backup: null };
  }
  const minor = Number(version.split('.')[1]);
  if (!Array.isArray(envelope.sites) || minor < 1) {
    return { ok: false, errors: [{ code: 'sokeriNoSites' }], backup: null };
  }
  if (envelope.sites.length > LIMITS.maxImportRecords) {
    return { ok: false, errors: [{ code: 'tooManyRecords' }], backup: null };
  }
  const placements = envelope.sites.map((site, index) => {
    const src = isPlainObject(site) ? site : {};
    const rawId = typeof src.id === 'string' ? src.id.trim() : '';
    const atMs = typeof src.at === 'string' ? Date.parse(src.at) : NaN;
    const id = SOKERI_SITE_ID.test(rawId) ? rawId : `sokeri-${Number.isFinite(atMs) ? atMs : 0}-${index + 1}`;
    return {
      id,
      deviceType: src.device,
      zoneId: src.zone,
      start: src.at,
      end: src.end ?? undefined,
      endReason: src.endedBecause ?? undefined,
      brand: src.brand,
      adhesive: src.adhesive,
      skinPrep: src.skinPrep,
      needleLength: src.needleMm,
      concerns: src.concerns,
      concernsResolved: false,
      notes: src.notes,
      isDemo: src.sample === true,
    };
  });
  return {
    ok: true,
    errors: [],
    backup: {
      app: APP_NAME,
      exportVersion: EXPORT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      placements,
    },
  };
}

export function mergeSuggestionLists(settings, importedSettings) {
  if (!importedSettings) return settings;
  const next = deepClone(settings);
  for (const type of DEVICE_TYPES) {
    const incoming = Array.isArray(importedSettings.brands && importedSettings.brands[type]) ? importedSettings.brands[type] : [];
    for (const item of incoming) {
      next.brands[type] = addSuggestion(next.brands[type], item, LIMITS.maxSuggestionItems, LIMITS.maxSuggestionLength);
    }
  }
  for (const item of importedSettings.adhesives || []) {
    next.adhesives = addSuggestion(next.adhesives, item, LIMITS.maxSuggestionItems, LIMITS.maxSuggestionLength);
  }
  for (const item of importedSettings.skinPreps || []) {
    next.skinPreps = addSuggestion(next.skinPreps, item, LIMITS.maxSuggestionItems, LIMITS.maxSuggestionLength);
  }
  return next;
}

/**
 * Apply a validated import. mode = 'merge' keeps current settings and adds new placements;
 * mode = 'replace' swaps placements and uses imported settings when the file had them.
 */
export function applyImport(currentState, validation, mode = 'merge', { now = Date.now() } = {}) {
  const valid = validation && validation.ok && validation.sanitized ? validation.sanitized : null;
  if (!valid) throw new Error('Invalid import validation result');
  const nowIso = new Date(now).toISOString();

  if (mode === 'replace') {
    let settings = deepClone(currentState.settings);
    if (valid.settings) {
      settings = deepClone(valid.settings);
      settings.onboarded = true;
      settings.acknowledgedAt = valid.settings.acknowledgedAt || currentState.settings.acknowledgedAt || nowIso;
    }
    return {
      state: {
        schemaVersion: SCHEMA_VERSION,
        settings,
        placements: deepClone(valid.placements),
      },
      added: valid.placements.length,
      skipped: 0,
    };
  }

  const existingIds = new Set((currentState.placements || []).map((p) => p.id));
  const newOnes = valid.placements.filter((p) => !existingIds.has(p.id));
  const mergedSettings = valid.settings ? mergeSuggestionLists(currentState.settings, valid.settings) : deepClone(currentState.settings);
  return {
    state: {
      schemaVersion: SCHEMA_VERSION,
      settings: mergedSettings,
      placements: [...deepClone(currentState.placements || []), ...deepClone(newOnes)],
    },
    added: newOnes.length,
    skipped: valid.placements.length - newOnes.length,
  };
}

/** Add a remembered suggestion to the correct list in settings (returns a new settings object). */
export function rememberSuggestion(settings, { deviceType, field, value }) {
  const next = deepClone(settings);
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return next;
  if (field === 'brand' && DEVICE_TYPES.includes(deviceType)) {
    next.brands[deviceType] = addSuggestion(next.brands[deviceType], clean, LIMITS.maxSuggestionItems, LIMITS.maxSuggestionLength);
  } else if (field === 'adhesive') {
    next.adhesives = addSuggestion(next.adhesives, clean, LIMITS.maxSuggestionItems, LIMITS.maxSuggestionLength);
  } else if (field === 'skinPrep') {
    next.skinPreps = addSuggestion(next.skinPreps, clean, LIMITS.maxSuggestionItems, LIMITS.maxSuggestionLength);
  }
  return next;
}
