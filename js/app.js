// SokeriMap — app controller and views. Vanilla ES modules, no framework, no network.

import {
  DEVICE_TYPES, WEAR_DEVICE_TYPES, CONCERNS, END_REASONS, LANGUAGES, THEMES, HEMISPHERES,
  PRESETS, SELECTABLE_PRESETS, DAY_MS, MIN_SAMPLE_SIZE, LIMITS, CONCERN_WINDOWS, ROTATION_WINDOW_DAYS, HEAT_WINDOWS,
} from './constants.js';
import {
  t, setLanguage, getLanguage, formatDate, formatDateTime, formatMonthShort,
  formatMonthYear, formatNumber, formatPercent, getLocale,
} from './i18n.js';
import { icon, DEVICE_ICONS } from './icons.js';
import {
  ZONES, ZONE_BY_ID, AREAS, AREA_LABEL_KEYS, getPresetZoneIds, presetForZoneIds, sortZoneIds,
  STANDARD_ZONE_IDS, ALL_ZONE_IDS, isZoneId,
} from './zones.js';
import {
  buildLogZoneStates, rankRestedZones, computeHeatmapCounts, getNextSameSideZone, getRotationEvenness,
  getDayInfo, getActivePlacements, getDuePlacements, isWearDevice, computeZoneStats, isResting,
  sortByStartDesc, sortByStartAsc, toMs,
} from './rotation.js';
import {
  computeZoneWearStats, computeGroupWearStats, computeSeasonStats, computeMonthStats,
  computeConcernTimeline, actualWearDays,
} from './analytics.js';
import {
  createInitialState, createDefaultSettings, normalizeSettings, validateImportPayload, applyImport,
  serializeExport, serializeSokeriExport, repairStoredState, rememberSuggestion, sanitizeSuggestionList,
} from './schema.js';
import {
  initStorage, getStorageMode, readStoredState, writeStoredState, clearStoredState,
  archiveCorruptState, parseStoredRaw,
} from './storage.js';
import {
  esc, uid, clamp, deepClone, toLocalInputValue, fromLocalInputValue, fileStamp, round as roundNumber,
} from './util.js';
import { renderBodyMap, renderLogLegend, renderHeatLegend } from './map.js';
import { barChartSvg, concernGridSvg } from './charts.js';
import { generateDemoData } from './demo.js';

const VIEWS = ['map', 'log', 'worn', 'analytics', 'settings'];
const ANALYTICS_TABS = ['questions', 'sites', 'adhesives', 'seasons', 'skin', 'balance'];
const DATA_TABS = ['sites', 'adhesives', 'seasons'];
const NOTIFIED_KEY = 'sokerimap.notified.v1';
const APP_VERSION = '1.1.2';
const LANGUAGE_LABEL_KEYS = {
  tr: 'settings.languageTr',
  en: 'settings.languageEn',
  de: 'settings.languageDe',
  fr: 'settings.languageFr',
  es: 'settings.languageEs',
  it: 'settings.languageIt',
};

function languageName(lang) {
  return t(LANGUAGE_LABEL_KEYS[lang] || 'settings.languageEn');
}

const app = document.getElementById('main-content');
const appShell = document.getElementById('app-shell');
const headerEl = document.getElementById('app-header');
const bannersEl = document.getElementById('global-banners');
const navEl = document.getElementById('bottom-nav');
const skipEl = document.getElementById('skip-link');
const toastEl = document.getElementById('toast');
const liveEl = document.getElementById('live-region');
const dialogEl = document.getElementById('app-dialog');
const printEl = document.getElementById('print-summary');

let state = createInitialState();

const ui = {
  view: 'map',
  mapDevice: null,
  mapMode: 'log',
  mapSide: 'front',
  heatScope: 'all',
  heatWindow: 90,
  analyticsTab: 'questions',
  analyticsDevice: null,
  analyticsSkinMonths: 6,
  analyticsZoneSort: 'avg',
  historyLimit: 20,
  onboardingDraft: null,
  storageMode: 'memory',
  writeFailed: false,
  startupNotice: null,
  focusMain: false,
  dismissDueBanner: false,
  tickTimer: null,
};

let dialogState = { onSubmit: null, opener: null };
let saveChain = Promise.resolve();
let toastTimer = null;
let toastHandler = null;

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function safeNow() {
  return Date.now();
}

function persistState() {
  saveChain = saveChain.catch(() => {}).then(async () => {
    let result;
    try {
      result = await writeStoredState(state);
      ui.storageMode = result.mode;
      ui.writeFailed = !result.ok;
    } catch {
      ui.storageMode = getStorageMode();
      ui.writeFailed = true;
      result = { ok: false, mode: ui.storageMode };
    }
    updateBannersOnly();
    return result;
  });
  return saveChain;
}

function getActiveDeviceTypes() {
  const active = DEVICE_TYPES.filter((type) => state.settings.devices[type]);
  return active.length > 0 ? active : ['injection'];
}

function getWearDevicesInUse() {
  return ['sensor', 'infusion'].filter((type) => state.settings.devices[type]);
}

function getVisibleZones() {
  return sortZoneIds(state.settings.visibleZones);
}

function zoneName(zoneId) {
  const zone = ZONE_BY_ID.get(zoneId);
  return zone ? t(zone.labelKey) : t('common.unknown');
}

function deviceName(type) {
  return t(`device.${type}`);
}

function deviceIcon(type, size = 20) {
  return icon(DEVICE_ICONS[type] || 'info', { size });
}

function deviceChip(type, { small = false } = {}) {
  return `<span class="device-chip dev-${type}${small ? ' device-chip-small' : ''}">${deviceIcon(type, small ? 16 : 18)}<span>${esc(deviceName(type))}</span></span>`;
}

function fmtAvg(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '–';
  return formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function fmtNum(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '–';
  return formatNumber(value, { maximumFractionDigits: digits });
}

function fmtPct(rate, digits = 0) {
  if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return '–';
  return formatPercent(rate, digits);
}

function fmtInt(value) {
  if (!Number.isFinite(Number(value))) return '–';
  return formatNumber(value, { maximumFractionDigits: 0 });
}

function notEnoughText(n) {
  return `${t('common.notEnoughData')} (${t('common.sampleSize', { n })})`;
}

function restLabel(item) {
  if (item.neverUsed || item.lastUsedMs === null || item.lastUsedMs === undefined) return t('map.restNever');
  if ((item.restDays ?? 0) < 1) return t('map.restLessThanDay');
  return t('map.restDays', { days: item.restDays });
}

function getHashView() {
  const match = location.hash.match(/^#\/?([a-z]+)/i);
  const view = match ? match[1].toLowerCase() : 'map';
  return VIEWS.includes(view) ? view : 'map';
}

function go(view) {
  if (!VIEWS.includes(view)) view = 'map';
  const target = `#/${view}`;
  if (location.hash === target) {
    ui.view = view;
    renderAll();
    window.scrollTo({ top: 0, behavior: 'auto' });
  } else {
    location.hash = target;
  }
}

function announce(message) {
  if (!liveEl) return;
  liveEl.textContent = '';
  setTimeout(() => {
    liveEl.textContent = message;
  }, 30);
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

function hideToast() {
  clearTimeout(toastTimer);
  toastTimer = null;
  toastHandler = null;
  toastEl.hidden = true;
  toastEl.classList.remove('is-visible');
  toastEl.innerHTML = '';
}

function showToast(message, { actionLabel = null, onAction = null, duration = 5500 } = {}) {
  clearTimeout(toastTimer);
  toastHandler = typeof onAction === 'function' ? onAction : null;
  toastEl.innerHTML = `
    <div class="toast-inner">
      <span class="toast-message">${esc(message)}</span>
      ${actionLabel ? `<button type="button" class="btn btn-small btn-toast" data-toast-action>${esc(actionLabel)}</button>` : ''}
      <button type="button" class="icon-btn toast-close" data-toast-close aria-label="${esc(t('toast.close'))}">${icon('x', { size: 18 })}</button>
    </div>`;
  toastEl.hidden = false;
  toastEl.classList.add('is-visible');
  toastTimer = setTimeout(hideToast, duration);
}

// ---------------------------------------------------------------------------
// Modal dialog (native <dialog>)
// ---------------------------------------------------------------------------

function openDialog({
  title,
  body = '',
  submitLabel = null,
  cancelLabel = null,
  onSubmit = null,
  hideSubmit = false,
  danger = false,
  size = 'normal',
  initialFocus = 'first',
} = {}) {
  dialogState = { onSubmit, opener: document.activeElement instanceof Element ? document.activeElement : null };
  dialogEl.className = `app-dialog${size === 'wide' ? ' app-dialog--wide' : ''}`;
  const cancel = cancelLabel || t('common.cancel');
  const cancelAutofocus = initialFocus === 'cancel' ? ' data-autofocus' : '';
  dialogEl.innerHTML = `
    <form id="dialog-form" class="dialog-form" novalidate>
      <header class="dialog-header">
        <h2 id="dialog-title" class="dialog-title">${esc(title)}</h2>
        <button type="button" class="icon-btn" data-action="dialog-close" aria-label="${esc(t('common.close'))}">${icon('x', { size: 22 })}</button>
      </header>
      <div class="dialog-body">${body}</div>
      <footer class="dialog-footer">
        <button type="button" class="btn btn-secondary" data-action="dialog-close"${cancelAutofocus}>${esc(cancel)}</button>
        ${hideSubmit ? '' : `<button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-dialog-submit>${esc(submitLabel || t('common.save'))}</button>`}
      </footer>
    </form>`;
  dialogEl.setAttribute('aria-labelledby', 'dialog-title');
  if (!dialogEl.open) {
    if (typeof dialogEl.showModal === 'function') dialogEl.showModal();
    else dialogEl.setAttribute('open', '');
  }
  requestAnimationFrame(() => {
    let target = null;
    if (initialFocus === 'cancel') target = dialogEl.querySelector('[data-autofocus]');
    else target = dialogEl.querySelector('input:not([type="hidden"]):not([type="radio"]):not([disabled]), input[type="radio"]:checked:not([disabled]), select:not([disabled]), textarea:not([disabled])');
    if (!target) target = dialogEl.querySelector('[data-autofocus]') || dialogEl.querySelector('button');
    if (target && typeof target.focus === 'function') target.focus({ preventScroll: false });
  });
}

function closeDialog() {
  if (!dialogEl.open) {
    dialogEl.innerHTML = '';
    return;
  }
  if (typeof dialogEl.close === 'function') dialogEl.close();
  else {
    dialogEl.removeAttribute('open');
    handleDialogClosed();
  }
}

function handleDialogClosed() {
  const opener = dialogState.opener;
  dialogState = { onSubmit: null, opener: null };
  dialogEl.innerHTML = '';
  if (opener && opener.isConnected) {
    try {
      opener.focus({ preventScroll: true });
    } catch {
      // Ignore focus restoration failures.
    }
  } else {
    const main = document.getElementById('main-content');
    if (main) main.focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------------------
// Preferences, routing, shell
// ---------------------------------------------------------------------------

function applyPreferences() {
  const root = document.documentElement;
  root.lang = getLanguage();
  let theme = state.settings.theme;
  if (theme === 'auto') {
    try {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      theme = 'light';
    }
  }
  root.dataset.theme = theme;
  root.dataset.largeText = state.settings.largeText ? 'true' : 'false';
  root.style.colorScheme = theme;
}

function renderHeader() {
  const onboarded = Boolean(state.settings.onboarded);
  headerEl.innerHTML = `
    <div class="header-inner">
      <a class="brand" href="#/map">
        <img class="brand-icon" src="icons/icon.svg" width="40" height="40" alt="">
        <span class="brand-text">
          <span class="brand-name">${esc(t('app.name'))}</span>
          <span class="brand-tagline">${esc(t('app.tagline'))}</span>
        </span>
      </a>
      ${onboarded ? `<span class="header-pill">${icon('shield', { size: 15 })}<span>${esc(t('app.notDevice'))}</span></span>` : ''}
    </div>`;
}

function renderNav() {
  const activeCount = getActivePlacements(state.placements).length;
  const items = [
    { view: 'map', icon: 'map', key: 'nav.map' },
    { view: 'log', icon: 'plus', key: 'nav.log' },
    { view: 'worn', icon: 'clock', key: 'nav.worn', badge: activeCount },
    { view: 'analytics', icon: 'chart', key: 'nav.analytics' },
    { view: 'settings', icon: 'settings', key: 'nav.settings' },
  ];
  const onboarded = Boolean(state.settings.onboarded);
  navEl.hidden = !onboarded;
  document.body.classList.toggle('has-nav', onboarded);
  if (!onboarded) {
    navEl.innerHTML = '';
    return;
  }
  navEl.setAttribute('aria-label', t('app.mainNav'));
  navEl.innerHTML = `<ul class="nav-list">${items.map((item) => {
    const active = ui.view === item.view;
    const badge = item.badge > 0 ? `<span class="nav-badge" aria-hidden="true">${item.badge}</span><span class="sr-only">, ${esc(t('nav.activeBadge', { n: item.badge }))}</span>` : '';
    return `<li><a class="nav-item${active ? ' is-active' : ''}" href="#/${item.view}"${active ? ' aria-current="page"' : ''}>${icon(item.icon, { size: 24 })}<span class="nav-label">${esc(t(item.key))}${badge}</span></a></li>`;
  }).join('')}</ul>`;
}

function renderBanners() {
  const onboarded = Boolean(state.settings.onboarded);
  if (!onboarded) {
    bannersEl.innerHTML = '';
    return;
  }
  const parts = [];
  const demoCount = state.placements.filter((p) => p && p.isDemo).length;
  if (demoCount > 0) {
    parts.push(`
      <div class="banner banner-demo" role="status">
        <div class="banner-inner">
          <span class="banner-icon">${icon('info', { size: 20 })}</span>
          <p class="banner-text">${esc(t('app.demoBannerCount', { n: demoCount }))}</p>
          <button type="button" class="btn btn-small btn-secondary" data-action="remove-demo">${esc(t('app.demoBannerAction'))}</button>
        </div>
      </div>`);
  }

  const due = getDuePlacements(state.placements, state.settings.wearDays, safeNow());
  if (due.length > 0 && !ui.dismissDueBanner) {
    parts.push(`
      <div class="banner banner-due" role="status">
        <div class="banner-inner">
          <span class="banner-icon">${icon('bell', { size: 20 })}</span>
          <div class="banner-copy">
            <p class="banner-title">${esc(t('reminder.bannerTitle'))}</p>
            <p class="banner-text">${esc(t('reminder.bannerText', { n: due.length }))}</p>
          </div>
          <a class="btn btn-small btn-primary" href="#/worn">${esc(t('reminder.bannerAction'))}</a>
          <button type="button" class="icon-btn" data-action="dismiss-due" aria-label="${esc(t('reminder.bannerDismiss'))}">${icon('x', { size: 18 })}</button>
        </div>
      </div>`);
  }

  if (ui.storageMode === 'memory' || ui.writeFailed) {
    parts.push(`
      <div class="banner banner-warn" role="alert">
        <div class="banner-inner">
          <span class="banner-icon">${icon('alert', { size: 20 })}</span>
          <p class="banner-text">${esc(t(ui.storageMode === 'memory' ? 'storage.unavailable' : 'storage.writeFailed'))}</p>
        </div>
      </div>`);
  }
  bannersEl.innerHTML = parts.join('');
}

function updateBannersOnly() {
  try {
    renderBanners();
  } catch {
    // Banners are non-critical.
  }
  const nav = navEl.querySelector('.nav-item[href="#/worn"] .nav-label');
  if (nav) {
    const activeCount = getActivePlacements(state.placements).length;
    const badge = nav.querySelector('.nav-badge');
    if (badge) badge.textContent = activeCount > 0 ? String(activeCount) : '';
  }
}

function handleRoute() {
  const next = getHashView();
  if (next !== ui.view) {
    ui.view = next;
    ui.focusMain = true;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  renderAll();
}

function renderAll({ preserveFocus = null } = {}) {
  setLanguage(state.settings.language);
  applyPreferences();
  if (skipEl) skipEl.textContent = t('app.skipToContent');
  renderHeader();

  if (!state.settings.onboarded) {
    ui.view = 'onboarding';
    renderNav();
    bannersEl.innerHTML = '';
    renderOnboarding();
    document.title = t('app.name');
    return;
  }

  if (!VIEWS.includes(ui.view) || ui.view === 'onboarding') ui.view = getHashView();
  renderNav();
  renderBanners();

  switch (ui.view) {
    case 'map':
      app.innerHTML = renderMapView();
      break;
    case 'log':
      app.innerHTML = renderLogView();
      break;
    case 'worn':
      app.innerHTML = renderWornView();
      break;
    case 'analytics':
      app.innerHTML = renderAnalyticsView();
      break;
    case 'settings':
      app.innerHTML = renderSettingsView();
      break;
    default:
      app.innerHTML = renderMapView();
  }

  if (ui.view === 'log') {
    const logForm = app.querySelector('#log-form');
    if (logForm) refreshFormDynamics(logForm);
  }

  const titleKey = { map: 'nav.map', log: 'nav.log', worn: 'nav.worn', analytics: 'nav.analytics', settings: 'nav.settings' }[ui.view];
  document.title = `${t(titleKey)} · ${t('app.name')}`;

  if (ui.focusMain) {
    ui.focusMain = false;
    try {
      app.focus({ preventScroll: true });
    } catch {
      // Ignore focus failures.
    }
  }
  if (preserveFocus) {
    const target = document.querySelector(preserveFocus);
    if (target && typeof target.focus === 'function') {
      try {
        target.focus({ preventScroll: false });
      } catch {
        // Ignore focus failures.
      }
    }
  }
  if (ui.view === 'worn') updateLiveCounters();
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

function ensureOnboardingDraft() {
  if (ui.onboardingDraft) return ui.onboardingDraft;
  const settings = state.settings;
  const preset = settings.preset === 'custom' ? 'adult' : settings.preset;
  ui.onboardingDraft = {
    language: settings.language,
    devices: { ...settings.devices },
    preset,
    visibleZones: preset === settings.preset ? [...settings.visibleZones] : getPresetZoneIds(preset),
    acknowledged: false,
  };
  return ui.onboardingDraft;
}

function renderOnboarding() {
  const draft = ensureOnboardingDraft();
  const presets = SELECTABLE_PRESETS;
  app.innerHTML = `
    <section class="onboarding" aria-labelledby="onb-title">
      <div class="onboarding-hero">
        <p class="kicker">${esc(t('onboarding.kicker'))}</p>
        <h1 id="onb-title">${esc(t('onboarding.title'))}</h1>
        <p class="lead">${esc(t('onboarding.intro'))}</p>
        <div class="privacy-card">
          <span class="privacy-icon" aria-hidden="true">${icon('shield', { size: 24 })}</span>
          <div>
            <h2>${esc(t('onboarding.privacyTitle'))}</h2>
            <p>${esc(t('onboarding.privacyText'))}</p>
          </div>
        </div>
      </div>

      <div class="onboarding-card card">
        <fieldset class="field">
          <legend>${esc(t('onboarding.languageLabel'))}</legend>
          <div class="segmented" role="group" aria-label="${esc(t('onboarding.languageLabel'))}">
            ${LANGUAGES.map((lang) => `<button type="button" class="seg-btn" data-action="onb-language" data-lang="${lang}" aria-pressed="${draft.language === lang}">${esc(languageName(lang))}</button>`).join('')}
          </div>
        </fieldset>

        <fieldset class="field">
          <legend>${esc(t('onboarding.devicesTitle'))}</legend>
          <p class="field-hint">${esc(t('onboarding.devicesHint'))}</p>
          <div class="device-check-grid">
            ${DEVICE_TYPES.map((type) => `
              <label class="device-check dev-${type}">
                <input type="checkbox" data-onboarding-device="${type}" ${draft.devices[type] ? 'checked' : ''}>
                <span class="device-check-body">
                  <span class="device-check-icon" aria-hidden="true">${deviceIcon(type, 24)}</span>
                  <span class="device-check-text"><strong>${esc(deviceName(type))}</strong><span>${esc(t(`deviceDesc.${type}`))}</span></span>
                  <span class="check-mark" aria-hidden="true">${icon('check', { size: 18 })}</span>
                </span>
              </label>`).join('')}
          </div>
        </fieldset>

        <fieldset class="field">
          <legend>${esc(t('onboarding.presetTitle'))}</legend>
          <div class="preset-grid">
            ${presets.map((preset) => `
              <button type="button" class="preset-card" data-action="onb-preset" data-preset="${preset}" aria-pressed="${draft.preset === preset}">
                <strong>${esc(t(`preset.${preset}`))}</strong>
                <span>${esc(t(`presetDesc.${preset}`))}</span>
              </button>`).join('')}
          </div>
          <p class="field-hint">${esc(t('presetDesc.note'))}</p>
        </fieldset>

        <div class="ack-card">
          <h2>${esc(t('onboarding.ackTitle'))}</h2>
          <p>${esc(t('onboarding.ackText'))}</p>
          <label class="check-line">
            <input type="checkbox" id="onb-ack" data-onboarding-ack ${draft.acknowledged ? 'checked' : ''}>
            <span>${esc(t('onboarding.ackCheckbox'))}</span>
          </label>
          <p class="form-error" id="onb-error" role="alert" hidden></p>
        </div>

        <button type="button" class="btn btn-primary btn-large btn-block" data-action="onb-finish">${esc(t('onboarding.start'))} ${icon('arrowRight', { size: 20 })}</button>
      </div>
    </section>`;
}

function showOnboardingError(messages) {
  const errorEl = document.getElementById('onb-error');
  if (!errorEl) return;
  errorEl.textContent = messages.join(' ');
  errorEl.hidden = messages.length === 0;
  if (messages.length > 0) {
    errorEl.scrollIntoView({ block: 'center', behavior: 'auto' });
  }
}

async function finishOnboarding() {
  const draft = ensureOnboardingDraft();
  const errors = [];
  if (!DEVICE_TYPES.some((type) => draft.devices[type])) errors.push(t('onboarding.atLeastOneDevice'));
  if (!draft.acknowledged) errors.push(t('onboarding.ackRequired'));
  if (errors.length > 0) {
    showOnboardingError(errors);
    return;
  }
  const defaults = createDefaultSettings();
  state.settings = normalizeSettings({
    ...defaults,
    language: draft.language,
    devices: { ...draft.devices },
    preset: draft.preset,
    visibleZones: [...draft.visibleZones],
    onboarded: true,
    acknowledgedAt: new Date().toISOString(),
  });
  ui.onboardingDraft = null;
  ui.view = getHashView();
  ui.focusMain = true;
  if (!location.hash) {
    try {
      history.replaceState(null, '', '#/map');
    } catch {
      location.hash = '#/map';
    }
  }
  await persistState();
  renderAll();
}

// ---------------------------------------------------------------------------
// Map view
// ---------------------------------------------------------------------------

function emptyZonesCard() {
  return `
    <section class="card empty-card">
      <span class="empty-icon" aria-hidden="true">${icon('map', { size: 34 })}</span>
      <h2>${esc(t('map.emptyZonesTitle'))}</h2>
      <p>${esc(t('map.emptyZonesText'))}</p>
      <button type="button" class="btn btn-primary" data-action="goto-settings">${esc(t('map.openSettings'))}</button>
    </section>`;
}

function renderDeviceTabs(devices, current) {
  return `
    <div class="segmented device-tabs" role="group" aria-label="${esc(t('map.deviceLabel'))}">
      ${devices.map((type) => `
        <button type="button" class="seg-btn seg-device dev-${type}" data-action="map-device" data-device="${type}" aria-pressed="${current === type}">
          ${deviceIcon(type, 19)}<span>${esc(deviceName(type))}</span>
        </button>`).join('')}
    </div>`;
}

function renderMapSideToggle() {
  const side = ui.mapSide === 'back' ? 'back' : 'front';
  return `
    <div class="segmented map-side-toggle mobile-only" role="group" aria-label="${esc(t('map.mapToggleLabel'))}">
      <button type="button" class="seg-btn" data-action="map-side" data-side="front" aria-pressed="${side === 'front'}">${esc(t('map.front'))}</button>
      <button type="button" class="seg-btn" data-action="map-side" data-side="back" aria-pressed="${side === 'back'}">${esc(t('map.back'))}</button>
    </div>`;
}

function mapFigure(view, svg, idPrefix) {
  const hiddenMobile = ui.mapSide !== view ? ' map-hidden-mobile' : '';
  const label = view === 'front' ? t('map.front') : t('map.back');
  return `
    <figure class="map-figure${hiddenMobile}" data-map-view="${view}">
      <figcaption class="map-caption">${esc(label)}</figcaption>
      <div class="map-wrap">${svg}</div>
    </figure>`;
}

function renderLogMapContent(device, visibleZones) {
  const now = safeNow();
  const built = buildLogZoneStates({
    placements: state.placements,
    deviceType: device,
    visibleZoneIds: visibleZones,
    minRestDays: state.settings.restDays[device],
    now,
  });
  const { recommended, states } = built;

  let recBody = '';
  if (recommended.length > 0) {
    recBody = `<ol class="rec-list">${recommended.map((item) => {
      const name = zoneName(item.zoneId);
      const rest = restLabel(item);
      const aria = `${t('map.rank', { rank: item.rank })}: ${name}. ${rest}. ${t('map.pickForLog')}`;
      return `<li>
        <button type="button" class="rec-card" data-action="pick-zone" data-zone-id="${item.zoneId}" aria-label="${esc(aria)}">
          <span class="rec-number" aria-hidden="true">${item.rank}</span>
          <span class="rec-body"><strong>${esc(name)}</strong><span>${esc(rest)}</span></span>
          <span class="rec-add" aria-hidden="true">${icon('plus', { size: 20 })}</span>
        </button>
      </li>`;
    }).join('')}</ol>`;
  } else {
    const hasEligible = [...states.values()].some((zoneState) => !zoneState.flagged && !zoneState.active);
    recBody = `<p class="empty-inline">${icon('info', { size: 18 })}<span>${esc(t(hasEligible ? 'map.noRecommendationsRest' : 'map.noRecommendations'))}</span></p>`;
  }

  const recPanel = `
    <section class="card rec-panel" aria-labelledby="rec-title">
      <div class="section-heading">
        <div>
          <h2 id="rec-title">${esc(t('map.recommendedTitle'))}</h2>
          <p>${esc(t('map.recommendedSubtitle'))}</p>
        </div>
        <span class="pill pill-teal">${esc(t('common.restDays', { n: state.settings.restDays[device] }))}</span>
      </div>
      ${recBody}
      <p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('safety.recommendationsNote'))} ${esc(t('safety.restDefaultsNote'))}</span></p>
    </section>`;

  const frontSvg = renderBodyMap({ view: 'front', mode: 'log', visibleZoneIds: visibleZones, states, idPrefix: 'log-front' });
  const backSvg = renderBodyMap({ view: 'back', mode: 'log', visibleZoneIds: visibleZones, states, idPrefix: 'log-back' });

  const mapBlock = `
    <section class="card map-card" aria-labelledby="map-title">
      <div class="section-heading map-heading">
        <div>
          <h2 id="map-title">${esc(t('map.title'))}</h2>
          <p>${esc(t('map.tapHint'))}</p>
        </div>
        ${renderMapSideToggle()}
      </div>
      <div class="maps-grid">
        ${mapFigure('front', frontSvg, 'log-front')}
        ${mapFigure('back', backSvg, 'log-back')}
      </div>
      ${renderLogLegend()}
    </section>`;

  const listItems = visibleZones.map((zoneId) => {
    const zoneState = states.get(zoneId);
    if (!zoneState) return '';
    const stat = zoneState.stat;
    const pills = [];
    if (zoneState.recommendedRank) pills.push(`<span class="pill pill-teal">${esc(t('map.rank', { rank: zoneState.recommendedRank }))}</span>`);
    if (zoneState.resting) pills.push(`<span class="pill pill-muted">${esc(t('map.restTag'))}</span>`);
    if (zoneState.flagged) pills.push(`<span class="pill pill-amber">! ${esc(t('map.flagTag'))}</span>`);
    if (zoneState.active) pills.push(`<span class="pill pill-active">${esc(t('map.inUseTag'))}</span>`);
    const meta = `${restLabel(stat)} · ${t('map.stateUses', { n30: stat.uses30, n90: stat.uses90 })}`;
    return `<li>
      <button type="button" class="zone-list-item" data-action="pick-zone" data-zone-id="${zoneId}">
        <span class="zone-list-main">
          <span class="zone-list-name">${esc(zoneName(zoneId))}</span>
          ${pills.length ? `<span class="pill-row">${pills.join('')}</span>` : ''}
          <span class="zone-list-meta">${esc(meta)}</span>
        </span>
        <span class="zone-list-add" aria-hidden="true">${icon('plus', { size: 20 })}</span>
      </button>
    </li>`;
  }).join('');

  const listBlock = `
    <section class="card zone-list-card" aria-labelledby="zone-list-title">
      <div class="section-heading">
        <div>
          <h2 id="zone-list-title">${esc(t('map.listTitle'))}</h2>
          <p>${esc(t('map.listHint'))}</p>
        </div>
      </div>
      <ul class="zone-list">${listItems}</ul>
    </section>`;

  return `${mapBlock}${recPanel}${listBlock}`;
}

function heatWindowLabel(days) {
  if (days === null) return t('map.windowAll');
  return t(`map.window${days}`);
}

function renderHeatmapContent(visibleZones) {
  const scopes = ['all', ...getActiveDeviceTypes()];
  if (!scopes.includes(ui.heatScope)) ui.heatScope = 'all';
  if (!HEAT_WINDOWS.includes(ui.heatWindow)) ui.heatWindow = 90;
  const scope = ui.heatScope;
  const windowDays = ui.heatWindow;
  const now = safeNow();
  const heat = computeHeatmapCounts({
    placements: state.placements,
    deviceType: scope,
    windowDays,
    now,
    visibleZoneIds: visibleZones,
  });

  const scopeLabel = scope === 'all' ? t('map.heatScopeAll') : deviceName(scope);
  const winLabel = heatWindowLabel(windowDays);

  const controls = `
    <section class="card heat-controls" aria-label="${esc(t('map.heatmapControls'))}">
      <div class="control-row">
        <span class="control-label">${esc(t('map.heatmapScope'))}</span>
        <div class="segmented segmented-wrap" role="group" aria-label="${esc(t('map.heatmapScope'))}">
          ${scopes.map((item) => `<button type="button" class="seg-btn" data-action="heat-scope" data-scope="${item}" aria-pressed="${scope === item}">${scopeLabelFor(item)}</button>`).join('')}
        </div>
      </div>
      <div class="control-row">
        <span class="control-label">${esc(t('map.heatmapWindow'))}</span>
        <div class="segmented segmented-wrap" role="group" aria-label="${esc(t('map.heatmapWindow'))}">
          ${HEAT_WINDOWS.map((days) => `<button type="button" class="seg-btn" data-action="heat-window" data-window="${days === null ? 'all' : days}" aria-pressed="${windowDays === days}">${esc(heatWindowLabel(days))}</button>`).join('')}
        </div>
      </div>
    </section>`;

  const visible = new Set(visibleZones);
  const rows = ZONES.filter((zone) => visible.has(zone.id))
    .map((zone) => ({ zoneId: zone.id, count: heat.counts.get(zone.id) || 0 }))
    .sort((a, b) => b.count - a.count || ZONES.indexOf(ZONE_BY_ID.get(a.zoneId)) - ZONES.indexOf(ZONE_BY_ID.get(b.zoneId)));

  const top = rows[0];
  const summary = heat.total === 0 || !top
    ? t('map.heatSummaryEmpty')
    : t('map.heatSummaryMost', { zone: zoneName(top.zoneId), n: top.count, total: heat.total });

  const frontSvg = renderBodyMap({ view: 'front', mode: 'heat', visibleZoneIds: visibleZones, heatCounts: heat.counts, idPrefix: 'heat-front' });
  const backSvg = renderBodyMap({ view: 'back', mode: 'heat', visibleZoneIds: visibleZones, heatCounts: heat.counts, idPrefix: 'heat-back' });

  const tableRows = rows.map((row) => `<tr><th scope="row">${esc(zoneName(row.zoneId))}</th><td class="num">${fmtInt(row.count)}</td></tr>`).join('');

  return `
    ${controls}
    <section class="card heat-panel" aria-labelledby="heat-title">
      <div class="section-heading map-heading">
        <div>
          <h2 id="heat-title">${esc(t('map.heatmapTitle'))}</h2>
          <p>${esc(summary)}</p>
        </div>
        ${renderMapSideToggle()}
      </div>
      <div class="maps-grid">
        ${mapFigure('front', frontSvg, 'heat-front')}
        ${mapFigure('back', backSvg, 'heat-back')}
      </div>
      <div class="heat-legend-wrap">
        ${renderHeatLegend()}
        <p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('map.heatNote'))}</span></p>
      </div>
    </section>
    <section class="card" aria-labelledby="heat-table-title">
      <h2 id="heat-table-title">${esc(t('map.heatTableTitle'))}</h2>
      <p class="table-context">${esc(scopeLabel)} · ${esc(winLabel)}</p>
      <div class="table-scroll" tabindex="0">
        <table class="data-table">
          <caption class="sr-only">${esc(t('map.heatTableTitle'))} — ${esc(scopeLabel)}, ${esc(winLabel)}</caption>
          <thead><tr><th scope="col">${esc(t('map.columnZone'))}</th><th scope="col" class="num">${esc(t('map.columnUses'))}</th></tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </section>`;
}

function scopeLabelFor(scope) {
  return scope === 'all' ? t('map.heatScopeAll') : deviceName(scope);
}

function renderMapView() {
  const devices = getActiveDeviceTypes();
  if (!devices.includes(ui.mapDevice)) ui.mapDevice = devices[0];
  const device = ui.mapDevice;
  const visibleZones = getVisibleZones();
  const isHeat = ui.mapMode === 'heatmap';

  let content = '';
  if (visibleZones.length === 0) {
    content = emptyZonesCard();
  } else if (isHeat) {
    content = renderHeatmapContent(visibleZones);
  } else {
    content = renderLogMapContent(device, visibleZones);
  }

  return `
    <div class="view view-map">
      <header class="view-head">
        <h1 tabindex="-1">${esc(t('map.title'))}</h1>
        <p>${esc(t('map.subtitle'))}</p>
      </header>
      <div class="segmented mode-switch" role="group" aria-label="${esc(t('map.title'))}">
        <button type="button" class="seg-btn" data-action="map-mode" data-mode="log" aria-pressed="${!isHeat}">${icon('pin', { size: 19 })}<span>${esc(t('map.modeLog'))}</span></button>
        <button type="button" class="seg-btn" data-action="map-mode" data-mode="heatmap" aria-pressed="${isHeat}">${icon('chart', { size: 19 })}<span>${esc(t('map.modeHeatmap'))}</span></button>
      </div>
      ${!isHeat && visibleZones.length > 0 ? renderDeviceTabs(devices, device) : ''}
      ${content}
    </div>`;
}

// ---------------------------------------------------------------------------
// Log view and shared placement form
// ---------------------------------------------------------------------------

function renderQuickInjectionCard() {
  const visible = getVisibleZones();
  const hasHistory = state.placements.some((p) => p && p.deviceType === 'injection');
  const target = getNextSameSideZone({
    placements: state.placements,
    deviceType: 'injection',
    visibleZoneIds: visible,
    minRestDays: state.settings.restDays.injection,
    now: safeNow(),
  });
  const hint = !hasHistory ? t('log.quickNoHistory') : (!target ? t('log.quickNoSameSide') : '');
  const label = target ? t('log.quickButtonTarget', { zone: zoneName(target.zoneId) }) : t('log.quickButtonPlain');
  return `
    <section class="card quick-card" aria-labelledby="quick-title">
      <div class="quick-head">
        <span class="quick-icon" aria-hidden="true">${icon('injection', { size: 26 })}</span>
        <div>
          <h2 id="quick-title">${esc(t('log.quickTitle'))}</h2>
          <p>${esc(t('log.quickDesc'))}</p>
        </div>
      </div>
      <button type="button" id="quick-log-btn" class="btn btn-primary btn-block btn-quick" data-action="quick-log" ${target ? '' : 'disabled'} aria-describedby="quick-hint">
        ${icon('plus', { size: 20 })}<span>${esc(label)}</span>
      </button>
      ${target && target.resting ? `<p class="field-hint">${esc(t('log.restHint'))}</p>` : ''}
      <p class="field-hint" id="quick-hint">${esc(hint || t('log.suggestionsHint'))}</p>
    </section>`;
}

function renderLogView() {
  const devices = getActiveDeviceTypes();
  const visible = getVisibleZones();
  const head = `
    <header class="view-head">
      <h1 tabindex="-1">${esc(t('log.title'))}</h1>
      <p>${esc(t('log.subtitle'))}</p>
    </header>`;

  if (visible.length === 0) {
    return `<div class="view view-log">${head}
      <section class="card empty-card">
        <span class="empty-icon" aria-hidden="true">${icon('pin', { size: 34 })}</span>
        <h2>${esc(t('log.noZonesTitle'))}</h2>
        <p>${esc(t('log.noZonesText'))}</p>
        <button type="button" class="btn btn-primary" data-action="goto-settings">${esc(t('analytics.openSettings'))}</button>
      </section>
    </div>`;
  }

  return `
    <div class="view view-log">
      ${head}
      ${devices.includes('injection') ? renderQuickInjectionCard() : ''}
      <section class="card" aria-labelledby="manual-title">
        <div class="section-heading">
          <div>
            <h2 id="manual-title">${esc(t('log.formTitle'))}</h2>
            <p>${esc(t('log.formSubtitle'))}</p>
          </div>
        </div>
        <form id="log-form" class="placement-form" data-form-mode="create" data-prefix="log" novalidate>
          ${buildPlacementFields({ prefix: 'log', mode: 'create', defaults: { deviceType: devices[0], zoneId: '', start: new Date() } })}
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-large btn-block">${icon('plus', { size: 20 })}<span>${esc(t('log.submitCreate'))}</span></button>
          </div>
        </form>
      </section>
    </div>`;
}

function buildZoneOptions({ zoneIds, device, editing, visible, ignoreId, selected = '' }) {
  const set = new Set(zoneIds);
  const stats = computeZoneStats(state.placements, { deviceType: device, now: safeNow(), ignoreId });
  const minRest = state.settings.restDays[device] || 0;
  let html = `<option value="">${esc(t('log.zoneSelectPlaceholder'))}</option>`;

  for (const area of AREAS) {
    const zones = ZONES.filter((zone) => zone.area === area && set.has(zone.id));
    if (zones.length === 0) continue;
    html += `<optgroup label="${esc(t(AREA_LABEL_KEYS[area]))}">`;
    for (const zone of zones) {
      const markers = [];
      const stat = stats.get(zone.id);
      if (editing && !visible.has(zone.id)) markers.push(t('common.hidden'));
      if (stat) {
        if (stat.flagged) markers.push(t('map.flagTag'));
        if (isWearDevice(device) && stat.active) markers.push(t('map.inUseTag'));
        else if (isResting(stat, minRest)) markers.push(t('map.restTag'));
      }
      const label = markers.length > 0 ? `${t(zone.labelKey)} — ${markers.join(', ')}` : t(zone.labelKey);
      html += `<option value="${zone.id}"${zone.id === selected ? ' selected' : ''}>${esc(label)}</option>`;
    }
    html += '</optgroup>';
  }
  return html;
}

function buildPlacementFields({ prefix, mode = 'create', record = null, defaults = {} }) {
  const editing = mode === 'edit' && Boolean(record);
  const activeTypes = getActiveDeviceTypes();
  const types = editing && !activeTypes.includes(record.deviceType) ? [...activeTypes, record.deviceType] : activeTypes;
  let deviceValue = editing ? record.deviceType : (defaults.deviceType || types[0]);
  if (!types.includes(deviceValue)) deviceValue = types[0];

  const visible = new Set(getVisibleZones());
  const visibleZones = getVisibleZones();
  const zoneIds = editing ? ALL_ZONE_IDS : visibleZones;
  const zoneValue = editing
    ? record.zoneId
    : (defaults.zoneId && visible.has(defaults.zoneId) ? defaults.zoneId : '');
  const startValue = toLocalInputValue(editing ? record.start : (defaults.start || new Date()));
  const endedEdit = editing && isWearDevice(record.deviceType) && Boolean(record.end);
  const originalActive = editing && isWearDevice(record.deviceType) && !record.end;
  const concernSet = new Set(editing ? (record.concerns || []) : []);
  const showEnd = endedEdit && deviceValue !== 'injection';
  const showActiveNote = originalActive && deviceValue !== 'injection';
  const isWearValue = deviceValue !== 'injection';
  const ignoreId = editing ? record.id : null;

  const deviceRadios = types.map((type) => `
    <div class="chip-radio dev-${type}">
      <input type="radio" id="${prefix}-dev-${type}" name="deviceType" value="${type}" ${deviceValue === type ? 'checked' : ''}>
      <label for="${prefix}-dev-${type}">${deviceIcon(type, 19)}<span>${esc(deviceName(type))}</span></label>
    </div>`).join('');

  const brandOptions = (state.settings.brands[deviceValue] || []).map((b) => `<option value="${esc(b)}"></option>`).join('');
  const adhesiveOptions = state.settings.adhesives.map((a) => `<option value="${esc(a)}"></option>`).join('');
  const prepOptions = state.settings.skinPreps.map((p) => `<option value="${esc(p)}"></option>`).join('');
  const endValue = editing && record.end ? toLocalInputValue(record.end) : '';
  const endReasonValue = editing && record.endReason ? record.endReason : '';

  return `
    <div class="form-grid">
      <fieldset class="field form-span">
        <legend>${esc(t('log.deviceLegend'))}</legend>
        <div class="chip-radios">${deviceRadios}</div>
      </fieldset>

      <div class="field form-span">
        <label for="${prefix}-zone">${esc(t('log.zoneLabel'))}</label>
        <select id="${prefix}-zone" name="zoneId" aria-describedby="${prefix}-zone-callout">
          ${buildZoneOptions({ zoneIds, device: deviceValue, editing, visible, ignoreId, selected: zoneValue })}
        </select>
        <div class="rec-chips-wrap" data-rec-wrap ${editing ? 'hidden' : ''}>
          <span class="field-label">${esc(t('log.recChipsLabel'))}</span>
          <div class="rec-chips" data-rec-chips></div>
          <p class="field-hint">${esc(t('log.recChipsHint'))}</p>
        </div>
        <div class="zone-callout" id="${prefix}-zone-callout" data-zone-callout role="status" aria-live="polite" hidden></div>
      </div>

      <div class="field">
        <label for="${prefix}-start">${esc(t('log.startLabel'))}</label>
        <input type="datetime-local" id="${prefix}-start" name="start" value="${esc(startValue)}" autocomplete="off">
        <p class="field-hint" data-start-hint hidden></p>
      </div>

      <div class="field">
        <label for="${prefix}-brand" data-brand-label>${esc(t(`deviceBrand.${deviceValue}`))}</label>
        <input type="text" id="${prefix}-brand" name="brand" list="${prefix}-brand-list" maxlength="${LIMITS.maxTextLength}" autocomplete="off" placeholder="${esc(t('log.brandPlaceholder'))}">
        <datalist id="${prefix}-brand-list">${brandOptions}</datalist>
      </div>

      <div class="field" data-show-for="wear" ${isWearValue ? '' : 'hidden'}>
        <label for="${prefix}-adhesive">${esc(t('log.adhesiveLabel'))}</label>
        <input type="text" id="${prefix}-adhesive" name="adhesive" list="${prefix}-adhesive-list" maxlength="${LIMITS.maxTextLength}" autocomplete="off" placeholder="${esc(t('log.adhesivePlaceholder'))}" value="${esc(editing ? record.adhesive : '')}">
        <datalist id="${prefix}-adhesive-list">${adhesiveOptions}</datalist>
      </div>

      <div class="field" data-show-for="wear" ${isWearValue ? '' : 'hidden'}>
        <label for="${prefix}-prep">${esc(t('log.prepLabel'))}</label>
        <input type="text" id="${prefix}-prep" name="skinPrep" list="${prefix}-prep-list" maxlength="${LIMITS.maxTextLength}" autocomplete="off" placeholder="${esc(t('log.prepPlaceholder'))}" value="${esc(editing ? record.skinPrep : '')}">
        <datalist id="${prefix}-prep-list">${prepOptions}</datalist>
      </div>

      <div class="field" data-show-for="injection" ${deviceValue === 'injection' ? '' : 'hidden'}>
        <label for="${prefix}-needle">${esc(t('log.needleLabel'))}</label>
        <input type="text" id="${prefix}-needle" name="needleLength" inputmode="decimal" maxlength="6" autocomplete="off" placeholder="${esc(t('log.needlePlaceholder'))}" value="${editing && record.needleLength !== null && record.needleLength !== undefined ? esc(record.needleLength) : ''}">
      </div>

      <div class="field form-span" data-end-fields ${showEnd ? '' : 'hidden'}>
        <div class="form-grid form-grid-tight">
          <div class="field">
            <label for="${prefix}-end">${esc(t('log.endLabel'))}</label>
            <input type="datetime-local" id="${prefix}-end" name="end" value="${esc(endValue)}" autocomplete="off">
          </div>
          <div class="field">
            <label for="${prefix}-end-reason">${esc(t('log.endReasonLabel'))}</label>
            <select id="${prefix}-end-reason" name="endReason">
              <option value="">${esc(t('log.endReasonPlaceholder'))}</option>
              ${END_REASONS.map((reason) => `<option value="${reason}"${endReasonValue === reason ? ' selected' : ''}>${esc(t(`endReason.${reason}`))}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>

      <p class="inline-note form-span" data-active-edit-note ${showActiveNote ? '' : 'hidden'}>${icon('info', { size: 16 })}<span>${esc(t('log.activeEditNote'))}</span></p>

      <div class="field form-span">
        <label for="${prefix}-notes">${esc(t('log.notesLabel'))} <span class="optional">(${esc(t('common.optional'))})</span></label>
        <textarea id="${prefix}-notes" name="notes" rows="2" maxlength="${LIMITS.maxNotesLength}" placeholder="${esc(t('log.notesPlaceholder'))}">${esc(editing ? record.notes : '')}</textarea>
      </div>

      <fieldset class="field form-span concerns-field">
        <legend>${esc(t('log.concernsLabel'))} <span class="optional">(${esc(t('common.optional'))})</span></legend>
        <p class="field-hint">${esc(t('log.concernsHint'))}</p>
        <div class="check-chips">
          ${CONCERNS.map((concern) => `<label class="check-chip"><input type="checkbox" name="concerns" value="${concern}" ${concernSet.has(concern) ? 'checked' : ''}><span>${esc(t(`concern.${concern}`))}</span></label>`).join('')}
        </div>
        ${editing && (record.concerns || []).length > 0 ? `
          <label class="check-line resolved-line">
            <input type="checkbox" name="concernsResolved" ${record.concernsResolved ? 'checked' : ''}>
            <span>${esc(t('log.markResolved'))}</span>
          </label>
          <p class="field-hint">${esc(t('log.resolvedHint'))}</p>` : ''}
        <p class="safety-note safety-note-small">${icon('info', { size: 15 })}<span>${esc(t('safety.concernsNote'))}</span></p>
      </fieldset>
    </div>
    <p class="form-error" data-form-error role="alert" hidden></p>`;
}

function getSelectedDevice(form) {
  const checked = form.querySelector('input[name="deviceType"]:checked');
  if (checked) return checked.value;
  return getActiveDeviceTypes()[0] || 'injection';
}

function getFormIgnoreId(form) {
  return form.dataset.formMode === 'edit' && form.dataset.recordId ? form.dataset.recordId : null;
}

function refreshFormDynamics(form) {
  if (!form) return;
  const prefix = form.dataset.prefix || 'dlg';
  const editing = form.dataset.formMode === 'edit';
  const ignoreId = getFormIgnoreId(form);
  const device = getSelectedDevice(form);
  const isWear = device !== 'injection';
  const visible = new Set(getVisibleZones());

  const zoneSelect = form.querySelector('select[name="zoneId"]');
  if (zoneSelect) {
    const current = zoneSelect.value;
    const zoneIds = editing ? ALL_ZONE_IDS : getVisibleZones();
    zoneSelect.innerHTML = buildZoneOptions({ zoneIds, device, editing, visible, ignoreId, selected: current });
    zoneSelect.value = current;
    if (zoneSelect.value !== current) zoneSelect.value = '';
  }

  form.querySelectorAll('[data-show-for]').forEach((section) => {
    const token = section.dataset.showFor;
    section.hidden = token === 'injection' ? isWear : token === 'wear' ? !isWear : false;
  });

  const endedEdit = form.dataset.editEnded === 'true';
  const endFields = form.querySelector('[data-end-fields]');
  if (endFields) endFields.hidden = !(editing && endedEdit && isWear);
  const activeNote = form.querySelector('[data-active-edit-note]');
  if (activeNote) activeNote.hidden = !(editing && form.dataset.originalActive === 'true' && isWear);

  const brandLabel = form.querySelector('[data-brand-label]');
  if (brandLabel) brandLabel.textContent = t(`deviceBrand.${device}`);
  const brandList = form.querySelector(`#${prefix}-brand-list`);
  if (brandList) {
    const options = (state.settings.brands[device] || []).map((b) => `<option value="${esc(b)}"></option>`).join('');
    brandList.innerHTML = options;
  }

  const recWrap = form.querySelector('[data-rec-wrap]');
  const recChips = form.querySelector('[data-rec-chips]');
  if (recWrap && recChips) {
    if (!editing) {
      const recs = rankRestedZones({
        placements: state.placements,
        deviceType: device,
        visibleZoneIds: getVisibleZones(),
        minRestDays: state.settings.restDays[device],
        now: safeNow(),
      });
      recWrap.hidden = false;
      recChips.innerHTML = recs.length > 0
        ? recs.map((item) => `<button type="button" class="rec-chip" data-action="pick-rec" data-zone-id="${item.zoneId}" aria-label="${esc(`${t('map.rank', { rank: item.rank })}: ${zoneName(item.zoneId)}. ${restLabel(item)}`)}"><span class="rec-chip-num" aria-hidden="true">${item.rank}</span><span>${esc(zoneName(item.zoneId))}</span></button>`).join('')
        : `<span class="muted-inline">${esc(t('map.noRecommendations'))}</span>`;
    } else {
      recWrap.hidden = true;
      recChips.innerHTML = '';
    }
  }

  updateZoneCallout(form);
  updateStartHint(form);
}

function updateZoneCallout(form) {
  const callout = form.querySelector('[data-zone-callout]');
  if (!callout) return;
  const zoneSelect = form.querySelector('select[name="zoneId"]');
  const zoneId = zoneSelect ? zoneSelect.value : '';
  const device = getSelectedDevice(form);
  if (!zoneId || !isZoneId(zoneId)) {
    callout.hidden = true;
    callout.innerHTML = '';
    return;
  }
  form.querySelectorAll('.rec-chip').forEach((chip) => chip.classList.toggle('is-selected', chip.dataset.zoneId === zoneId));
  const ignoreId = getFormIgnoreId(form);
  const stat = computeZoneStats(state.placements, { deviceType: device, now: safeNow(), ignoreId }).get(zoneId);
  const lines = [];
  if (stat && stat.flagged) lines.push({ tone: 'flag', iconName: 'flag', text: t('safety.flaggedMessage') });
  if (stat && isResting(stat, state.settings.restDays[device])) lines.push({ tone: 'info', iconName: 'clock', text: t('log.restHint') });
  if (isWearDevice(device) && stat && stat.active) lines.push({ tone: 'info', iconName: 'info', text: t('log.activeHint') });
  if (form.dataset.formMode === 'edit' && !getVisibleZones().includes(zoneId)) lines.push({ tone: 'info', iconName: 'eye', text: t('log.hiddenZoneHint') });
  if (lines.length === 0) {
    callout.hidden = true;
    callout.innerHTML = '';
    return;
  }
  callout.innerHTML = lines.map((line) => `<p class="inline-alert inline-alert-${line.tone}">${icon(line.iconName, { size: 16 })}<span>${esc(line.text)}</span></p>`).join('');
  callout.hidden = false;
}

function updateStartHint(form) {
  const input = form.querySelector('input[name="start"]');
  const hint = form.querySelector('[data-start-hint]');
  if (!input || !hint) return;
  const date = fromLocalInputValue(input.value);
  const show = Boolean(date && date.getTime() > safeNow() + 5 * 60 * 1000);
  hint.textContent = show ? t('log.futureStart') : '';
  hint.hidden = !show;
}

function onPlacementFormChange(form, target) {
  if (!form || !form.classList.contains('placement-form') || !target) return;
  if (target.name === 'deviceType') refreshFormDynamics(form);
  else if (target.name === 'zoneId') updateZoneCallout(form);
  else if (target.name === 'start') updateStartHint(form);
}

function showFormError(form, message) {
  const el = form.querySelector('[data-form-error]');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  try {
    el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  } catch {
    // Ignore scroll errors.
  }
}

function showDialogError(form, message) {
  showFormError(form, message);
  return false;
}

function clearFormError(form) {
  const el = form.querySelector('[data-form-error]');
  if (el) {
    el.hidden = true;
    el.textContent = '';
  }
}

function readPlacementForm(form) {
  const editing = form.dataset.formMode === 'edit';
  const fd = new FormData(form);
  const deviceType = String(fd.get('deviceType') || '');
  const allowedTypes = getActiveDeviceTypes();
  const original = editing ? state.placements.find((p) => p.id === form.dataset.recordId) : null;
  if (!DEVICE_TYPES.includes(deviceType) || (!allowedTypes.includes(deviceType) && !(original && original.deviceType === deviceType))) {
    return { error: t('errors.actionFailed') };
  }

  const zoneId = String(fd.get('zoneId') || '');
  if (!isZoneId(zoneId)) return { error: t('log.zoneRequired') };
  if (!editing && !getVisibleZones().includes(zoneId)) return { error: t('log.zoneRequired') };

  const startDate = fromLocalInputValue(String(fd.get('start') || ''));
  if (!startDate) return { error: t('log.startRequired') };

  const concerns = fd.getAll('concerns').filter((c) => CONCERNS.includes(c));
  const brand = String(fd.get('brand') || '').trim();
  const adhesive = String(fd.get('adhesive') || '').trim();
  const skinPrep = String(fd.get('skinPrep') || '').trim();
  const notes = String(fd.get('notes') || '').trim();
  if (brand.length > LIMITS.maxTextLength || adhesive.length > LIMITS.maxTextLength || skinPrep.length > LIMITS.maxTextLength || notes.length > LIMITS.maxNotesLength) {
    return { error: t('errors.actionFailed') };
  }

  let needleLength = null;
  if (deviceType === 'injection') {
    const rawNeedle = String(fd.get('needleLength') || '').trim().replace(',', '.');
    if (rawNeedle) {
      const num = Number(rawNeedle);
      if (!Number.isFinite(num) || num <= 0 || num > 20) return { error: t('log.needleInvalid') };
      needleLength = roundNumber(num, 2);
    }
  }

  let hasEnd = false;
  let endIso = null;
  let endReason = null;
  const endFields = form.querySelector('[data-end-fields]');
  if (editing && endFields && !endFields.hidden) {
    const endDate = fromLocalInputValue(String(fd.get('end') || ''));
    const reasonValue = String(fd.get('endReason') || '');
    if (!endDate) return { error: t('log.endRequired') };
    if (endDate.getTime() < startDate.getTime()) return { error: t('log.endInvalid') };
    if (!END_REASONS.includes(reasonValue)) return { error: t('log.endReasonRequired') };
    hasEnd = true;
    endIso = endDate.toISOString();
    endReason = reasonValue;
  }

  return {
    deviceType,
    zoneId,
    startDate,
    startIso: startDate.toISOString(),
    brand,
    adhesive,
    skinPrep,
    notes,
    needleLength,
    concerns,
    concernsResolved: fd.has('concernsResolved'),
    hasEnd,
    endIso,
    endReason,
  };
}

async function handlePlacementSubmit(form, { mode = 'create', recordId = null } = {}) {
  clearFormError(form);
  const data = readPlacementForm(form);
  if (data.error) {
    showFormError(form, data.error);
    return false;
  }
  const editing = mode === 'edit';
  const existing = editing ? state.placements.find((p) => p.id === recordId) : null;
  if (editing && !existing) {
    showToast(t('errors.actionFailed'));
    return true;
  }

  const isWear = isWearDevice(data.deviceType);
  let concernsResolved = false;
  if (editing) {
    const oldConcerns = Array.isArray(existing.concerns) ? existing.concerns : [];
    const hasNewConcern = data.concerns.some((c) => !oldConcerns.includes(c));
    if (data.concerns.length === 0 || hasNewConcern) concernsResolved = false;
    else concernsResolved = data.concernsResolved;
  }

  const common = {
    ...(editing ? existing : {}),
    id: editing ? existing.id : uid('p'),
    deviceType: data.deviceType,
    zoneId: data.zoneId,
    start: data.startIso,
    brand: data.brand,
    notes: data.notes,
    concerns: data.concerns,
    concernsResolved,
    isDemo: editing ? Boolean(existing.isDemo) : false,
  };
  const record = isWear
    ? {
        ...common,
        end: editing && data.hasEnd ? data.endIso : null,
        endReason: editing && data.hasEnd ? data.endReason : null,
        adhesive: data.adhesive,
        skinPrep: data.skinPrep,
        needleLength: null,
      }
    : {
        ...common,
        end: data.startIso,
        endReason: 'completed',
        adhesive: '',
        skinPrep: '',
        needleLength: data.needleLength,
      };

  if (editing) {
    const index = state.placements.findIndex((p) => p.id === recordId);
    if (index >= 0) state.placements.splice(index, 1, record);
  } else {
    if (state.placements.length >= LIMITS.maxPlacements) {
      showFormError(form, t('errors.actionFailed'));
      return false;
    }
    state.placements.push(record);
  }

  let nextSettings = state.settings;
  if (data.brand) nextSettings = rememberSuggestion(nextSettings, { deviceType: data.deviceType, field: 'brand', value: data.brand });
  if (isWear && data.adhesive) nextSettings = rememberSuggestion(nextSettings, { deviceType: data.deviceType, field: 'adhesive', value: data.adhesive });
  if (isWear && data.skinPrep) nextSettings = rememberSuggestion(nextSettings, { deviceType: data.deviceType, field: 'skinPrep', value: data.skinPrep });
  state.settings = nextSettings;

  await persistState();
  const hasConcern = data.concerns.length > 0;
  if (editing) showToast(t(hasConcern ? 'log.updatedWithConcern' : 'log.updated'));
  else showToast(t(hasConcern ? 'log.savedWithConcern' : 'log.saved'));

  if (editing || form.closest('dialog')) renderAll();
  else go('map');
  return true;
}

function openLogDialog({ zoneId = null, deviceType = null } = {}) {
  const visible = getVisibleZones();
  if (visible.length === 0) {
    showToast(t('log.noZonesText'));
    return;
  }
  const devices = getActiveDeviceTypes();
  let device = devices.includes(deviceType) ? deviceType : (devices.includes(ui.mapDevice) ? ui.mapDevice : devices[0]);
  if (!devices.includes(device)) device = devices[0];
  const initialZone = zoneId && visible.includes(zoneId) ? zoneId : '';
  openDialog({
    title: t('log.formTitle'),
    body: buildPlacementFields({ prefix: 'dlg', mode: 'create', defaults: { deviceType: device, zoneId: initialZone, start: new Date() } }),
    submitLabel: t('log.submitCreate'),
    onSubmit: (form) => handlePlacementSubmit(form, { mode: 'create' }),
    size: 'wide',
  });
  const form = dialogEl.querySelector('#dialog-form');
  if (form) {
    form.classList.add('placement-form');
    form.dataset.formMode = 'create';
    form.dataset.prefix = 'dlg';
    refreshFormDynamics(form);
  }
}

function openEditDialog(recordId) {
  const record = state.placements.find((p) => p.id === recordId);
  if (!record) {
    showToast(t('errors.actionFailed'));
    return;
  }
  const ended = isWearDevice(record.deviceType) && Boolean(record.end);
  const active = isWearDevice(record.deviceType) && !record.end;
  openDialog({
    title: t('dialog.editTitle'),
    body: buildPlacementFields({ prefix: 'edit', mode: 'edit', record }),
    submitLabel: t('log.submitEdit'),
    onSubmit: (form) => handlePlacementSubmit(form, { mode: 'edit', recordId: record.id }),
    size: 'wide',
  });
  const form = dialogEl.querySelector('#dialog-form');
  if (form) {
    form.classList.add('placement-form');
    form.dataset.formMode = 'edit';
    form.dataset.prefix = 'edit';
    form.dataset.recordId = record.id;
    form.dataset.editEnded = ended ? 'true' : 'false';
    form.dataset.originalActive = active ? 'true' : 'false';
    refreshFormDynamics(form);
  }
}

function openEndDialog(recordId) {
  const record = state.placements.find((p) => p.id === recordId);
  if (!record || record.end || !isWearDevice(record.deviceType)) {
    showToast(t('errors.actionFailed'));
    return;
  }
  const startMs = toMs(record.start);
  const now = new Date();
  const defaultEnd = new Date(Math.max(now.getTime(), Number.isFinite(startMs) ? startMs : now.getTime()));
  const concernSet = new Set(record.concerns || []);
  const body = `
    <div class="dialog-summary">
      ${deviceChip(record.deviceType)}
      <strong>${esc(zoneName(record.zoneId))}</strong>
      <span>${esc(t('worn.startedAt', { date: formatDateTime(record.start) }))}</span>
    </div>
    <div class="field">
      <label for="end-at">${esc(t('worn.endAt'))}</label>
      <input type="datetime-local" id="end-at" name="end" value="${esc(toLocalInputValue(defaultEnd))}" autocomplete="off">
    </div>
    <fieldset class="field">
      <legend>${esc(t('worn.reasonTitle'))}</legend>
      <div class="reason-list">
        ${END_REASONS.map((reason) => `<label class="reason-option"><input type="radio" name="endReason" value="${reason}"><span class="radio-mark" aria-hidden="true"></span><span>${esc(t(`endReason.${reason}`))}</span></label>`).join('')}
      </div>
    </fieldset>
    <fieldset class="field">
      <legend>${esc(t('worn.notesAtEnd'))} <span class="optional">(${esc(t('common.optional'))})</span></legend>
      <div class="check-chips">
        ${CONCERNS.map((concern) => `<label class="check-chip"><input type="checkbox" name="concerns" value="${concern}" ${concernSet.has(concern) ? 'checked' : ''}><span>${esc(t(`concern.${concern}`))}</span></label>`).join('')}
      </div>
      <p class="safety-note safety-note-small">${icon('info', { size: 15 })}<span>${esc(t('safety.concernsNote'))}</span></p>
    </fieldset>
    <p class="form-error" data-form-error role="alert" hidden></p>`;

  openDialog({
    title: t('worn.endDialogTitle'),
    body,
    submitLabel: t('worn.endSubmit'),
    onSubmit: async (form) => {
      const fd = new FormData(form);
      const endDate = fromLocalInputValue(String(fd.get('end') || ''));
      const reasonValue = String(fd.get('endReason') || '');
      if (!endDate) return showDialogError(form, t('log.endRequired'));
      if (Number.isFinite(startMs) && endDate.getTime() < startMs) return showDialogError(form, t('log.endInvalid'));
      if (!END_REASONS.includes(reasonValue)) return showDialogError(form, t('log.endReasonRequired'));
      const concerns = fd.getAll('concerns').filter((c) => CONCERNS.includes(c));
      const oldConcerns = Array.isArray(record.concerns) ? record.concerns : [];
      const unchanged = concerns.length > 0 && concerns.every((c) => oldConcerns.includes(c));
      record.end = endDate.toISOString();
      record.endReason = reasonValue;
      record.concerns = concerns;
      record.concernsResolved = unchanged ? Boolean(record.concernsResolved) : false;
      await persistState();
      renderAll();
      showToast(t(concerns.length > 0 ? 'worn.endedWithConcern' : 'worn.ended'));
      return true;
    },
  });
}

function openDeleteDialog(recordId) {
  const record = state.placements.find((p) => p.id === recordId);
  if (!record) {
    showToast(t('errors.actionFailed'));
    return;
  }
  const body = `
    <div class="confirm-box">
      <span class="confirm-icon" aria-hidden="true">${icon('trash', { size: 26 })}</span>
      <p>${esc(t('dialog.deleteBody', { device: deviceName(record.deviceType), zone: zoneName(record.zoneId), date: formatDateTime(record.start) }))}</p>
    </div>`;
  openDialog({
    title: t('dialog.deleteTitle'),
    body,
    submitLabel: t('dialog.deleteConfirm'),
    danger: true,
    initialFocus: 'cancel',
    onSubmit: async () => {
      state.placements = state.placements.filter((p) => p.id !== recordId);
      await persistState();
      renderAll();
      showToast(t('dialog.deleted'));
      return true;
    },
  });
}

async function quickLogInjection() {
  const visible = getVisibleZones();
  const target = getNextSameSideZone({
    placements: state.placements,
    deviceType: 'injection',
    visibleZoneIds: visible,
    minRestDays: state.settings.restDays.injection,
    now: safeNow(),
  });
  if (!target) {
    showToast(t('log.quickNoSameSide'));
    return;
  }
  const previous = state.placements
    .filter((p) => p && p.deviceType === 'injection' && Number.isFinite(toMs(p.start)))
    .sort((a, b) => toMs(b.start) - toMs(a.start))[0];
  const now = new Date();
  const iso = now.toISOString();
  const record = {
    id: uid('p'),
    deviceType: 'injection',
    zoneId: target.zoneId,
    start: iso,
    end: iso,
    endReason: 'completed',
    brand: previous ? previous.brand || '' : '',
    adhesive: '',
    skinPrep: '',
    notes: '',
    needleLength: previous && previous.needleLength !== null && previous.needleLength !== undefined ? previous.needleLength : null,
    concerns: [],
    concernsResolved: false,
    isDemo: false,
  };
  state.placements.push(record);
  await persistState();
  ui.focusMain = true;
  renderAll({ preserveFocus: '#quick-log-btn:not([disabled])' });
  showToast(t('log.quickDone', { zone: zoneName(target.zoneId) }), {
    actionLabel: t('log.quickUndo'),
    duration: 7000,
    onAction: async () => {
      state.placements = state.placements.filter((p) => p.id !== record.id);
      await persistState();
      ui.focusMain = true;
      renderAll();
      showToast(t('log.quickUndone'));
    },
  });
}

// ---------------------------------------------------------------------------
// Worn view
// ---------------------------------------------------------------------------

function nominalFor(type) {
  return Math.max(1, Number(state.settings.wearDays[type]) || 1);
}

function activeCardMarkup(p, now) {
  const nominal = nominalFor(p.deviceType);
  const info = getDayInfo(p, nominal, now);
  const details = [p.brand, p.adhesive].filter(Boolean);
  return `
    <li>
      <article class="active-card dev-border-${p.deviceType}${info.overdue ? ' is-overdue' : ''}" data-active-id="${esc(p.id)}" data-start="${esc(p.start)}" data-nominal="${nominal}" data-device="${p.deviceType}">
        <header class="active-top">
          ${deviceChip(p.deviceType)}
          <span class="overdue-badge" data-overdue ${info.overdue ? '' : 'hidden'}>${icon('alert', { size: 15 })}<span>${esc(t('worn.overdue'))}</span></span>
        </header>
        <h3 class="active-zone">${esc(zoneName(p.zoneId))}</h3>
        <p class="active-meta">${esc(details.length > 0 ? details.join(' · ') : t('worn.noBrand'))}</p>
        <p class="active-started">${esc(t('worn.startedAt', { date: formatDateTime(p.start) }))}</p>
        ${info.startsLater ? `<p class="field-hint">${esc(t('worn.startsLater'))}</p>` : ''}
        <div class="wear-line">
          <strong data-day-label>${esc(t('worn.dayOf', { day: info.dayNumber, total: nominal }))}</strong>
          <span>${esc(t('worn.nominalNote', { days: nominal }))}</span>
        </div>
        <progress class="wear-progress" data-wear-progress value="${clamp(info.progress * nominal, 0, nominal).toFixed(2)}" max="${nominal}" aria-hidden="true"></progress>
        ${p.isDemo ? `<span class="pill pill-demo">${esc(t('common.demoTag'))}</span>` : ''}
        <div class="card-actions">
          <button type="button" class="btn btn-primary" data-action="end-placement" data-id="${esc(p.id)}">${icon('check', { size: 18 })}<span>${esc(t('worn.endButton'))}</span></button>
          <button type="button" class="btn btn-secondary" data-action="edit-placement" data-id="${esc(p.id)}">${icon('edit', { size: 18 })}<span>${esc(t('worn.editButton'))}</span></button>
        </div>
      </article>
    </li>`;
}

function historyStatus(p, now) {
  if (p.deviceType === 'injection') return t('worn.injectionLogged');
  const nominal = nominalFor(p.deviceType);
  if (!p.end) {
    const info = getDayInfo(p, nominal, now);
    return `${t('worn.stillWorn')} · ${t('worn.dayOfShort', { day: info.dayNumber, total: nominal })}`;
  }
  const wear = actualWearDays(p);
  const wearText = wear === null ? '–' : fmtNum(wear, 1);
  return `${t('worn.wearDays', { days: wearText })} · ${t(`endReasonShort.${p.endReason || 'completed'}`)}`;
}

function historyCardMarkup(p, now) {
  const details = p.deviceType === 'injection'
    ? [p.brand, p.needleLength !== null && p.needleLength !== undefined ? `${fmtNum(p.needleLength, 2)} mm` : ''].filter(Boolean)
    : [p.brand, p.adhesive, p.skinPrep].filter(Boolean);
  const concerns = Array.isArray(p.concerns) ? p.concerns : [];
  const unresolved = concerns.length > 0 && !p.concernsResolved;
  const concernPills = concerns.map((c) => `<span class="pill pill-concern">${icon('flag', { size: 12 })}<span>${esc(t(`concernShort.${c}`))}</span></span>`).join('');
  const concernBlock = concerns.length > 0
    ? `<div class="concern-block${unresolved ? ' is-unresolved' : ''}">
        <div class="pill-row">${concernPills}</div>
        <p class="concern-note">${esc(t(unresolved ? 'worn.concernNotedUnresolved' : 'worn.concernResolved'))}</p>
        ${unresolved ? `<p class="safety-inline">${icon('info', { size: 15 })}<span>${esc(t('safety.flaggedMessage'))}</span></p>` : ''}
      </div>`
    : '';
  const contextLabel = `${zoneName(p.zoneId)} · ${formatDateTime(p.start)}`;
  return `
    <li>
      <article class="history-card dev-border-${p.deviceType}">
        <div class="history-main">
          <div class="history-top">
            ${deviceChip(p.deviceType, { small: true })}
            <time class="history-date" datetime="${esc(p.start)}">${esc(formatDateTime(p.start))}</time>
            ${p.isDemo ? `<span class="pill pill-demo">${esc(t('common.demoTag'))}</span>` : ''}
          </div>
          <h3 class="history-zone">${esc(zoneName(p.zoneId))}</h3>
          <p class="history-status">${esc(historyStatus(p, now))}</p>
          ${details.length > 0 ? `<p class="history-meta">${esc(details.join(' · '))}</p>` : ''}
          ${concernBlock}
          ${p.notes ? `<p class="history-notes">${esc(p.notes)}</p>` : ''}
        </div>
        <div class="history-actions">
          <button type="button" class="btn btn-small btn-secondary" data-action="edit-placement" data-id="${esc(p.id)}" aria-label="${esc(`${t('common.edit')}: ${contextLabel}`)}">${icon('edit', { size: 16 })}<span>${esc(t('common.edit'))}</span></button>
          <button type="button" class="btn btn-small btn-danger-ghost" data-action="delete-placement" data-id="${esc(p.id)}" aria-label="${esc(`${t('common.delete')}: ${contextLabel}`)}">${icon('trash', { size: 16 })}<span>${esc(t('common.delete'))}</span></button>
        </div>
      </article>
    </li>`;
}

function renderWornView() {
  const now = safeNow();
  const active = sortByStartDesc(getActivePlacements(state.placements));
  const history = sortByStartDesc(state.placements);
  const shown = history.slice(0, ui.historyLimit);

  const activeBlock = active.length > 0
    ? `<ul class="active-list">${active.map((p) => activeCardMarkup(p, now)).join('')}</ul>`
    : `<section class="card empty-card">
        <span class="empty-icon" aria-hidden="true">${icon('clock', { size: 34 })}</span>
        <h2>${esc(t('worn.emptyTitle'))}</h2>
        <p>${esc(t('worn.emptyText'))}</p>
        <a class="btn btn-primary" href="#/log">${icon('plus', { size: 18 })}<span>${esc(t('worn.goLog'))}</span></a>
      </section>`;

  const historyBlock = history.length > 0
    ? `<ul class="history-list">${shown.map((p) => historyCardMarkup(p, now)).join('')}</ul>
       ${history.length > ui.historyLimit ? `<div class="show-more-wrap"><button type="button" class="btn btn-secondary" data-action="history-more">${esc(t('worn.showMore'))}</button><p class="field-hint">${esc(t('worn.showingCount', { shown: shown.length, total: history.length }))}</p></div>` : ''}`
    : `<section class="card empty-card empty-card-small">
        <h2>${esc(t('worn.emptyHistory'))}</h2>
      </section>`;

  return `
    <div class="view view-worn">
      <header class="view-head">
        <h1 tabindex="-1">${esc(t('worn.title'))}</h1>
        <p>${esc(t('worn.subtitle'))}</p>
      </header>
      <section aria-labelledby="worn-active-title">
        <div class="section-heading">
          <h2 id="worn-active-title" class="sr-only">${esc(t('worn.title'))}</h2>
          ${active.length > 0 ? `<span class="pill pill-teal">${esc(t('worn.activeCount', { n: active.length }))}</span>` : ''}
        </div>
        ${activeBlock}
      </section>
      <section class="history-section" aria-labelledby="history-title">
        <div class="section-heading">
          <div>
            <h2 id="history-title">${esc(t('worn.historyTitle'))}</h2>
            <p>${esc(t('worn.historySubtitle'))}</p>
          </div>
        </div>
        ${historyBlock}
      </section>
    </div>`;
}

function updateLiveCounters() {
  if (ui.view !== 'worn') return;
  const now = safeNow();
  app.querySelectorAll('[data-active-id]').forEach((card) => {
    const id = card.getAttribute('data-active-id');
    const p = state.placements.find((item) => item.id === id);
    if (!p || p.end) return;
    const nominal = Math.max(1, Number(card.getAttribute('data-nominal')) || 1);
    const info = getDayInfo(p, nominal, now);
    const dayLabel = card.querySelector('[data-day-label]');
    if (dayLabel) dayLabel.textContent = t('worn.dayOf', { day: info.dayNumber, total: nominal });
    const progress = card.querySelector('[data-wear-progress]');
    if (progress) progress.value = clamp(info.progress * nominal, 0, nominal);
    const badge = card.querySelector('[data-overdue]');
    if (badge) badge.hidden = !info.overdue;
    card.classList.toggle('is-overdue', info.overdue);
  });
}

// ---------------------------------------------------------------------------
// Analytics view
// ---------------------------------------------------------------------------

const ANALYTICS_TAB_KEYS = {
  questions: 'analytics.tabQuestions',
  sites: 'analytics.tabSites',
  adhesives: 'analytics.tabAdhesives',
  seasons: 'analytics.tabSeasons',
  skin: 'analytics.tabSkin',
  balance: 'analytics.tabBalance',
};

function getWearContext() {
  const available = getWearDevicesInUse();
  const ctx = available.includes(ui.analyticsDevice) ? ui.analyticsDevice : (available[0] || null);
  return { available, ctx };
}

function emptyAnalyticsCard(title, text) {
  return `
    <div class="card empty-card">
      <span class="empty-icon" aria-hidden="true">${icon('chart', { size: 32 })}</span>
      <h3>${esc(title)}</h3>
      <p>${esc(text)}</p>
    </div>`;
}

function emptyInlineCard(title, text) {
  return `
    <div class="empty-inline-card">
      <span class="empty-inline-icon" aria-hidden="true">${icon('chart', { size: 24 })}</span>
      <div><h4>${esc(title)}</h4><p>${esc(text)}</p></div>
    </div>`;
}

function chartFigureHtml(title, svg, summary) {
  return `
    <figure class="chart-figure">
      <figcaption><h3>${esc(title)}</h3></figcaption>
      <div class="chart-scroll" tabindex="0">${svg}</div>
      <p class="chart-summary">${esc(summary)}</p>
    </figure>`;
}

function renderDataTabIntro(titleKey, descKey) {
  return `<div class="analytics-intro"><h2>${esc(t(titleKey))}</h2><p>${esc(t(descKey))}</p></div>`;
}

function renderNoWearCard() {
  return `
    <div class="card empty-card">
      <span class="empty-icon" aria-hidden="true">${icon('sensor', { size: 34 })}</span>
      <h3>${esc(t('analytics.noWearDeviceTitle'))}</h3>
      <p>${esc(t('analytics.noWearDeviceText'))}</p>
      <button type="button" class="btn btn-primary" data-action="goto-settings">${esc(t('analytics.openSettings'))}</button>
    </div>`;
}

function renderContextBlock(available, ctx) {
  if (!ctx) return '';
  const buttons = available.length > 1
    ? `<div class="segmented segmented-wrap" role="group" aria-label="${esc(t('analytics.contextLabel'))}">
        ${available.map((type) => `<button type="button" class="seg-btn seg-device dev-${type}" data-action="analytics-device" data-device="${type}" aria-pressed="${ctx === type}">${deviceIcon(type, 19)}<span>${esc(deviceName(type))}</span></button>`).join('')}
      </div>`
    : `<div>${deviceChip(ctx)}</div>`;
  return `
    <div class="context-block">
      <div class="context-row"><span class="control-label">${esc(t('analytics.contextLabel'))}</span>${buttons}</div>
      <p class="field-hint">${esc(t('analytics.contextHint'))}</p>
    </div>`;
}

function renderAnalyticsTabs(active) {
  return `
    <div class="tab-list" role="tablist" aria-label="${esc(t('analytics.tabsLabel'))}">
      ${ANALYTICS_TABS.map((tab) => `<button type="button" class="tab-btn" role="tab" id="atab-${tab}" aria-selected="${active === tab}" aria-controls="apanel" tabindex="${active === tab ? '0' : '-1'}" data-action="analytics-tab" data-tab="${tab}">${esc(t(ANALYTICS_TAB_KEYS[tab]))}</button>`).join('')}
    </div>`;
}

function renderAnalyticsQuestions() {
  const defs = [
    { key: 'qLongest', tab: 'sites', iconName: 'pin' },
    { key: 'qAdhesive', tab: 'adhesives', iconName: 'flag' },
    { key: 'qSummer', tab: 'seasons', iconName: 'sun' },
    { key: 'qOveruse', tab: 'balance', iconName: 'chart' },
    { key: 'qSkin', tab: 'skin', iconName: 'skin' },
  ];
  return `
    <div class="analytics-intro"><h2>${esc(t('analytics.questions.title'))}</h2><p>${esc(t('analytics.questions.subtitle'))}</p></div>
    <div class="question-list">
      ${defs.map((item) => `
        <button type="button" class="question-card" data-action="analytics-jump" data-tab="${item.tab}">
          <span class="question-icon" aria-hidden="true">${icon(item.iconName, { size: 24 })}</span>
          <span class="question-text"><strong>${esc(t(`analytics.questions.${item.key}`))}</strong><span>${esc(t(`analytics.questions.${item.key}Desc`))}</span></span>
          <span class="question-go">${esc(t('analytics.questions.show'))} ${icon('arrowRight', { size: 16 })}</span>
        </button>`).join('')}
    </div>`;
}

function sortZoneRows(rows, key) {
  const sorted = [...rows];
  if (key === 'zone') {
    sorted.sort((a, b) => zoneName(a.zoneId).localeCompare(zoneName(b.zoneId), getLocale()));
  } else if (key === 'n') {
    sorted.sort((a, b) => b.n - a.n || (b.avgWear ?? -1) - (a.avgWear ?? -1) || zoneName(a.zoneId).localeCompare(zoneName(b.zoneId), getLocale()));
  } else if (key === 'early') {
    sorted.sort((a, b) => (b.earlyRate ?? -1) - (a.earlyRate ?? -1) || b.n - a.n || zoneName(a.zoneId).localeCompare(zoneName(b.zoneId), getLocale()));
  } else {
    sorted.sort((a, b) => (b.avgWear ?? -1) - (a.avgWear ?? -1) || b.n - a.n || zoneName(a.zoneId).localeCompare(zoneName(b.zoneId), getLocale()));
  }
  return sorted;
}

function renderSitesTab(ctx) {
  const intro = `${renderDataTabIntro('analytics.sites.title', 'analytics.sites.desc')}<p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('analytics.sites.definition'))}</span></p>`;
  const rows = computeZoneWearStats(state.placements, { deviceType: ctx, minSample: MIN_SAMPLE_SIZE });
  if (rows.length === 0) return intro + emptyAnalyticsCard(t('analytics.sites.noDataTitle'), t('analytics.sites.emptyAll'));

  const eligible = rows.filter((r) => r.enough);
  const sortedChart = [...eligible].sort((a, b) => b.avgWear - a.avgWear || b.n - a.n);
  const top = sortedChart[0];
  const topText = top ? `${zoneName(top.zoneId)} (${fmtAvg(top.avgWear)})` : '';
  const totalEnded = rows.reduce((sum, r) => sum + r.n, 0);
  const summary = t('analytics.sites.summary', { n: totalEnded, shown: eligible.length, hidden: rows.length - eligible.length, top: topText });
  const aria = t('analytics.sites.chartAria', { n: eligible.length, top: topText || '–' });
  const chart = eligible.length > 0
    ? chartFigureHtml(t('analytics.sites.chartTitle'), barChartSvg({
        items: sortedChart.map((r) => ({ key: r.zoneId, label: zoneName(r.zoneId), value: r.avgWear, display: fmtAvg(r.avgWear), n: r.n })),
        ariaLabel: aria,
        tone: 'teal',
      }), summary)
    : emptyInlineCard(t('analytics.sites.noDataTitle'), t('analytics.sites.noDataText'));

  const sortKey = ['avg', 'n', 'early', 'zone'].includes(ui.analyticsZoneSort) ? ui.analyticsZoneSort : 'avg';
  const tableRows = sortZoneRows(rows, sortKey).map((r) => {
    const zoneCell = `<th scope="row">${esc(zoneName(r.zoneId))}</th>`;
    if (!r.enough) {
      return `<tr class="row-muted">${zoneCell}<td class="num">${fmtInt(r.n)}</td><td colspan="3" class="not-enough-cell">${esc(notEnoughText(r.n))}</td></tr>`;
    }
    return `<tr>${zoneCell}<td class="num">${fmtInt(r.n)}</td><td class="num">${fmtAvg(r.avgWear)}</td><td class="num">${fmtAvg(r.medianWear)}</td><td class="num">${fmtPct(r.earlyRate)}</td></tr>`;
  }).join('');

  const table = `
    <div class="table-toolbar">
      <label for="zone-sort">${esc(t('analytics.sites.sortLabel'))}</label>
      <select id="zone-sort" data-analytics-sort>
        <option value="avg"${sortKey === 'avg' ? ' selected' : ''}>${esc(t('analytics.sites.sortAvg'))}</option>
        <option value="n"${sortKey === 'n' ? ' selected' : ''}>${esc(t('analytics.sites.sortN'))}</option>
        <option value="early"${sortKey === 'early' ? ' selected' : ''}>${esc(t('analytics.sites.sortEarly'))}</option>
        <option value="zone"${sortKey === 'zone' ? ' selected' : ''}>${esc(t('analytics.sites.sortZone'))}</option>
      </select>
    </div>
    <div class="table-scroll" tabindex="0">
      <table class="data-table">
        <caption>${esc(t('analytics.sites.tableTitle'))} — ${esc(deviceName(ctx))}</caption>
        <thead><tr>
          <th scope="col">${esc(t('analytics.sites.columnZone'))}</th>
          <th scope="col" class="num">${esc(t('analytics.sites.columnN'))}</th>
          <th scope="col" class="num">${esc(t('analytics.sites.columnAvg'))}</th>
          <th scope="col" class="num">${esc(t('analytics.sites.columnMedian'))}</th>
          <th scope="col" class="num">${esc(t('analytics.sites.columnEarly'))}</th>
        </tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
    </div>
    <p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('common.minSampleNote'))}</span></p>`;

  return `${intro}${chart}<div class="table-card">${table}</div>`;
}

function groupLabel(row) {
  if (row.key === '') return t('common.notRecorded');
  return row.display || row.key;
}

function renderAdhesiveGroup(field, ctx) {
  const isAdhesive = field === 'adhesive';
  const titleKey = isAdhesive ? 'analytics.adhesives.adhesiveTitle' : 'analytics.adhesives.brandTitle';
  const nounKey = isAdhesive ? 'analytics.adhesives.adhesiveNoun' : 'analytics.adhesives.brandNoun';
  const rows = computeGroupWearStats(state.placements, { deviceType: ctx, field, minSample: MIN_SAMPLE_SIZE });
  const headingId = `group-${field}-title`;
  const hint = !isAdhesive ? `<p class="field-hint">${esc(t('analytics.adhesives.brandHint'))}</p>` : '';

  if (rows.length === 0) {
    return `<section class="analytics-subsection" aria-labelledby="${headingId}"><h3 id="${headingId}">${esc(t(titleKey))}</h3>${hint}${emptyInlineCard(t('analytics.sites.noDataTitle'), t('analytics.sites.emptyAll'))}</section>`;
  }

  const eligible = rows.filter((r) => r.enough);
  const sortedEligible = [...eligible].sort((a, b) => (b.earlyRate ?? -1) - (a.earlyRate ?? -1) || b.n - a.n);
  const top = sortedEligible[0];
  const topText = top ? `${groupLabel(top)} (${fmtPct(top.earlyRate)})` : '';
  const totalEnded = rows.reduce((sum, r) => sum + r.n, 0);
  const summary = t('analytics.adhesives.summary', { group: t(titleKey), n: totalEnded, shown: eligible.length, hidden: rows.length - eligible.length, top: topText });
  const aria = t('analytics.adhesives.chartAria', { group: t(nounKey), n: eligible.length, top: topText || '–' });
  const chart = eligible.length > 0
    ? chartFigureHtml(t(titleKey), barChartSvg({
        items: sortedEligible.map((r) => ({ key: r.key || '_blank', label: groupLabel(r), value: r.earlyRate, display: fmtPct(r.earlyRate), n: r.n })),
        ariaLabel: aria,
        tone: 'amber',
        maxValue: 1,
      }), summary)
    : emptyInlineCard(t('analytics.sites.noDataTitle'), t('analytics.adhesives.noDataText'));

  const tableOrder = [...sortedEligible, ...rows.filter((r) => !r.enough).sort((a, b) => b.n - a.n || groupLabel(a).localeCompare(groupLabel(b), getLocale()))];
  const tableRows = tableOrder.map((r) => {
    const groupCell = `<th scope="row">${esc(groupLabel(r))}</th>`;
    if (!r.enough) return `<tr class="row-muted">${groupCell}<td class="num">${fmtInt(r.n)}</td><td colspan="3" class="not-enough-cell">${esc(notEnoughText(r.n))}</td></tr>`;
    return `<tr>${groupCell}<td class="num">${fmtInt(r.n)}</td><td class="num">${fmtInt(r.earlyCount)}</td><td class="num">${fmtPct(r.earlyRate)}</td><td class="num">${fmtAvg(r.avgWear)}</td></tr>`;
  }).join('');

  return `
    <section class="analytics-subsection" aria-labelledby="${headingId}">
      <h3 id="${headingId}">${esc(t(titleKey))}</h3>
      ${hint}
      ${chart}
      <div class="table-card"><div class="table-scroll" tabindex="0">
        <table class="data-table">
          <caption>${esc(t('analytics.adhesives.tableTitle'))} — ${esc(t(titleKey))}, ${esc(deviceName(ctx))}</caption>
          <thead><tr>
            <th scope="col">${esc(t('analytics.adhesives.columnGroup'))}</th>
            <th scope="col" class="num">${esc(t('analytics.sites.columnN'))}</th>
            <th scope="col" class="num">${esc(t('analytics.adhesives.columnFailures'))}</th>
            <th scope="col" class="num">${esc(t('analytics.adhesives.columnRate'))}</th>
            <th scope="col" class="num">${esc(t('analytics.sites.columnAvg'))}</th>
          </tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div></div>
    </section>`;
}

function renderAdhesivesTab(ctx) {
  return `${renderDataTabIntro('analytics.adhesives.title', 'analytics.adhesives.desc')}
    ${renderAdhesiveGroup('adhesive', ctx)}
    ${renderAdhesiveGroup('brand', ctx)}
    <p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('common.minSampleNote'))} ${esc(t('analytics.sites.definition'))}</span></p>`;
}

function periodChartSet(rows, labelFn, kind) {
  const eligible = rows.filter((r) => r.enough);
  const sorted = [...eligible].sort((a, b) => {
    if (kind === 'avg') return b.avgWear - a.avgWear || b.n - a.n;
    return (b.earlyRate ?? -1) - (a.earlyRate ?? -1) || b.n - a.n;
  });
  const top = sorted[0];
  const topDisplay = top ? `${labelFn(top)} (${kind === 'avg' ? fmtAvg(top.avgWear) : fmtPct(top.earlyRate)})` : '';
  return { count: eligible.length, sorted, topDisplay };
}

function periodBarItems(sorted, labelFn, kind) {
  return sorted.map((r) => ({
    key: String(r.season ?? r.month),
    label: labelFn(r),
    value: kind === 'avg' ? r.avgWear : r.earlyRate,
    display: kind === 'avg' ? fmtAvg(r.avgWear) : fmtPct(r.earlyRate),
    n: r.n,
  }));
}

function renderPeriodTable(rows, labelFn, caption) {
  const body = rows.map((r) => {
    const label = `<th scope="row">${esc(labelFn(r))}</th>`;
    if (!r.enough) return `<tr class="row-muted">${label}<td class="num">${fmtInt(r.n)}</td><td colspan="2" class="not-enough-cell">${esc(notEnoughText(r.n))}</td></tr>`;
    return `<tr>${label}<td class="num">${fmtInt(r.n)}</td><td class="num">${fmtAvg(r.avgWear)}</td><td class="num">${fmtPct(r.earlyRate)}</td></tr>`;
  }).join('');
  return `
    <div class="table-scroll" tabindex="0">
      <table class="data-table">
        <caption>${esc(caption)}</caption>
        <thead><tr>
          <th scope="col">${esc(t('analytics.seasons.columnPeriod'))}</th>
          <th scope="col" class="num">${esc(t('analytics.sites.columnN'))}</th>
          <th scope="col" class="num">${esc(t('analytics.seasons.columnAvg'))}</th>
          <th scope="col" class="num">${esc(t('analytics.seasons.columnEarly'))}</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function renderSeasonsTab(ctx) {
  const hemisphere = state.settings.hemisphere === 'south' ? 'south' : 'north';
  const intro = `
    ${renderDataTabIntro('analytics.seasons.title', 'analytics.seasons.desc')}
    <p class="context-note">${icon('globe', { size: 16 })}<span>${esc(t('analytics.seasons.hemisphereNote', { hemisphere: t(`hemisphere.${hemisphere}`) }))}</span></p>`;
  const seasonRows = computeSeasonStats(state.placements, { deviceType: ctx, hemisphere, minSample: MIN_SAMPLE_SIZE });
  const monthRows = computeMonthStats(state.placements, { deviceType: ctx, minSample: MIN_SAMPLE_SIZE });
  const totalEnded = seasonRows.reduce((sum, r) => sum + r.n, 0);
  if (totalEnded === 0) return intro + emptyAnalyticsCard(t('analytics.sites.noDataTitle'), t('analytics.sites.emptyAll'));

  const seasonLabelFn = (r) => t(`season.${r.season}`);
  const monthLabelFn = (r) => formatMonthShort(new Date(2024, r.month, 1));

  const seasonAvg = periodChartSet(seasonRows, seasonLabelFn, 'avg');
  const seasonEarly = periodChartSet(seasonRows, seasonLabelFn, 'early');
  const monthAvg = periodChartSet(monthRows, monthLabelFn, 'avg');
  const monthEarly = periodChartSet(monthRows, monthLabelFn, 'early');

  const seasonAvgFig = seasonAvg.count > 0
    ? chartFigureHtml(t('analytics.seasons.avgTitle'), barChartSvg({
        items: periodBarItems(seasonAvg.sorted, seasonLabelFn, 'avg'),
        ariaLabel: t('analytics.seasons.avgAria', { n: seasonAvg.count, top: seasonAvg.topDisplay || '–' }),
        tone: 'teal',
      }), t('analytics.seasons.seasonAvgSummary', { n: totalEnded, shown: seasonAvg.count, top: seasonAvg.topDisplay }))
    : emptyInlineCard(t('analytics.sites.noDataTitle'), t('analytics.seasons.noDataText'));

  const seasonEarlyFig = seasonEarly.count > 0
    ? chartFigureHtml(t('analytics.seasons.earlyTitle'), barChartSvg({
        items: periodBarItems(seasonEarly.sorted, seasonLabelFn, 'early'),
        ariaLabel: t('analytics.seasons.earlyAria', { n: seasonEarly.count, top: seasonEarly.topDisplay || '–' }),
        tone: 'amber',
        maxValue: 1,
      }), t('analytics.seasons.seasonEarlySummary', { n: totalEnded, shown: seasonEarly.count, top: seasonEarly.topDisplay }))
    : emptyInlineCard(t('analytics.sites.noDataTitle'), t('analytics.seasons.noDataText'));

  const monthAvgFig = monthAvg.count > 0
    ? chartFigureHtml(t('analytics.seasons.monthlyAvgTitle'), barChartSvg({
        items: periodBarItems(monthAvg.sorted, monthLabelFn, 'avg'),
        ariaLabel: t('analytics.seasons.monthlyAvgAria', { n: monthAvg.count, top: monthAvg.topDisplay || '–' }),
        tone: 'teal',
      }), t('analytics.seasons.monthlyAvgSummary', { n: totalEnded, shown: monthAvg.count, top: monthAvg.topDisplay }))
    : emptyInlineCard(t('analytics.sites.noDataTitle'), t('analytics.seasons.monthlyNoDataText'));

  const monthEarlyFig = monthEarly.count > 0
    ? chartFigureHtml(t('analytics.seasons.monthlyEarlyTitle'), barChartSvg({
        items: periodBarItems(monthEarly.sorted, monthLabelFn, 'early'),
        ariaLabel: t('analytics.seasons.monthlyEarlyAria', { n: monthEarly.count, top: monthEarly.topDisplay || '–' }),
        tone: 'amber',
        maxValue: 1,
      }), t('analytics.seasons.monthlyEarlySummary', { n: totalEnded, shown: monthEarly.count, top: monthEarly.topDisplay }))
    : emptyInlineCard(t('analytics.sites.noDataTitle'), t('analytics.seasons.monthlyNoDataText'));

  return `
    ${intro}
    <div class="chart-grid">${seasonAvgFig}${seasonEarlyFig}</div>
    <div class="table-card">${renderPeriodTable(seasonRows, seasonLabelFn, `${t('analytics.seasons.tableTitle')} — ${deviceName(ctx)}`)}</div>

    <div class="subsection-head">
      <h3>${esc(t('analytics.seasons.monthlyTitle'))}</h3>
      <p>${esc(t('analytics.seasons.monthlyDesc'))}</p>
    </div>
    <div class="chart-grid">${monthAvgFig}${monthEarlyFig}</div>
    <div class="table-card">${renderPeriodTable(monthRows, monthLabelFn, `${t('analytics.seasons.monthlyTitle')} — ${deviceName(ctx)}`)}</div>
    <p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('common.minSampleNote'))} ${esc(t('analytics.sites.definition'))}</span></p>`;
}

function renderSkinTab() {
  const months = CONCERN_WINDOWS.includes(ui.analyticsSkinMonths) ? ui.analyticsSkinMonths : 6;
  const periodButtons = `
    <div class="context-row">
      <span class="control-label">${esc(t('analytics.skin.periodLabel'))}</span>
      <div class="segmented segmented-wrap" role="group" aria-label="${esc(t('analytics.skin.periodLabel'))}">
        ${CONCERN_WINDOWS.map((n) => `<button type="button" class="seg-btn" data-action="skin-period" data-months="${n}" aria-pressed="${months === n}">${esc(t(`analytics.skin.months${n}`))}</button>`).join('')}
      </div>
    </div>`;
  const intro = `${renderDataTabIntro('analytics.skin.title', 'analytics.skin.desc')}${periodButtons}<p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('analytics.skin.countsOnly'))} ${esc(t('analytics.skin.flaggedNote'))}</span></p>`;

  const timeline = computeConcernTimeline(state.placements, { months, now: safeNow(), deviceType: 'all' });
  if (timeline.rows.length === 0) return intro + emptyAnalyticsCard(t('analytics.skin.noDataTitle'), t('analytics.skin.noDataText'));

  const monthKeys = timeline.months.map((m) => m.key);
  const monthLabels = timeline.months.map((m) => formatMonthYear(new Date(m.year, m.month, 1)));
  const aria = t('analytics.skin.chartAria', { rows: timeline.rows.length, total: timeline.total });
  const summary = t('analytics.skin.summary', { months, rows: timeline.rows.length, total: timeline.total });
  const grid = concernGridSvg({
    rows: timeline.rows,
    monthKeys,
    monthLabels,
    zoneLabel: (id) => zoneName(id),
    totalLabel: t('analytics.skin.monthTotal'),
    ariaLabel: aria,
  });
  const chart = chartFigureHtml(t('analytics.skin.chartTitle'), grid, summary);

  const monthTotals = monthKeys.map((key) => timeline.rows.reduce((sum, row) => sum + (Number(row.byMonth[key]) || 0), 0));
  const headCells = monthLabels.map((label) => `<th scope="col" class="num">${esc(label)}</th>`).join('');
  const bodyRows = timeline.rows.map((row) => `<tr><th scope="row">${esc(zoneName(row.zoneId))}</th>${monthKeys.map((key) => `<td class="num">${fmtInt(Number(row.byMonth[key]) || 0)}</td>`).join('')}<td class="num"><strong>${fmtInt(row.total)}</strong></td></tr>`).join('');
  const footCells = monthTotals.map((total) => `<td class="num">${fmtInt(total)}</td>`).join('');

  const table = `
    <div class="table-scroll" tabindex="0">
      <table class="data-table">
        <caption>${esc(t('analytics.skin.tableTitle'))} — ${esc(t(`analytics.skin.months${months}`))}</caption>
        <thead><tr><th scope="col">${esc(t('analytics.skin.columnZone'))}</th>${headCells}<th scope="col" class="num">${esc(t('analytics.skin.columnTotal'))}</th></tr></thead>
        <tbody>${bodyRows}</tbody>
        <tfoot><tr><th scope="row">${esc(t('common.total'))}</th>${footCells}<td class="num"><strong>${fmtInt(timeline.total)}</strong></td></tr></tfoot>
      </table>
    </div>`;

  return `${intro}${chart}<div class="table-card">${table}<p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('analytics.skin.countsOnly'))}</span></p></div>`;
}

function renderBalanceCard(type) {
  const visible = getVisibleZones();
  const even = getRotationEvenness({
    placements: state.placements,
    deviceType: type,
    visibleZoneIds: visible,
    windowDays: ROTATION_WINDOW_DAYS,
    now: safeNow(),
  });
  const headingId = `balance-${type}-title`;
  let body = '';

  if (even.availableZones === 0) {
    body = `<p class="empty-inline">${icon('info', { size: 18 })}<span>${esc(t('analytics.balance.noVisibleZones'))}</span></p>`;
  } else if (even.total === 0) {
    body = `<p class="empty-inline">${icon('info', { size: 18 })}<span>${esc(t('analytics.balance.noData'))}</span></p><p class="field-hint">${esc(t('analytics.balance.availableNote', { available: even.availableZones }))}</p>`;
  } else {
    const topName = zoneName(even.topZoneId);
    const sharePct = Math.round((even.topShare || 0) * 100);
    const lead = `
      <p class="balance-lead">${esc(t('analytics.balance.usedOf', { used: even.usedZones, total: even.availableZones }))}</p>
      <p class="balance-sub">${esc(t('analytics.balance.placementsCount', { n: even.total }))}</p>`;

    if (even.total < MIN_SAMPLE_SIZE) {
      body = `${lead}
        <p class="not-enough-inline">${icon('info', { size: 18 })}<span>${esc(t('common.notEnoughData'))} (${esc(t('common.sampleSize', { n: even.total }))})</span></p>
        <p class="field-hint">${esc(t('common.minSampleNote'))}</p>`;
    } else {
      const items = even.zoneCounts.filter((z) => z.count > 0).map((z) => ({ key: z.zoneId, label: zoneName(z.zoneId), value: z.count, display: fmtInt(z.count), n: even.total }));
      const aria = t('analytics.balance.chartAria', { n: even.total, top: topName, share: sharePct });
      const summary = t('analytics.balance.summary', { used: even.usedZones, available: even.availableZones, topShare: `${topName} (${fmtPct(even.topShare)})` });
      const chart = chartFigureHtml(
        t('analytics.balance.distributionTitle'),
        barChartSvg({ items, ariaLabel: aria, tone: 'teal' }),
        summary,
      );
      const tableRows = even.zoneCounts.filter((z) => z.count > 0).map((z) => `<tr><th scope="row">${esc(zoneName(z.zoneId))}</th><td class="num">${fmtInt(z.count)}</td><td class="num">${fmtPct(z.share)}</td></tr>`).join('');
      const table = `
        <div class="table-scroll" tabindex="0">
          <table class="data-table">
            <caption>${esc(t('analytics.balance.distributionTitle'))} — ${esc(deviceName(type))}, ${esc(t(`analytics.balance.window${ROTATION_WINDOW_DAYS}`))}</caption>
            <thead><tr><th scope="col">${esc(t('analytics.balance.columnZone'))}</th><th scope="col" class="num">${esc(t('analytics.balance.columnUses'))}</th><th scope="col" class="num">${esc(t('analytics.balance.columnShare'))}</th></tr></thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>`;
      body = `${lead}
        <p class="balance-top">${esc(t('analytics.balance.topShare', { zone: topName, share: sharePct }))}</p>
        <p class="balance-status ${even.spread === 'concentrated' ? 'is-concentrated' : 'is-spread'}">${icon(even.spread === 'concentrated' ? 'info' : 'check', { size: 18 })}<span>${esc(t(even.spread === 'concentrated' ? 'analytics.balance.concentrated' : 'analytics.balance.spread'))}</span></p>
        ${chart}
        <div class="table-card">${table}<p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('analytics.balance.availableNote', { available: even.availableZones }))}</span></p></div>`;
    }
  }

  return `
    <section class="card balance-card" aria-labelledby="${headingId}">
      <div class="balance-head">
        ${deviceChip(type)}
        <h3 id="${headingId}">${esc(deviceName(type))}</h3>
      </div>
      ${body}
    </section>`;
}

function renderBalanceTab() {
  const devices = getActiveDeviceTypes();
  return `
    <div class="analytics-intro"><h2>${esc(t('analytics.balance.title'))}</h2><p>${esc(t('analytics.balance.desc'))}</p></div>
    <div class="balance-list">${devices.map((type) => renderBalanceCard(type)).join('')}</div>`;
}

function renderAnalyticsView() {
  const tab = ANALYTICS_TABS.includes(ui.analyticsTab) ? ui.analyticsTab : 'questions';
  const { available, ctx } = getWearContext();
  let panel = '';

  if (tab === 'questions') {
    panel = renderAnalyticsQuestions();
  } else if (DATA_TABS.includes(tab)) {
    if (!ctx) {
      panel = `${renderDataTabIntro(`analytics.${tab}.title`, `analytics.${tab}.desc`)}${renderNoWearCard()}`;
    } else {
      const context = renderContextBlock(available, ctx);
      const content = tab === 'sites' ? renderSitesTab(ctx) : tab === 'adhesives' ? renderAdhesivesTab(ctx) : renderSeasonsTab(ctx);
      panel = `${context}${content}`;
    }
  } else if (tab === 'skin') {
    panel = renderSkinTab();
  } else if (tab === 'balance') {
    panel = renderBalanceTab();
  }

  return `
    <div class="view view-analytics">
      <header class="view-head">
        <h1 tabindex="-1">${esc(t('analytics.title'))}</h1>
        <p>${esc(t('analytics.subtitle'))}</p>
      </header>
      ${renderAnalyticsTabs(tab)}
      <section class="analytics-panel" id="apanel" role="tabpanel" aria-labelledby="atab-${tab}" tabindex="0">
        ${panel}
      </section>
    </div>`;
}

// ---------------------------------------------------------------------------
// Settings view
// ---------------------------------------------------------------------------

function getNotificationPermission() {
  try {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission || 'default';
  } catch {
    return 'unsupported';
  }
}

function storageModeText() {
  const key = ui.storageMode === 'indexeddb' ? 'settings.storageIdb' : ui.storageMode === 'localStorage' ? 'settings.storageLocal' : 'settings.storageMemory';
  return t(key);
}

function renderNotificationPanel() {
  const perm = getNotificationPermission();
  let status = '';
  if (perm === 'unsupported') {
    status = `<p class="status-line">${icon('info', { size: 18 })}<span>${esc(t('reminder.unsupported'))}</span></p><p class="field-hint">${esc(t('reminder.unsupportedHelp'))}</p>`;
  } else if (perm === 'granted') {
    status = `<p class="status-line status-ok">${icon('check', { size: 18 })}<span>${esc(t('reminder.enabled'))}</span></p>
      <button type="button" class="btn btn-secondary" data-action="test-notification">${icon('bell', { size: 18 })}<span>${esc(t('reminder.testButton'))}</span></button>`;
  } else if (perm === 'denied') {
    status = `<p class="status-line status-warn">${icon('alert', { size: 18 })}<span>${esc(t('reminder.denied'))}</span></p><p class="field-hint">${esc(t('reminder.deniedHelp'))}</p>`;
  } else {
    status = `<button type="button" class="btn btn-primary" data-action="enable-notifications">${icon('bell', { size: 18 })}<span>${esc(t('reminder.enable'))}</span></button>`;
  }
  return `
    <section class="card settings-card" aria-labelledby="reminders-title">
      <div class="section-heading">
        <div>
          <h2 id="reminders-title" tabindex="-1">${esc(t('settings.notificationsTitle'))}</h2>
          <p>${esc(t('reminder.permissionDesc'))}</p>
        </div>
      </div>
      <div class="status-box">
        ${status}
        <p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('reminder.inAppOnly'))}. ${esc(t('reminder.honestNote'))}</span></p>
      </div>
    </section>`;
}

function renderSettingsView() {
  const s = state.settings;
  const visible = new Set(s.visibleZones);
  const allZones = ZONES.length;

  const devicesCard = `
    <section class="card settings-card" aria-labelledby="devices-title">
      <div class="section-heading"><div><h2 id="devices-title">${esc(t('settings.devicesTitle'))}</h2><p>${esc(t('settings.devicesHint'))}</p></div></div>
      <div class="device-check-grid">
        ${DEVICE_TYPES.map((type) => `
          <label class="device-check dev-${type}">
            <input type="checkbox" data-setting="device" data-device="${type}" ${s.devices[type] ? 'checked' : ''}>
            <span class="device-check-body">
              <span class="device-check-icon" aria-hidden="true">${deviceIcon(type, 24)}</span>
              <span class="device-check-text"><strong>${esc(deviceName(type))}</strong><span>${esc(t(`deviceDesc.${type}`))}</span></span>
              <span class="check-mark" aria-hidden="true">${icon('check', { size: 18 })}</span>
            </span>
          </label>`).join('')}
      </div>
    </section>`;

  const zoneGroups = AREAS.map((area) => {
    const zones = ZONES.filter((z) => z.area === area);
    return `
      <fieldset class="zone-group">
        <legend>${esc(t(AREA_LABEL_KEYS[area]))}</legend>
        <div class="zone-check-grid">
          ${zones.map((zone) => `<label class="check-chip zone-check"><input type="checkbox" data-setting="zone" data-zone-id="${zone.id}" ${visible.has(zone.id) ? 'checked' : ''}><span>${esc(t(zone.labelKey))}</span></label>`).join('')}
        </div>
      </fieldset>`;
  }).join('');

  const zonesCard = `
    <section class="card settings-card" aria-labelledby="zones-title">
      <div class="section-heading"><div><h2 id="zones-title">${esc(t('settings.zonesTitle'))}</h2><p>${esc(t('settings.zonesHint'))}</p></div></div>
      <div class="field">
        <label for="set-preset">${esc(t('settings.presetLabel'))}</label>
        <select id="set-preset" data-setting="preset">
          ${PRESETS.map((preset) => `<option value="${preset}"${s.preset === preset ? ' selected' : ''}${preset === 'custom' && s.preset !== 'custom' ? ' disabled' : ''}>${esc(t(`preset.${preset}`))}</option>`).join('')}
        </select>
        <p class="field-hint">${esc(t(`presetDesc.${s.preset}`))} ${esc(t('settings.presetApplyNote'))}</p>
        <p class="field-hint">${esc(t('presetDesc.note'))}</p>
      </div>
      <div class="zones-toolbar">
        <span class="pill pill-muted">${esc(t('settings.zonesVisibleCount', { n: visible.size, total: allZones }))}</span>
        <button type="button" class="btn btn-small btn-secondary" data-action="zones-standard">${esc(t('settings.showAllStandard'))}</button>
      </div>
      <div class="zone-groups">${zoneGroups}</div>
    </section>`;

  const timesCard = `
    <section class="card settings-card" aria-labelledby="times-title">
      <div class="section-heading"><div><h2 id="times-title">${esc(t('settings.wearTitle'))}</h2><p>${esc(t('settings.wearHint'))}</p></div></div>
      <div class="field-row">
        <div class="field"><label for="set-wear-sensor">${esc(t('settings.sensorWearLabel'))}</label><input type="number" id="set-wear-sensor" data-setting="wear" data-device="sensor" min="1" max="30" step="1" inputmode="numeric" value="${s.wearDays.sensor}"></div>
        <div class="field"><label for="set-wear-infusion">${esc(t('settings.infusionWearLabel'))}</label><input type="number" id="set-wear-infusion" data-setting="wear" data-device="infusion" min="1" max="14" step="1" inputmode="numeric" value="${s.wearDays.infusion}"></div>
      </div>
      <div class="section-heading settings-subhead"><div><h2>${esc(t('settings.restTitle'))}</h2><p>${esc(t('settings.restHint'))}</p></div></div>
      <div class="field-row field-row-3">
        <div class="field"><label for="set-rest-injection">${esc(t('settings.restInjectionLabel'))}</label><input type="number" id="set-rest-injection" data-setting="rest" data-device="injection" min="0" max="365" step="1" inputmode="numeric" value="${s.restDays.injection}"></div>
        <div class="field"><label for="set-rest-infusion">${esc(t('settings.restInfusionLabel'))}</label><input type="number" id="set-rest-infusion" data-setting="rest" data-device="infusion" min="0" max="365" step="1" inputmode="numeric" value="${s.restDays.infusion}"></div>
        <div class="field"><label for="set-rest-sensor">${esc(t('settings.restSensorLabel'))}</label><input type="number" id="set-rest-sensor" data-setting="rest" data-device="sensor" min="0" max="365" step="1" inputmode="numeric" value="${s.restDays.sensor}"></div>
      </div>
      <p class="fine-print">${icon('info', { size: 15 })}<span>${esc(t('settings.restDefaultsNote'))}</span></p>
    </section>`;

  const preferenceCards = `
    <section class="card settings-card" aria-labelledby="appearance-title">
      <h2 id="appearance-title">${esc(t('settings.appearanceTitle'))}</h2>
      <div class="field-row">
        <div class="field">
          <label for="set-theme">${esc(t('settings.themeLabel'))}</label>
          <select id="set-theme" data-setting="theme">
            ${THEMES.map((theme) => `<option value="${theme}"${s.theme === theme ? ' selected' : ''}>${esc(t(`settings.theme${theme.charAt(0).toUpperCase()}${theme.slice(1)}`))}</option>`).join('')}
          </select>
        </div>
        <div class="field field-check">
          <label class="check-line switch-line" for="set-large"><input type="checkbox" id="set-large" data-setting="largeText" ${s.largeText ? 'checked' : ''}><span>${esc(t('settings.largeText'))}</span></label>
          <p class="field-hint">${esc(t('settings.largeTextHint'))}</p>
        </div>
      </div>
    </section>
    <section class="card settings-card" aria-labelledby="hemisphere-title">
      <h2 id="hemisphere-title">${esc(t('settings.hemisphereTitle'))}</h2>
      <div class="field">
        <label for="set-hemisphere">${esc(t('hemisphere.label'))}</label>
        <select id="set-hemisphere" data-setting="hemisphere">
          <option value="north"${s.hemisphere === 'north' ? ' selected' : ''}>${esc(t('hemisphere.north'))}</option>
          <option value="south"${s.hemisphere === 'south' ? ' selected' : ''}>${esc(t('hemisphere.south'))}</option>
        </select>
        <p class="field-hint">${esc(t('settings.hemisphereHint'))}</p>
      </div>
    </section>`;

  const suggestionTextareas = [
    ['brands-injection', 'settings.brandsInjectionLabel', s.brands.injection],
    ['brands-infusion', 'settings.brandsInfusionLabel', s.brands.infusion],
    ['brands-sensor', 'settings.brandsSensorLabel', s.brands.sensor],
    ['adhesives', 'settings.adhesivesLabel', s.adhesives],
    ['skinPreps', 'settings.prepsLabel', s.skinPreps],
  ].map(([name, labelKey, list]) => `
    <div class="field">
      <label for="sug-${name}">${esc(t(labelKey))}</label>
      <textarea id="sug-${name}" name="${name}" rows="3" spellcheck="false">${esc((list || []).join('\n'))}</textarea>
    </div>`).join('');

  const suggestionsCard = `
    <section class="card settings-card" aria-labelledby="suggestions-title">
      <div class="section-heading"><div><h2 id="suggestions-title">${esc(t('settings.suggestionsTitle'))}</h2><p>${esc(t('settings.suggestionsHint'))}</p></div></div>
      <form id="suggestions-form" class="settings-form" novalidate>
        <div class="suggestions-grid">${suggestionTextareas}</div>
        <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check', { size: 18 })}<span>${esc(t('settings.saveSuggestions'))}</span></button></div>
      </form>
    </section>`;

  const demoCount = state.placements.filter((p) => p && p.isDemo).length;
  const dataCard = `
    <section class="card settings-card" aria-labelledby="data-title">
      <div class="section-heading"><div><h2 id="data-title">${esc(t('settings.dataTitle'))}</h2><p>${esc(t('settings.storageMode', { mode: storageModeText() }))}</p></div></div>
      <div class="data-grid">
        <div class="data-item">
          <button type="button" class="btn btn-secondary" data-action="export-json">${icon('download', { size: 18 })}<span>${esc(t('data.exportJson'))}</span></button>
          <p class="field-hint">${esc(t('data.exportJsonHint'))}</p>
        </div>
        <div class="data-item">
          <button type="button" class="btn btn-secondary" data-action="export-sokeri">${icon('download', { size: 18 })}<span>${esc(t('data.exportSokeri'))}</span></button>
          <p class="field-hint">${esc(t('data.exportSokeriHint'))}</p>
        </div>
        <div class="data-item">
          <button type="button" class="btn btn-secondary" data-action="export-csv">${icon('download', { size: 18 })}<span>${esc(t('data.exportCsv'))}</span></button>
          <p class="field-hint">${esc(t('data.exportCsvHint'))}</p>
        </div>
        <div class="data-item">
          <button type="button" class="btn btn-secondary" data-action="print-summary">${icon('printer', { size: 18 })}<span>${esc(t('data.printSummary'))}</span></button>
          <p class="field-hint">${esc(t('data.printHint'))}</p>
        </div>
        <div class="data-item">
          <button type="button" class="btn btn-secondary" data-action="import-json">${icon('upload', { size: 18 })}<span>${esc(t('data.importJson'))}</span></button>
          <input type="file" id="import-file" class="visually-hidden" accept="application/json,.json" data-import-file tabindex="-1" aria-hidden="true">
          <p class="field-hint">${esc(t('data.importHint'))}</p>
        </div>
        <div class="data-item">
          ${demoCount > 0
            ? `<button type="button" class="btn btn-secondary" data-action="remove-demo">${icon('trash', { size: 18 })}<span>${esc(t('data.removeDemo'))}</span></button><p class="field-hint">${esc(t('data.demoLoaded', { n: demoCount }))}</p>`
            : `<button type="button" class="btn btn-secondary" data-action="load-demo">${icon('chart', { size: 18 })}<span>${esc(t('data.loadDemo'))}</span></button><p class="field-hint">${esc(t('data.loadDemoHint'))}</p>`}
        </div>
      </div>
    </section>`;

  const resetCard = `
    <section class="card settings-card" aria-labelledby="reset-title">
      <h2 id="reset-title">${esc(t('settings.resetTitle'))}</h2>
      <div class="reset-row">
        <div>
          <button type="button" class="btn btn-secondary" data-action="reset-settings">${icon('refresh', { size: 18 })}<span>${esc(t('settings.resetSettings'))}</span></button>
          <p class="field-hint">${esc(t('settings.resetSettingsConfirm'))}</p>
        </div>
        <div class="danger-zone">
          <h3>${esc(t('data.dangerTitle'))}</h3>
          <button type="button" class="btn btn-danger-ghost" data-action="delete-all-step1">${icon('trash', { size: 18 })}<span>${esc(t('data.deleteAll'))}</span></button>
          <p class="field-hint">${esc(t('data.deleteAllHint'))}</p>
        </div>
      </div>
    </section>`;

  return `
    <div class="view view-settings">
      <header class="view-head">
        <h1 tabindex="-1">${esc(t('settings.title'))}</h1>
        <p>${esc(t('settings.subtitle'))}</p>
      </header>

      <section class="card settings-card" aria-labelledby="lang-title">
        <h2 id="lang-title">${esc(t('settings.languageTitle'))}</h2>
        <div class="segmented" role="group" aria-labelledby="lang-title">
          ${LANGUAGES.map((lang) => `<button type="button" class="seg-btn" data-action="set-language" data-lang="${lang}" aria-pressed="${s.language === lang}">${esc(languageName(lang))}</button>`).join('')}
        </div>
      </section>

      ${preferenceCards}
      ${devicesCard}
      ${zonesCard}
      ${timesCard}
      ${suggestionsCard}
      ${renderNotificationPanel()}
      ${dataCard}
      ${resetCard}
    </div>`;
}

// ---------------------------------------------------------------------------
// Export, import, print, sample data, reminders
// ---------------------------------------------------------------------------

function downloadFile(filename, content, mime) {
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.className = 'visually-hidden';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors.
      }
    }, 2000);
    return true;
  } catch {
    return false;
  }
}

async function exportJsonFile() {
  let payload;
  try {
    payload = serializeExport(state, new Date());
  } catch {
    showToast(t('data.downloadFailed'));
    return;
  }
  const ok = downloadFile(`sokerimap-backup-${fileStamp()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  if (!ok) showToast(t('data.downloadFailed'));
  else showToast(t(state.placements.length > 0 ? 'data.exportedJson' : 'data.exportEmpty'));
}

async function exportSokeriFile() {
  let payload;
  try {
    payload = serializeSokeriExport(state, { version: APP_VERSION }, new Date());
  } catch {
    showToast(t('data.downloadFailed'));
    return;
  }
  const ok = downloadFile(`sokerimap-${fileStamp()}.sokeri.json`, JSON.stringify(payload, null, 2), 'application/json');
  if (!ok) showToast(t('data.downloadFailed'));
  else showToast(t(state.placements.length > 0 ? 'data.exportedSokeri' : 'data.exportEmpty'));
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function localDateTimeText(value) {
  const local = toLocalInputValue(value);
  return local ? local.replace('T', ' ') : '';
}

async function exportCsvFile() {
  if (state.placements.length === 0) {
    showToast(t('data.csvEmpty'));
    return;
  }
  const headers = [
    'id', 'device_type', 'zone_id', 'zone_label', 'side', 'start_iso', 'start_local', 'end_iso', 'end_local',
    'wear_days', 'end_reason', 'brand', 'adhesive', 'skin_prep', 'needle_length_mm', 'concerns',
    'concerns_resolved', 'notes', 'is_demo',
  ];
  const rows = sortByStartAsc(state.placements).map((p) => {
    const zone = ZONE_BY_ID.get(p.zoneId);
    const wear = p.deviceType !== 'injection' && p.end ? actualWearDays(p) : null;
    return [
      p.id,
      p.deviceType,
      p.zoneId,
      zone ? t(zone.labelKey) : p.zoneId,
      zone ? zone.side : '',
      p.start,
      localDateTimeText(p.start),
      p.end || '',
      p.end ? localDateTimeText(p.end) : '',
      wear === null ? '' : roundNumber(wear, 2),
      p.endReason || '',
      p.brand || '',
      p.adhesive || '',
      p.skinPrep || '',
      p.needleLength === null || p.needleLength === undefined ? '' : p.needleLength,
      Array.isArray(p.concerns) ? p.concerns.join(';') : '',
      p.concernsResolved ? 'true' : 'false',
      p.notes || '',
      p.isDemo ? 'true' : 'false',
    ];
  });
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const ok = downloadFile(`sokerimap-placements-${fileStamp()}.csv`, `\uFEFF${csv}\r\n`, 'text/csv;charset=utf-8');
  showToast(t(ok ? 'data.exportedCsv' : 'data.downloadFailed'));
}

function formatImportErrors(errors) {
  const messages = (errors || []).map((err) => t(`importError.${err.code}`, {
    index: err.index ?? '',
    field: err.field ?? '',
  }));
  return [...new Set(messages)];
}

function openImportErrorsDialog(errors) {
  const messages = formatImportErrors(errors);
  const body = `
    <div class="confirm-box confirm-box-warn">
      <span class="confirm-icon" aria-hidden="true">${icon('alert', { size: 26 })}</span>
      <div><h3>${esc(t('importDialog.validationTitle'))}</h3><p>${esc(t('importDialog.errorsTitle'))}</p></div>
    </div>
    <ul class="error-list">${messages.map((message) => `<li>${esc(message)}</li>`).join('')}</ul>`;
  openDialog({
    title: t('importDialog.title'),
    body,
    hideSubmit: true,
    cancelLabel: t('common.close'),
    initialFocus: 'cancel',
  });
}

function updateImportModeUI(mode) {
  const replace = mode === 'replace';
  const submit = dialogEl.querySelector('[data-dialog-submit]');
  if (submit) submit.textContent = t(replace ? 'importDialog.confirmReplace' : 'importDialog.confirmMerge');
  const newLabel = dialogEl.querySelector('[data-import-new-label]');
  const newValue = dialogEl.querySelector('[data-import-new-value]');
  const dupLabel = dialogEl.querySelector('[data-import-dup-label]');
  const dupValue = dialogEl.querySelector('[data-import-dup-value]');
  if (newLabel) newLabel.textContent = t(replace ? 'importDialog.recordsToImport' : 'importDialog.newCount');
  if (newValue) newValue.textContent = fmtInt(replace ? newValue.dataset.total : newValue.dataset.merge);
  if (dupLabel) dupLabel.textContent = t(replace ? 'importDialog.currentToReplace' : 'importDialog.duplicates');
  if (dupValue) dupValue.textContent = fmtInt(replace ? dupValue.dataset.current : dupValue.dataset.merge);
}

function openImportPreviewDialog(validation) {
  ui.importValidation = validation;
  const p = validation.preview;
  const s = validation.sanitized.settings;
  const sample = p.sample.map((item) => `<li>${esc(t('importDialog.sampleRow', { device: deviceName(item.deviceType), zone: zoneName(item.zoneId), date: formatDateTime(item.start) }))}</li>`).join('');
  const settingsNote = p.settingsIncluded
    ? `${t('importDialog.settingsIncluded')}${s ? ` (${t('settings.languageTitle')}: ${languageName(s.language)})` : ''}`
    : t('importDialog.settingsNotIncluded');
  const dateRange = p.earliestStart && p.latestStart
    ? `${formatDate(p.earliestStart)} – ${formatDate(p.latestStart)}`
    : '–';

  const body = `
    <div class="import-preview" role="region" aria-label="${esc(t('importDialog.previewAria'))}">
      <p class="lead-small">${esc(t('importDialog.previewIntro'))}</p>
      <dl class="preview-grid">
        <div><dt>${esc(t('importDialog.total'))}</dt><dd>${fmtInt(p.total)}</dd></div>
        <div><dt data-import-new-label>${esc(t('importDialog.newCount'))}</dt><dd data-import-new-value data-merge="${p.newCount}" data-total="${p.total}">${fmtInt(p.newCount)}</dd></div>
        <div><dt data-import-dup-label>${esc(t('importDialog.duplicates'))}</dt><dd data-import-dup-value data-merge="${p.duplicateCount}" data-current="${state.placements.length}">${fmtInt(p.duplicateCount)}</dd></div>
        <div><dt>${esc(t('importDialog.activeCount'))}</dt><dd>${fmtInt(p.activeCount)}</dd></div>
        <div><dt>${esc(t('importDialog.concernCount'))}</dt><dd>${fmtInt(p.concernCount)}</dd></div>
        <div><dt>${esc(t('importDialog.demoCount'))}</dt><dd>${fmtInt(p.demoCount)}</dd></div>
      </dl>
      <p class="table-context"><strong>${esc(t('importDialog.byDevice'))}:</strong> ${DEVICE_TYPES.map((type) => `${esc(deviceName(type))}: ${fmtInt(p.byDevice[type] || 0)}`).join(' · ')}</p>
      <p class="table-context"><strong>${esc(t('importDialog.dateRange'))}:</strong> ${esc(dateRange)}</p>
      <p class="table-context">${esc(settingsNote)}</p>
      <h3>${esc(t('importDialog.sampleTitle'))}</h3>
      <ul class="sample-list">${sample}</ul>
      <fieldset class="field">
        <legend>${esc(t('importDialog.modeTitle'))}</legend>
        <div class="reason-list">
          <label class="reason-option"><input type="radio" name="importMode" value="merge" checked><span class="radio-mark" aria-hidden="true"></span><span><strong>${esc(t('importDialog.modeMerge'))}</strong><span class="option-desc">${esc(t('importDialog.modeMergeDesc'))}</span></span></label>
          <label class="reason-option"><input type="radio" name="importMode" value="replace"><span class="radio-mark" aria-hidden="true"></span><span><strong>${esc(t('importDialog.modeReplace'))}</strong><span class="option-desc">${esc(t('importDialog.modeReplaceDesc'))}</span></span></label>
        </div>
      </fieldset>
      <p class="form-error" data-form-error role="alert" hidden></p>
    </div>`;

  openDialog({
    title: t('importDialog.title'),
    body,
    submitLabel: t('importDialog.confirmMerge'),
    size: 'wide',
    onSubmit: async (form) => {
      const mode = form.elements.importMode && form.elements.importMode.value === 'replace' ? 'replace' : 'merge';
      let applied;
      try {
        applied = applyImport(state, validation, mode, { now: safeNow() });
      } catch {
        return showDialogError(form, t('errors.actionFailed'));
      }
      state = applied.state;
      setLanguage(state.settings.language);
      ui.importValidation = null;
      ui.mapDevice = null;
      ui.analyticsDevice = null;
      ui.heatScope = 'all';
      if (ui.view === 'settings') ui.historyLimit = 20;
      await persistState();
      renderAll();
      const importButton = document.querySelector('[data-action="import-json"]');
      if (importButton && importButton.isConnected) dialogState.opener = importButton;
      const settingsCount = validation.preview.settingsIncluded ? 1 : 0;
      showToast(mode === 'merge'
        ? t('importDialog.importedMerge', { n: applied.added, skipped: applied.skipped })
        : t('importDialog.importedReplace', { n: applied.added, settings: settingsCount }));
      return true;
    },
  });
  updateImportModeUI('merge');
}

async function handleImportFile(file) {
  if (!file) return;
  if (file.size > LIMITS.maxImportBytes) {
    showToast(t('importDialog.fileTooBig'));
    return;
  }
  let text;
  try {
    text = await file.text();
  } catch {
    showToast(t('importDialog.readFailed'));
    return;
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    openImportErrorsDialog([{ code: 'jsonParse' }]);
    return;
  }
  const validation = validateImportPayload(payload, { existingPlacements: state.placements, now: safeNow() });
  if (!validation.ok) {
    openImportErrorsDialog(validation.errors);
    return;
  }
  openImportPreviewDialog(validation);
}

async function loadDemoData() {
  const demo = generateDemoData({ now: new Date() });
  if (state.placements.length + demo.length > LIMITS.maxPlacements) {
    showToast(t('errors.actionFailed'));
    return;
  }
  state.placements = [...state.placements, ...demo];
  await persistState();
  renderAll({ preserveFocus: '[data-action="remove-demo"]' });
  showToast(t('data.demoLoaded', { n: demo.length }));
}

async function removeDemoData() {
  const count = state.placements.filter((p) => p && p.isDemo).length;
  if (count === 0) {
    showToast(t('data.noDemo'));
    return;
  }
  state.placements = state.placements.filter((p) => !(p && p.isDemo));
  ui.dismissDueBanner = false;
  await persistState();
  ui.focusMain = true;
  renderAll();
  showToast(t('data.demoRemoved', { n: count }));
}

function openResetDialog() {
  openDialog({
    title: t('dialog.resetTitle'),
    body: `<div class="confirm-box"><span class="confirm-icon" aria-hidden="true">${icon('refresh', { size: 26 })}</span><p>${esc(t('dialog.resetBody'))}</p></div>`,
    submitLabel: t('dialog.resetConfirm'),
    danger: true,
    initialFocus: 'cancel',
    onSubmit: async () => {
      state.settings = normalizeSettings({
        ...createDefaultSettings(),
        onboarded: state.settings.onboarded,
        acknowledgedAt: state.settings.acknowledgedAt,
      });
      ui.mapDevice = null;
      ui.analyticsDevice = null;
      ui.heatScope = 'all';
      ui.heatWindow = 90;
      ui.analyticsTab = 'questions';
      ui.onboardingDraft = null;
      await persistState();
      renderAll();
      showToast(t('settings.resetDone'));
      return true;
    },
  });
}

function openDeleteAllStep2() {
  const body = `
    <div class="confirm-box confirm-box-danger">
      <span class="confirm-icon" aria-hidden="true">${icon('alert', { size: 26 })}</span>
      <div><h3>${esc(t('dialog.deleteAllStep2Title'))}</h3><p>${esc(t('dialog.deleteAllStep2Body'))}</p></div>
    </div>
    <div class="field">
      <label for="delete-all-confirm">${esc(t('dialog.deleteAllInputLabel'))}</label>
      <input type="text" id="delete-all-confirm" name="confirmText" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${esc(t('dialog.deleteAllPlaceholder'))}">
    </div>
    <p class="form-error" data-form-error role="alert" hidden></p>`;
  openDialog({
    title: t('dialog.deleteAllStep2Title'),
    body,
    submitLabel: t('dialog.deleteAllConfirm'),
    danger: true,
    initialFocus: 'first',
    onSubmit: async (form) => {
      const value = String(form.elements.confirmText ? form.elements.confirmText.value : '').trim();
      if (value !== 'DELETE') return showDialogError(form, t('dialog.deleteAllMismatch'));
      try {
        await clearStoredState();
      } catch {
        // The in-memory state is still reset below.
      }
      try {
        localStorage.removeItem(NOTIFIED_KEY);
      } catch {
        // Ignore storage access errors.
      }
      state = createInitialState();
      ui.onboardingDraft = null;
      ui.mapDevice = null;
      ui.analyticsDevice = null;
      ui.heatScope = 'all';
      ui.heatWindow = 90;
      ui.analyticsTab = 'questions';
      ui.analyticsSkinMonths = 6;
      ui.analyticsZoneSort = 'avg';
      ui.historyLimit = 20;
      ui.dismissDueBanner = false;
      ui.writeFailed = false;
      ui.startupNotice = null;
      try {
        history.replaceState(null, '', '#/map');
      } catch {
        location.hash = '#/map';
      }
      ui.view = 'onboarding';
      ui.focusMain = true;
      renderAll();
      showToast(t('dialog.deleteAllDone'));
      return true;
    },
  });
}

function openDeleteAllStep1() {
  openDialog({
    title: t('dialog.deleteAllStep1Title'),
    body: `<div class="confirm-box confirm-box-danger"><span class="confirm-icon" aria-hidden="true">${icon('trash', { size: 26 })}</span><p>${esc(t('dialog.deleteAllStep1Body'))}</p></div>`,
    submitLabel: t('dialog.deleteAllContinue'),
    danger: true,
    initialFocus: 'cancel',
    onSubmit: async () => {
      const opener = dialogState.opener;
      openDeleteAllStep2();
      dialogState.opener = opener;
      return false;
    },
  });
}

function readNotified() {
  try {
    const raw = localStorage.getItem(NOTIFIED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeNotified(value) {
  try {
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(value));
  } catch {
    // Notification de-duplication is best-effort.
  }
}

function swReadyWithTimeout(ms = 1600) {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  return Promise.race([
    navigator.serviceWorker.ready.catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

async function showSystemNotification(title, body, { tag = null, url = './app.html#/worn' } = {}) {
  if (getNotificationPermission() !== 'granted') return false;
  const iconUrl = new URL('icons/icon-192.png', location.href).href;
  const options = {
    body,
    tag: tag || undefined,
    icon: iconUrl,
    badge: iconUrl,
    lang: getLanguage(),
    data: { url },
  };
  try {
    const reg = await swReadyWithTimeout();
    if (reg) {
      const worker = reg.active || (navigator.serviceWorker && navigator.serviceWorker.controller);
      if (worker && typeof worker.postMessage === 'function') {
        worker.postMessage({ type: 'SHOW_NOTIFICATION', payload: { title, ...options } });
        return true;
      }
      if (typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    }
    // Fallback for browsers without an active service worker (for example when opened from file://).
    const fallback = new Notification(title, options);
    fallback.onclick = () => {
      try {
        window.focus();
        fallback.close();
      } catch {
        // Ignore.
      }
    };
    return true;
  } catch {
    return false;
  }
}

async function checkReminders() {
  if (!state.settings.onboarded) return;
  const due = getDuePlacements(state.placements, state.settings.wearDays, safeNow());
  if (due.length === 0) return;
  if (getNotificationPermission() !== 'granted') return;
  const notified = readNotified();
  let changed = false;
  for (const p of due) {
    const nominal = nominalFor(p.deviceType);
    const key = `${p.id}:${nominal}`;
    if (notified[key]) continue;
    const shown = await showSystemNotification(
      t('reminder.title'),
      t('reminder.body', { device: deviceName(p.deviceType), zone: zoneName(p.zoneId), days: nominal }),
      { tag: key },
    );
    if (shown) {
      notified[key] = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) writeNotified(notified);
}

async function requestNotifications() {
  const permission = getNotificationPermission();
  if (permission === 'unsupported') {
    showToast(t('reminder.unsupported'));
    return;
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      renderAll({ preserveFocus: '#reminders-title' });
      showToast(t('reminder.enabled'));
      await checkReminders();
    } else {
      renderAll({ preserveFocus: '#reminders-title' });
      if (result === 'denied') showToast(t('reminder.denied'));
    }
  } catch {
    showToast(t('reminder.denied'));
    renderAll({ preserveFocus: '#reminders-title' });
  }
}

async function sendTestNotification() {
  const permission = getNotificationPermission();
  if (permission !== 'granted') {
    showToast(t(permission === 'denied' ? 'reminder.denied' : 'reminder.unsupported'));
    return;
  }
  const ok = await showSystemNotification(t('reminder.testTitle'), t('reminder.testBody'), { tag: 'sokerimap-test' });
  showToast(t(ok ? 'reminder.testSent' : 'errors.actionFailed'));
}

function buildPrintSummary() {
  const now = new Date();
  const nowMs = now.getTime();
  const visible = getVisibleZones();
  const heat = computeHeatmapCounts({ placements: state.placements, deviceType: 'all', windowDays: null, now: nowMs, visibleZoneIds: visible });
  const frontSvg = renderBodyMap({ view: 'front', mode: 'heat', visibleZoneIds: visible, heatCounts: heat.counts, idPrefix: 'print-front' });
  const backSvg = renderBodyMap({ view: 'back', mode: 'heat', visibleZoneIds: visible, heatCounts: heat.counts, idPrefix: 'print-back' });
  const active = getActivePlacements(state.placements);
  const inLastDays = (days) => state.placements.filter((p) => {
    const ms = toMs(p.start);
    return Number.isFinite(ms) && ms <= nowMs && ms >= nowMs - days * DAY_MS;
  });
  const last90 = inLastDays(90);
  const used60 = new Set(state.placements.filter((p) => {
    const ms = toMs(p.start);
    return visible.includes(p.zoneId) && Number.isFinite(ms) && ms <= nowMs && ms >= nowMs - 60 * DAY_MS;
  }).map((p) => p.zoneId)).size;
  const perDevice = DEVICE_TYPES.map((type) => ({ type, count: last90.filter((p) => p.deviceType === type).length }));
  const recent = sortByStartDesc(state.placements).slice(0, 8);
  const hasDemo = state.placements.some((p) => p && p.isDemo);

  const legend = `<div class="print-legend"><span class="print-legend-title">${esc(t('print.legendPrefix'))}</span>${[0, 1, 2, 3, 4, 5].map((level) => `<span class="print-legend-item"><span class="heat-swatch heat-swatch-${level}" aria-hidden="true"></span>${esc(t(`map.heat${level}`))}</span>`).join('')}</div>`;

  const maps = visible.length > 0
    ? `<div class="print-maps">
        <figure class="print-map"><figcaption>${esc(t('print.front'))}</figcaption>${frontSvg}</figure>
        <figure class="print-map"><figcaption>${esc(t('print.back'))}</figcaption>${backSvg}</figure>
      </div>${legend}`
    : `<p class="print-empty">${esc(t('print.noZones'))}</p>`;

  const recentRows = recent.map((p) => {
    let status;
    if (p.deviceType === 'injection') status = t('worn.injectionLogged');
    else if (!p.end) {
      const info = getDayInfo(p, nominalFor(p.deviceType), nowMs);
      status = `${t('worn.stillWorn')} · ${t('worn.dayOfShort', { day: info.dayNumber, total: info.nominalDays })}`;
    } else {
      const wear = actualWearDays(p);
      status = `${t('worn.wearDays', { days: wear === null ? '–' : fmtNum(wear, 1) })} · ${t(`endReasonShort.${p.endReason || 'completed'}`)}`;
    }
    return `<tr><td>${esc(formatDate(p.start))}</td><td>${esc(deviceName(p.deviceType))}</td><td>${esc(zoneName(p.zoneId))}</td><td>${esc(status)}</td></tr>`;
  }).join('');

  const recentBlock = recent.length > 0
    ? `<section class="print-recent"><h2>${esc(t('print.recent'))}</h2><table><thead><tr><th>${esc(t('print.columnDate'))}</th><th>${esc(t('print.columnDevice'))}</th><th>${esc(t('print.columnZone'))}</th><th>${esc(t('print.columnStatus'))}</th></tr></thead><tbody>${recentRows}</tbody></table></section>`
    : `<p class="print-empty">${esc(t('print.noData'))}</p>`;

  return `
    <div class="print-page">
      <header class="print-head">
        <div>
          <p class="print-kicker">${esc(t('app.name'))}</p>
          <h1>${esc(t('print.title'))}</h1>
          <p class="print-generated">${esc(t('print.generated', { date: formatDateTime(now) }))}</p>
        </div>
        <div class="print-head-right">
          <p>${esc(t('app.notDevice'))}</p>
          ${hasDemo ? `<p class="print-demo-note">${esc(t('print.sampleNote'))}</p>` : ''}
        </div>
      </header>
      <div class="print-layout">
        <div class="print-map-col">${maps}</div>
        <aside class="print-stats">
          <h2>${esc(t('print.keyStats'))}</h2>
          <dl class="print-stat-list">
            <div><dt>${esc(t('print.totalPlacements'))}</dt><dd>${fmtInt(state.placements.length)}</dd></div>
            <div><dt>${esc(t('print.activeNow'))}</dt><dd>${fmtInt(active.length)}</dd></div>
            <div><dt>${esc(t('print.last90'))}</dt><dd>${fmtInt(last90.length)}</dd></div>
            <div><dt>${esc(t('print.zonesUsed'))}</dt><dd>${fmtInt(used60)} / ${fmtInt(visible.length)}</dd></div>
          </dl>
          <h3>${esc(t('print.perDevice'))}</h3>
          <ul class="print-device-list">${perDevice.map((item) => `<li><span>${esc(deviceName(item.type))}</span><strong>${fmtInt(item.count)}</strong></li>`).join('')}</ul>
        </aside>
      </div>
      ${recentBlock}
      <footer class="print-disclaimer">${esc(t('print.disclaimer'))}</footer>
      <p class="print-source">${esc(t('app.name'))} · ${APP_VERSION}</p>
    </div>`;
}

function preparePrintSummary() {
  try {
    printEl.innerHTML = buildPrintSummary();
  } catch {
    printEl.innerHTML = '';
  }
}

// ---------------------------------------------------------------------------
// Settings handlers and shared action routing
// ---------------------------------------------------------------------------

async function saveSuggestionsForm(form) {
  const read = (name) => sanitizeSuggestionList(String(form.elements[name] ? form.elements[name].value : '').split(/\r?\n/));
  const next = deepClone(state.settings);
  next.brands.injection = read('brands-injection');
  next.brands.infusion = read('brands-infusion');
  next.brands.sensor = read('brands-sensor');
  next.adhesives = read('adhesives');
  next.skinPreps = read('skinPreps');
  state.settings = next;
  await persistState();
  showToast(t('settings.suggestionsSaved'));
}

async function setLanguageAction(lang) {
  if (!LANGUAGES.includes(lang) || lang === state.settings.language) return;
  state.settings.language = lang;
  setLanguage(lang);
  applyPreferences();
  await persistState();
  renderAll({ preserveFocus: `[data-action="set-language"][data-lang="${lang}"]` });
  announce(`${t('settings.languageTitle')}: ${languageName(lang)}`);
}

async function handleSettingChange(el) {
  const kind = el.dataset.setting;
  if (kind === 'theme') {
    if (!THEMES.includes(el.value)) return;
    state.settings.theme = el.value;
    applyPreferences();
    await persistState();
    return;
  }
  if (kind === 'largeText') {
    state.settings.largeText = Boolean(el.checked);
    applyPreferences();
    await persistState();
    return;
  }
  if (kind === 'device') {
    const type = el.dataset.device;
    if (!DEVICE_TYPES.includes(type)) return;
    if (!el.checked && !DEVICE_TYPES.some((other) => other !== type && state.settings.devices[other])) {
      el.checked = true;
      showToast(t('settings.lastDeviceError'));
      return;
    }
    state.settings.devices[type] = Boolean(el.checked);
    if (!el.checked && ui.mapDevice === type) ui.mapDevice = null;
    if (!el.checked && ui.analyticsDevice === type) ui.analyticsDevice = null;
    await persistState();
    return;
  }
  if (kind === 'wear' || kind === 'rest') {
    const device = el.dataset.device;
    if (!DEVICE_TYPES.includes(device)) return;
    const fallback = kind === 'wear' ? state.settings.wearDays[device] : state.settings.restDays[device];
    const parsed = Number(el.value);
    if (!Number.isFinite(parsed)) {
      el.value = String(fallback);
      return;
    }
    const min = kind === 'wear' ? 1 : 0;
    const max = kind === 'wear' ? (device === 'sensor' ? 30 : 14) : 365;
    const value = clamp(Math.round(parsed), min, max);
    el.value = String(value);
    if (kind === 'wear') state.settings.wearDays[device] = value;
    else state.settings.restDays[device] = value;
    await persistState();
    if (kind === 'wear') {
      renderBanners();
      updateLiveCounters();
      void checkReminders();
    }
    return;
  }
  if (kind === 'hemisphere') {
    if (!HEMISPHERES.includes(el.value)) return;
    state.settings.hemisphere = el.value;
    await persistState();
    return;
  }
  if (kind === 'preset') {
    const preset = el.value;
    if (!SELECTABLE_PRESETS.includes(preset)) {
      el.value = state.settings.preset;
      return;
    }
    state.settings.visibleZones = getPresetZoneIds(preset);
    state.settings.preset = preset;
    await persistState();
    renderAll({ preserveFocus: '#set-preset' });
    return;
  }
  if (kind === 'zone') {
    const zoneId = el.dataset.zoneId;
    if (!isZoneId(zoneId)) return;
    const set = new Set(state.settings.visibleZones);
    if (el.checked) set.add(zoneId);
    else set.delete(zoneId);
    state.settings.visibleZones = sortZoneIds([...set]);
    state.settings.preset = presetForZoneIds(state.settings.visibleZones);
    await persistState();
    renderAll({ preserveFocus: `[data-setting="zone"][data-zone-id="${zoneId}"]` });
  }
}

function activateAnalyticsTab(tab, { focusPanel = false } = {}) {
  if (!ANALYTICS_TABS.includes(tab)) return;
  ui.analyticsTab = tab;
  if (focusPanel) {
    renderAll();
    const panel = document.getElementById('apanel');
    if (panel) {
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'start' });
    }
    announce(t(ANALYTICS_TAB_KEYS[tab]));
  } else {
    renderAll({ preserveFocus: `#atab-${tab}` });
  }
}

function handlePickRec(target) {
  const form = target.closest('form.placement-form');
  if (!form) return;
  const select = form.querySelector('select[name="zoneId"]');
  const zoneId = target.dataset.zoneId;
  if (!select || !zoneId || !isZoneId(zoneId)) return;
  select.value = zoneId;
  if (select.value !== zoneId) return;
  form.querySelectorAll('.rec-chip').forEach((chip) => chip.classList.toggle('is-selected', chip === target));
  updateZoneCallout(form);
  announce(`${t('log.zoneLabel')}: ${zoneName(zoneId)}`);
}

async function handleActionClick(target) {
  const action = target.dataset.action;

  switch (action) {
    case 'dialog-close':
      closeDialog();
      break;
    case 'onb-language': {
      const lang = target.dataset.lang;
      if (!LANGUAGES.includes(lang)) break;
      const draft = ensureOnboardingDraft();
      draft.language = lang;
      state.settings.language = lang;
      setLanguage(lang);
      applyPreferences();
      await persistState();
      renderAll({ preserveFocus: `[data-action="onb-language"][data-lang="${lang}"]` });
      break;
    }
    case 'onb-preset': {
      const preset = target.dataset.preset;
      if (!SELECTABLE_PRESETS.includes(preset)) break;
      const draft = ensureOnboardingDraft();
      draft.preset = preset;
      draft.visibleZones = getPresetZoneIds(preset);
      renderAll({ preserveFocus: `[data-action="onb-preset"][data-preset="${preset}"]` });
      break;
    }
    case 'onb-finish':
      await finishOnboarding();
      break;
    case 'goto-settings':
      go('settings');
      break;
    case 'map-mode': {
      ui.mapMode = target.dataset.mode === 'heatmap' ? 'heatmap' : 'log';
      renderAll({ preserveFocus: `[data-action="map-mode"][data-mode="${ui.mapMode}"]` });
      announce(t(ui.mapMode === 'heatmap' ? 'map.modeHeatmap' : 'map.modeLog'));
      break;
    }
    case 'map-device': {
      const device = target.dataset.device;
      if (getActiveDeviceTypes().includes(device)) ui.mapDevice = device;
      renderAll({ preserveFocus: `[data-action="map-device"][data-device="${ui.mapDevice}"]` });
      if (ui.mapDevice) announce(deviceName(ui.mapDevice));
      break;
    }
    case 'map-side':
      ui.mapSide = target.dataset.side === 'back' ? 'back' : 'front';
      renderAll({ preserveFocus: `[data-action="map-side"][data-side="${ui.mapSide}"]` });
      break;
    case 'pick-zone': {
      const zoneId = target.dataset.zoneId;
      if (!zoneId || !isZoneId(zoneId)) break;
      openLogDialog({ zoneId, deviceType: ui.mapDevice });
      break;
    }
    case 'heat-scope': {
      const scope = target.dataset.scope || 'all';
      ui.heatScope = scope === 'all' || getActiveDeviceTypes().includes(scope) ? scope : 'all';
      renderAll({ preserveFocus: `[data-action="heat-scope"][data-scope="${ui.heatScope}"]` });
      break;
    }
    case 'heat-window': {
      const raw = target.dataset.window;
      const days = raw === 'all' ? null : Number(raw);
      if (!HEAT_WINDOWS.includes(days)) break;
      ui.heatWindow = days;
      renderAll({ preserveFocus: `[data-action="heat-window"][data-window="${raw}"]` });
      break;
    }
    case 'analytics-tab':
      activateAnalyticsTab(target.dataset.tab);
      break;
    case 'analytics-jump':
      activateAnalyticsTab(target.dataset.tab, { focusPanel: true });
      break;
    case 'analytics-device': {
      const device = target.dataset.device;
      if (WEAR_DEVICE_TYPES.includes(device)) ui.analyticsDevice = device;
      renderAll({ preserveFocus: `[data-action="analytics-device"][data-device="${ui.analyticsDevice}"]` });
      break;
    }
    case 'skin-period': {
      const months = Number(target.dataset.months);
      if (!CONCERN_WINDOWS.includes(months)) break;
      ui.analyticsSkinMonths = months;
      renderAll({ preserveFocus: `[data-action="skin-period"][data-months="${months}"]` });
      announce(t(`analytics.skin.months${months}`));
      break;
    }
    case 'quick-log':
      await quickLogInjection();
      break;
    case 'pick-rec':
      handlePickRec(target);
      break;
    case 'end-placement':
      if (target.dataset.id) openEndDialog(target.dataset.id);
      break;
    case 'edit-placement':
      if (target.dataset.id) openEditDialog(target.dataset.id);
      break;
    case 'delete-placement':
      if (target.dataset.id) openDeleteDialog(target.dataset.id);
      break;
    case 'history-more':
      ui.historyLimit += 20;
      renderAll({ preserveFocus: '[data-action="history-more"]' });
      if (!app.querySelector('[data-action="history-more"]')) app.focus({ preventScroll: true });
      break;
    case 'set-language':
      await setLanguageAction(target.dataset.lang);
      break;
    case 'zones-standard':
      state.settings.visibleZones = [...STANDARD_ZONE_IDS];
      state.settings.preset = presetForZoneIds(state.settings.visibleZones);
      await persistState();
      renderAll({ preserveFocus: '[data-action="zones-standard"]' });
      break;
    case 'enable-notifications':
      await requestNotifications();
      break;
    case 'test-notification':
      await sendTestNotification();
      break;
    case 'export-json':
      await exportJsonFile();
      break;
    case 'export-sokeri':
      await exportSokeriFile();
      break;
    case 'export-csv':
      await exportCsvFile();
      break;
    case 'print-summary':
      preparePrintSummary();
      try {
        window.print();
      } catch {
        showToast(t('errors.actionFailed'));
      }
      break;
    case 'import-json': {
      const input = document.getElementById('import-file');
      if (input) input.click();
      break;
    }
    case 'load-demo':
      await loadDemoData();
      break;
    case 'remove-demo':
      await removeDemoData();
      break;
    case 'reset-settings':
      openResetDialog();
      break;
    case 'delete-all-step1':
      openDeleteAllStep1();
      break;
    case 'dismiss-due':
      ui.dismissDueBanner = true;
      renderBanners();
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Event listeners
// ---------------------------------------------------------------------------

let listenersAttached = false;

function onSkipLinkClick(event) {
  if (!app) return;
  event.preventDefault();
  app.focus({ preventScroll: true });
  app.scrollIntoView({ block: 'start' });
}

function onAppClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const zoneEl = target.closest('.map-zone[data-zone-id]');
  if (zoneEl && ui.view === 'map' && ui.mapMode === 'log' && state.settings.onboarded) {
    if (dialogEl.open) return;
    event.preventDefault();
    const zoneId = zoneEl.getAttribute('data-zone-id');
    if (zoneId && isZoneId(zoneId)) openLogDialog({ zoneId, deviceType: ui.mapDevice });
    return;
  }
  const actionEl = target.closest('[data-action]');
  if (actionEl) {
    if (actionEl.tagName === 'A') event.preventDefault();
    void handleActionClick(actionEl);
  }
}

function onAppKeydown(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const zoneEl = target.closest('.map-zone[data-zone-id]');
  if (zoneEl && (event.key === 'Enter' || event.key === ' ') && ui.view === 'map' && ui.mapMode === 'log' && state.settings.onboarded) {
    event.preventDefault();
    const zoneId = zoneEl.getAttribute('data-zone-id');
    if (zoneId && isZoneId(zoneId)) openLogDialog({ zoneId, deviceType: ui.mapDevice });
    return;
  }
  const tabEl = target.closest('[role="tab"]');
  if (tabEl && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const tabs = [...app.querySelectorAll('[role="tab"]')];
    if (tabs.length === 0) return;
    let index = tabs.indexOf(tabEl);
    if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = tabs.length - 1;
    else if (event.key === 'ArrowRight') index = (index + 1) % tabs.length;
    else index = (index - 1 + tabs.length) % tabs.length;
    const next = tabs[index];
    const tab = next.dataset.tab;
    activateAnalyticsTab(tab);
    if (tab && ANALYTICS_TAB_KEYS[tab]) announce(t(ANALYTICS_TAB_KEYS[tab]));
  }
}

async function onAppChange(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const fileInput = target.closest('[data-import-file]');
  if (fileInput) {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    await handleImportFile(file);
    return;
  }

  const sortSelect = target.closest('[data-analytics-sort]');
  if (sortSelect) {
    ui.analyticsZoneSort = ['avg', 'n', 'early', 'zone'].includes(sortSelect.value) ? sortSelect.value : 'avg';
    renderAll({ preserveFocus: '#zone-sort' });
    return;
  }

  const settingEl = target.closest('[data-setting]');
  if (settingEl) {
    await handleSettingChange(settingEl);
    return;
  }

  if (target.matches('[data-onboarding-device]')) {
    const draft = ensureOnboardingDraft();
    const type = target.getAttribute('data-onboarding-device');
    if (DEVICE_TYPES.includes(type)) draft.devices[type] = target.checked;
    return;
  }
  if (target.matches('[data-onboarding-ack]')) {
    const draft = ensureOnboardingDraft();
    draft.acknowledged = target.checked;
    if (target.checked) {
      const errorEl = document.getElementById('onb-error');
      if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }
    }
    return;
  }

  const placementForm = target.closest('form.placement-form');
  if (placementForm) onPlacementFormChange(placementForm, target);
}

function onAppInput(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const placementForm = target.closest('form.placement-form');
  if (placementForm && target.name === 'start') updateStartHint(placementForm);
}

async function onAppSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.id === 'suggestions-form') {
    event.preventDefault();
    await saveSuggestionsForm(form);
    return;
  }
  if (form.classList.contains('placement-form')) {
    event.preventDefault();
    await handlePlacementSubmit(form, { mode: 'create' });
  }
}

function onDialogClick(event) {
  const actionEl = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (!actionEl) return;
  void handleActionClick(actionEl);
}

function onDialogChange(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const form = target.closest('form');
  if (form && form.classList.contains('placement-form')) onPlacementFormChange(form, target);
  if (target.name === 'importMode') {
    updateImportModeUI(target.value === 'replace' ? 'replace' : 'merge');
  }
}

function onDialogInput(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const form = target.closest('form.placement-form');
  if (form && target.name === 'start') updateStartHint(form);
}

async function onDialogSubmit(event) {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !dialogState.onSubmit) return;
  const handler = dialogState.onSubmit;
  try {
    const result = await handler(form);
    if (result !== false && dialogEl.open) closeDialog();
  } catch {
    showDialogError(form, t('errors.generic'));
  }
}

function onToastClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.closest('[data-toast-close]')) {
    hideToast();
    return;
  }
  const actionBtn = target.closest('[data-toast-action]');
  if (actionBtn) {
    const handler = toastHandler;
    hideToast();
    if (handler) {
      Promise.resolve(handler()).catch(() => showToast(t('errors.actionFailed')));
    }
  }
}

function onVisibilityChange() {
  if (document.hidden) return;
  updateBannersOnly();
  updateLiveCounters();
  void checkReminders();
}

function attachListeners() {
  if (listenersAttached) return;
  listenersAttached = true;
  window.addEventListener('hashchange', handleRoute);
  window.addEventListener('beforeprint', preparePrintSummary);
  document.addEventListener('visibilitychange', onVisibilityChange);
  try {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (state.settings.theme === 'auto') applyPreferences();
    };
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  } catch {
    // Match media is optional.
  }
  skipEl.addEventListener('click', onSkipLinkClick);
  appShell.addEventListener('click', onAppClick);
  app.addEventListener('keydown', onAppKeydown);
  app.addEventListener('change', onAppChange);
  app.addEventListener('input', onAppInput);
  app.addEventListener('submit', onAppSubmit);
  dialogEl.addEventListener('click', onDialogClick);
  dialogEl.addEventListener('change', onDialogChange);
  dialogEl.addEventListener('input', onDialogInput);
  dialogEl.addEventListener('submit', onDialogSubmit);
  dialogEl.addEventListener('close', handleDialogClosed);
  toastEl.addEventListener('click', onToastClick);
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(location.protocol)) return;
  try {
    await navigator.serviceWorker.register('./sw.js', { scope: './' });
  } catch {
    // The app still works online; offline support and notifications need a secure context and a server.
  }
}

function startTicker() {
  if (ui.tickTimer) clearInterval(ui.tickTimer);
  ui.tickTimer = setInterval(() => {
    if (!state.settings.onboarded) return;
    updateBannersOnly();
    updateLiveCounters();
    void checkReminders();
  }, 60000);
}

async function init() {
  let notice = null;
  try {
    await initStorage();
  } catch {
    // getStorageMode() reports the fallback.
  }
  ui.storageMode = getStorageMode();

  let stored = null;
  try {
    stored = await readStoredState();
  } catch {
    stored = null;
  }

  if (stored) {
    const parsed = parseStoredRaw(stored.raw);
    if (!parsed.ok) {
      archiveCorruptState(stored.raw);
      state = createInitialState();
      notice = { key: 'storage.corrupt' };
    } else {
      const repaired = repairStoredState(parsed.value, { now: safeNow() });
      if (repaired.ok) {
        state = repaired.state;
        if (stored.recovered && repaired.dropped > 0) notice = { key: 'storage.recoveredDropped', vars: { n: repaired.dropped } };
        else if (stored.recovered) notice = { key: 'storage.recovered' };
        else if (repaired.dropped > 0) notice = { key: 'storage.droppedRecords', vars: { n: repaired.dropped } };
      } else {
        archiveCorruptState(stored.raw);
        state = createInitialState();
        notice = { key: repaired.code === 'newer' ? 'storage.newer' : 'storage.corrupt' };
      }
    }
  }

  ui.storageMode = getStorageMode();
  ui.writeFailed = false;
  ui.startupNotice = notice;
  setLanguage(state.settings.language);
  applyPreferences();

  if (!location.hash) {
    try {
      history.replaceState(null, '', '#/map');
    } catch {
      location.hash = '#/map';
    }
  }
  ui.view = state.settings.onboarded ? getHashView() : 'onboarding';

  attachListeners();
  renderAll();
  void registerServiceWorker();
  void checkReminders();
  if (notice) showToast(t(notice.key, notice.vars || {}), { duration: 9000 });
  startTicker();
}

init().catch(() => {
  try {
    app.innerHTML = `<section class="card empty-card"><h1>${esc(t('app.name'))}</h1><p>${esc(t('errors.generic'))}</p></section>`;
  } catch {
    // Nothing more can be done without a working document.
  }
});

