// Stable zone definitions. IDs are stored in user records, so never rename them.
// Coordinates are in a 320 x 680 viewBox. Every tappable zone is at least 50 x 52 units.

import { SELECTABLE_PRESETS } from './constants.js';

export const AREAS = ['abdomen', 'thigh', 'arm', 'flank', 'buttock', 'calf'];

export const AREA_LABEL_KEYS = {
  abdomen: 'area.abdomen',
  thigh: 'area.thigh',
  arm: 'area.arm',
  calf: 'area.calf',
  buttock: 'area.buttock',
  flank: 'area.flank',
};

// Area order used for presets and lists.
const AREA_PRESET_MEMBERS = {
  adult: ['abdomen', 'thigh', 'arm', 'buttock', 'flank'],
  kids: ['thigh', 'arm', 'buttock', 'flank', 'calf'],
  pregnancy: ['thigh', 'arm', 'buttock', 'flank'],
  custom: ['abdomen', 'thigh', 'arm', 'buttock', 'flank'],
};

function zone(id, area, side, view, x, y, w, h, optional = false) {
  const position = id.split('-')[2];
  return {
    id,
    area,
    side,
    view,
    x,
    y,
    w,
    h,
    rx: 10,
    optional,
    position,
    labelKey: `zone.${id}`,
    shortKey: `zoneShort.${id}`,
  };
}

export const ZONES = [
  // Front: abdomen grid around the navel exclusion area.
  zone('abd-l-upper', 'abdomen', 'left', 'front', 90, 154, 60, 54),
  zone('abd-r-upper', 'abdomen', 'right', 'front', 170, 154, 60, 54),
  zone('abd-l-mid', 'abdomen', 'left', 'front', 90, 214, 60, 54),
  zone('abd-r-mid', 'abdomen', 'right', 'front', 170, 214, 60, 54),
  zone('abd-l-lower', 'abdomen', 'left', 'front', 90, 274, 60, 54),
  zone('abd-r-lower', 'abdomen', 'right', 'front', 170, 274, 60, 54),

  // Front: thighs.
  zone('thigh-l-upper', 'thigh', 'left', 'front', 98, 386, 54, 52),
  zone('thigh-r-upper', 'thigh', 'right', 'front', 168, 386, 54, 52),
  zone('thigh-l-mid', 'thigh', 'left', 'front', 98, 444, 54, 52),
  zone('thigh-r-mid', 'thigh', 'right', 'front', 168, 444, 54, 52),
  zone('thigh-l-lower', 'thigh', 'left', 'front', 98, 502, 54, 52),
  zone('thigh-r-lower', 'thigh', 'right', 'front', 168, 502, 54, 52),

  // Back: upper arms (back / outer).
  zone('arm-l', 'arm', 'left', 'back', 38, 108, 50, 72),
  zone('arm-r', 'arm', 'right', 'back', 232, 108, 50, 72),

  // Back: lower back / flank.
  zone('flank-l', 'flank', 'left', 'back', 98, 270, 54, 62),
  zone('flank-r', 'flank', 'right', 'back', 168, 270, 54, 62),

  // Back: upper outer buttocks.
  zone('buttock-l', 'buttock', 'left', 'back', 100, 346, 54, 58),
  zone('buttock-r', 'buttock', 'right', 'back', 166, 346, 54, 58),

  // Optional: calves (off by default in the adult preset).
  zone('calf-l', 'calf', 'left', 'back', 98, 568, 48, 52, true),
  zone('calf-r', 'calf', 'right', 'back', 174, 568, 48, 52, true),
];

export const STANDARD_ZONE_IDS = ZONES.filter((z) => !z.optional).map((z) => z.id);
export const ALL_ZONE_IDS = ZONES.map((z) => z.id);
const ZONE_IDS = new Set(ALL_ZONE_IDS);
export const ZONE_BY_ID = new Map(ZONES.map((z) => [z.id, z]));
export const ZONE_ORDER = new Map(ZONES.map((z, index) => [z.id, index]));

// Order used by the one-tap "Same side, next zone" shortcut. It moves down one side of the body.
export const SHORTCUT_ORDER = [
  'arm-l', 'abd-l-upper', 'abd-l-mid', 'abd-l-lower', 'flank-l', 'buttock-l',
  'thigh-l-upper', 'thigh-l-mid', 'thigh-l-lower', 'calf-l',
  'arm-r', 'abd-r-upper', 'abd-r-mid', 'abd-r-lower', 'flank-r', 'buttock-r',
  'thigh-r-upper', 'thigh-r-mid', 'thigh-r-lower', 'calf-r',
];

export const ZONE_BY_VIEW = {
  front: ZONES.filter((z) => z.view === 'front'),
  back: ZONES.filter((z) => z.view === 'back'),
};

export function isZoneId(id) {
  return ZONE_IDS.has(id);
}

export function getPresetZoneIds(preset) {
  const areas = AREA_PRESET_MEMBERS[preset] || AREA_PRESET_MEMBERS.adult;
  return ZONES.filter((z) => areas.includes(z.area)).map((z) => z.id);
}

export function presetForZoneIds(zoneIds) {
  const set = new Set(zoneIds);
  for (const preset of SELECTABLE_PRESETS) {
    const ids = getPresetZoneIds(preset);
    if (ids.length === set.size && ids.every((id) => set.has(id))) return preset;
  }
  return 'custom';
}

export function sortZoneIds(zoneIds) {
  const set = new Set(zoneIds);
  return ZONES.filter((z) => set.has(z.id)).map((z) => z.id);
}

