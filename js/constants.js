// Shared values used by the domain logic, storage schema, and views.
export const APP_NAME = 'SokeriMap';
// Name used in exports before the rename. Old backups are still accepted on import.
export const LEGACY_APP_NAME = 'Site Map';
export const SCHEMA_VERSION = 1;
export const EXPORT_VERSION = 1;
export const SOKERI_FORMAT = 'sokeri';
export const SOKERI_VERSION = '1.1';

export const DEVICE_TYPES = ['injection', 'infusion', 'sensor'];
export const WEAR_DEVICE_TYPES = ['infusion', 'sensor'];
export const DEVICE_TYPE_SET = new Set(DEVICE_TYPES);
export const WEAR_DEVICE_TYPE_SET = new Set(WEAR_DEVICE_TYPES);

export const END_REASONS = ['completed', 'fell_off', 'failed', 'skin_reaction', 'other'];

export const CONCERNS = ['lump', 'redness', 'bruise', 'pain', 'itching', 'bleeding', 'leakage'];
export const CONCERN_SET = new Set(CONCERNS);

export const LANGUAGES = ['tr', 'en', 'de', 'fr', 'es', 'it'];
export const THEMES = ['auto', 'light', 'dark'];
export const HEMISPHERES = ['north', 'south'];
export const PRESETS = ['adult', 'kids', 'pregnancy', 'custom'];
export const SELECTABLE_PRESETS = ['adult', 'kids', 'pregnancy'];

export const MIN_SAMPLE_SIZE = 3;
export const HEAT_WINDOWS = [30, 90, 365, null];
export const CONCERN_WINDOWS = [6, 12, 24];
export const ROTATION_WINDOW_DAYS = 60;

export const LIMITS = {
  maxImportRecords: 20000,
  maxImportBytes: 5 * 1024 * 1024,
  maxTextLength: 160,
  maxNotesLength: 1000,
  maxSuggestionItems: 40,
  maxSuggestionLength: 80,
  maxPlacements: 50000,
};

export const DAY_MS = 24 * 60 * 60 * 1000;
