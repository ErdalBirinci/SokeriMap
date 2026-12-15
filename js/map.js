// Hand-written inline SVG body map. Interactive in log mode; decorative statistics + list
// alternative in heatmap mode. The map never relies on colour alone: zones carry labels,
// numbers, badges and patterns, and every view has a list/table equivalent.

import { ZONE_BY_VIEW } from './zones.js';
import { t, formatDate } from './i18n.js';
import { esc } from './util.js';
import { heatLevel } from './rotation.js';

const MAP_VIEWBOX = '0 0 320 680';

// Single silhouette path (torso, hips, legs, feet). Arms are drawn behind it with thick strokes.
const BODY_PATH = [
  'M132 76',
  'C112 80 99 94 96 114',
  'C90 142 88 176 88 204',
  'C88 240 88 290 90 318',
  'C92 332 88 342 86 356',
  'C84 372 86 390 88 408',
  'C88 440 92 470 94 500',
  'C94 520 92 540 94 556',
  'C92 574 92 592 96 610',
  'C98 624 100 634 106 642',
  'L100 650',
  'C98 654 100 658 106 658',
  'L122 658',
  'C126 656 126 650 124 644',
  'C122 638 120 632 124 626',
  'C130 622 140 622 146 622',
  'C150 616 150 604 150 588',
  'C150 574 152 562 156 556',
  'C156 544 156 532 156 520',
  'C156 490 158 460 158 432',
  'C158 418 160 410 160 402',
  'C160 410 162 418 162 432',
  'C162 460 164 490 164 520',
  'C164 532 164 544 164 556',
  'C168 562 170 574 170 588',
  'C170 604 170 616 174 622',
  'C180 622 190 622 196 626',
  'C200 632 198 638 196 644',
  'C194 650 194 656 198 658',
  'L214 658',
  'C220 658 222 654 220 650',
  'L214 642',
  'C220 634 222 624 224 610',
  'C228 592 228 574 226 556',
  'C228 540 226 520 226 500',
  'C228 470 232 440 232 408',
  'C234 390 236 372 234 356',
  'C232 342 228 332 230 318',
  'C232 290 232 240 232 204',
  'C232 176 230 142 224 114',
  'C221 94 208 80 188 76',
  'Z',
].join(' ');

const LEFT_ARM = 'M102 116 C78 130 66 166 60 206 C55 240 55 272 62 304';
const RIGHT_ARM = 'M218 116 C242 130 254 166 260 206 C265 240 265 272 258 304';

const HEAT_LEVELS = [0, 1, 2, 3, 4, 5];

function patternDefs(prefix) {
  return `
  <defs>
    <pattern id="${prefix}-heat-1" width="9" height="9" patternUnits="userSpaceOnUse">
      <rect width="9" height="9" fill="#D9ECE6"/>
      <circle cx="2.2" cy="2.2" r="0.9" fill="#4E9B8D" opacity="0.55"/>
      <circle cx="6.7" cy="6.7" r="0.9" fill="#4E9B8D" opacity="0.55"/>
    </pattern>
    <pattern id="${prefix}-heat-2" width="7" height="7" patternUnits="userSpaceOnUse">
      <rect width="7" height="7" fill="#B2DCD0"/>
      <path d="M-1 8 8 -1" stroke="#3C8D7F" stroke-width="1"/>
    </pattern>
    <pattern id="${prefix}-heat-3" width="6" height="6" patternUnits="userSpaceOnUse">
      <rect width="6" height="6" fill="#7CC3B3"/>
      <path d="M-1 7 7 -1 M-1 1 1 -1 M5 7 7 5" stroke="#1D645C" stroke-width="1.1"/>
    </pattern>
    <pattern id="${prefix}-heat-4" width="6" height="6" patternUnits="userSpaceOnUse">
      <rect width="6" height="6" fill="#2E7D72"/>
      <path d="M-1 7 7 -1 M7 7 -1 -1" stroke="#D6EFE9" stroke-width="0.9" opacity="0.8"/>
    </pattern>
    <pattern id="${prefix}-heat-5" width="5" height="5" patternUnits="userSpaceOnUse">
      <rect width="5" height="5" fill="#134F49"/>
      <path d="M-1 6 6 -1 M6 6 -1 -1" stroke="#F2FBF8" stroke-width="1" opacity="0.85"/>
    </pattern>
    <pattern id="${prefix}-flag" width="8" height="8" patternUnits="userSpaceOnUse">
      <path d="M0 8 8 0" stroke="#8A4B28" stroke-width="1.6" opacity="0.55"/>
    </pattern>
  </defs>`;
}

function armMarkup() {
  return `
    <g class="map-arms" aria-hidden="true">
      <path class="limb-outline" fill="none" d="${LEFT_ARM}"/>
      <path class="limb-outline" fill="none" d="${RIGHT_ARM}"/>
      <circle class="limb-hand-outline" cx="64" cy="316" r="15"/>
      <circle class="limb-hand-outline" cx="256" cy="316" r="15"/>
      <path class="limb-fill" fill="none" d="${LEFT_ARM}"/>
      <path class="limb-fill" fill="none" d="${RIGHT_ARM}"/>
      <circle class="limb-hand-fill" cx="64" cy="316" r="12"/>
      <circle class="limb-hand-fill" cx="256" cy="316" r="12"/>
    </g>`;
}

function silhouette(view) {
  return `
    <g class="map-silhouette" aria-hidden="true">
      ${armMarkup()}
      <path class="body-shape" d="${BODY_PATH}"/>
      <rect class="body-shape" x="148" y="57" width="24" height="26" rx="7"/>
      <ellipse class="body-shape" cx="160" cy="35" rx="23" ry="27"/>
      ${view === 'back' ? '<path class="body-detail" d="M160 104 C156 170 156 250 160 336"/><path class="body-detail" d="M116 150 C132 160 144 166 158 168 M204 150 C188 160 176 166 162 168"/>' : ''}
    </g>`;
}

function zoneAriaLog(zone, state) {
  const full = t(zone.labelKey);
  const stat = state && state.stat;
  if (!state || !stat) return full;
  const parts = [];
  const special = state.recommendedRank || state.resting || state.flagged || state.active;
  if (!special) parts.push(t('map.stateReady'));
  if (state.recommendedRank) parts.push(t('map.stateRecommended', { rank: state.recommendedRank }));
  if (state.active) parts.push(t('map.stateActive'));
  if (state.resting) parts.push(t('map.stateRest', { days: stat.restDays ?? 0 }));
  if (state.flagged) parts.push(t('map.stateFlagged'));
  if (stat.lastUsedMs === null) {
    parts.push(t('map.stateNeverUsed'));
  } else {
    parts.push(t('map.stateLastUsed', { date: formatDate(stat.lastUsedMs) }));
  }
  parts.push(t('map.stateUses', { n30: stat.uses30, n90: stat.uses90 }));
  return t('map.zoneAria', { zone: full, state: parts.join(' ') });
}

function logZoneMarkup(zone, state, prefix) {
  const classes = ['map-zone'];
  const cx = zone.x + zone.w / 2;
  const cy = zone.y + zone.h / 2;
  if (state.recommendedRank) classes.push('is-recommended');
  if (state.resting) classes.push('is-rest');
  if (state.flagged) classes.push('is-flagged');
  if (state.active) classes.push('is-active');

  const status = state.active ? t('map.inUseTag') : state.resting ? t('map.restTag') : '';
  const labelY = status ? cy + 0.5 : cy + 3.5;
  const label = t(zone.shortKey);
  const visibleParts = [label];
  if (status) visibleParts.push(status);
  if (state.recommendedRank) visibleParts.push(String(state.recommendedRank));
  if (state.flagged) visibleParts.push('!');
  const aria = `${visibleParts.join(' ')}. ${zoneAriaLog(zone, state)}`;

  let badges = '';
  if (state.recommendedRank) {
    const bx = zone.x + zone.w - 11;
    const by = zone.y + 11;
    badges += `<g class="map-badge rank-badge" aria-hidden="true"><circle cx="${bx}" cy="${by}" r="9.5"/><text x="${bx}" y="${by + 3.6}">${state.recommendedRank}</text></g>`;
  }
  if (state.flagged) {
    const fx = zone.x + 12;
    const fy = zone.y + 12;
    badges += `<g class="map-badge flag-badge" aria-hidden="true"><circle cx="${fx}" cy="${fy}" r="8.5"/><text x="${fx}" y="${fy + 3.6}">!</text></g>`;
  }

  return `
    <g class="${classes.join(' ')}" data-zone-id="${zone.id}" tabindex="0" role="button" aria-label="${esc(aria)}">
      <rect class="zone-rect" x="${zone.x}" y="${zone.y}" width="${zone.w}" height="${zone.h}" rx="${zone.rx}"/>
      ${state.flagged ? `<rect class="zone-flag-pattern" x="${zone.x}" y="${zone.y}" width="${zone.w}" height="${zone.h}" rx="${zone.rx}" fill="url(#${prefix}-flag)" aria-hidden="true"/>` : ''}
      <text class="zone-label" x="${cx}" y="${labelY}" text-anchor="middle" aria-hidden="true">${esc(label)}</text>
      ${status ? `<text class="zone-status" x="${cx}" y="${cy + 12}" text-anchor="middle" aria-hidden="true">${esc(status)}</text>` : ''}
      ${badges}
    </g>`;
}

function heatZoneMarkup(zone, count, prefix) {
  const level = heatLevel(count);
  const cx = zone.x + zone.w / 2;
  const cy = zone.y + zone.h / 2;
  const label = esc(t(zone.shortKey));
  const aria = t('map.heatAria', { zone: t(zone.labelKey), uses: count });
  const fill = level === 0 ? '#F4F2EC' : `url(#${prefix}-heat-${level})`;
  const textClass = level >= 4 ? 'heat-text-light' : 'heat-text-dark';

  return `
    <g class="map-zone heat-zone heat-level-${level}" role="img" aria-label="${esc(aria)}">
      <title>${esc(aria)}</title>
      <rect class="zone-rect" x="${zone.x}" y="${zone.y}" width="${zone.w}" height="${zone.h}" rx="${zone.rx}" fill="${fill}"/>
      ${count > 0
        ? `<text class="zone-count ${textClass}" x="${cx}" y="${cy + 1.5}" text-anchor="middle" aria-hidden="true">${count}</text>
           <text class="heat-label ${textClass}" x="${cx}" y="${cy + 15}" text-anchor="middle" aria-hidden="true">${label}</text>`
        : `<text class="zone-label heat-zero-label" x="${cx}" y="${cy + 3.5}" text-anchor="middle" aria-hidden="true">${label}</text>`}
    </g>`;
}

/**
 * Render one side of the body map.
 * mode 'log': states is a Map(zoneId -> {stat, recommendedRank, resting, flagged, active}).
 * mode 'heat': heatCounts is a Map(zoneId -> count).
 */
export function renderBodyMap({
  view = 'front',
  mode = 'log',
  visibleZoneIds = [],
  states = new Map(),
  heatCounts = new Map(),
  idPrefix = 'body',
} = {}) {
  const prefix = String(idPrefix).replace(/[^A-Za-z0-9_-]/g, '') || 'body';
  const visible = new Set(visibleZoneIds);
  const zones = ZONE_BY_VIEW[view] || ZONE_BY_VIEW.front;
  const title = t(view === 'back' ? 'map.backSvgLabel' : 'map.frontSvgLabel');

  const zoneMarkup = zones
    .filter((zone) => visible.has(zone.id))
    .map((zone) => {
      if (mode === 'heat') return heatZoneMarkup(zone, Number(heatCounts.get(zone.id)) || 0, prefix);
      const state = states.get(zone.id) || { stat: null, recommendedRank: null, resting: false, flagged: false, active: false };
      return logZoneMarkup(zone, state, prefix);
    })
    .join('');

  return `
    <svg class="body-map-svg" viewBox="${MAP_VIEWBOX}" role="group" aria-label="${esc(title)}" preserveAspectRatio="xMidYMid meet">
      <title>${esc(title)}</title>
      ${patternDefs(prefix)}
      ${silhouette(view)}
      <g class="map-zones">
        ${zoneMarkup}
      </g>
      ${view === 'front' ? `
      <g class="navel" aria-hidden="true">
        <circle class="navel-ring" cx="160" cy="241" r="11"/>
        <circle class="navel-dot" cx="160" cy="241" r="2.2"/>
      </g>` : ''}
    </svg>`;
}

/** Text + visual legend for log mode. */
export function renderLogLegend() {
  return `
    <ul class="map-legend" aria-label="${esc(t('map.legendTitle'))}">
      <li><span class="legend-rank" aria-hidden="true">1</span><span>${esc(t('map.legendRecommended'))}</span></li>
      <li><span class="legend-rest" aria-hidden="true"></span><span>${esc(t('map.legendRest'))}</span></li>
      <li><span class="legend-flag" aria-hidden="true">!</span><span>${esc(t('map.legendFlagged'))}</span></li>
      <li><span class="legend-tag" aria-hidden="true">${esc(t('map.inUseTag'))}</span><span>${esc(t('map.legendActive'))}</span></li>
    </ul>`;
}

/** Heat legend with colour, pattern and text. */
export function renderHeatLegend() {
  const items = HEAT_LEVELS.map((level) => `
    <li>
      <span class="heat-swatch heat-swatch-${level}" aria-hidden="true"></span>
      <span>${esc(t(`map.heat${level}`))}</span>
    </li>`).join('');
  return `<ul class="heat-legend" aria-label="${esc(t('map.heatLegendTitle'))}">${items}</ul>`;
}

