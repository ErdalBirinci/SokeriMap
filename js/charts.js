// Hand-written inline SVG charts. Every chart is paired with a visible table or description in the app.
// All labels and values are escaped before they enter the SVG markup.

import { esc, truncate } from './util.js';

/**
 * Horizontal bar chart for already-filtered items (minimum sample applied by the caller).
 * items: [{ key, label, value, display, n }]
 */
export function barChartSvg({ items = [], ariaLabel = '', tone = 'teal', maxValue = null } = {}) {
  const width = 660;
  const rowH = 44;
  const top = 10;
  const bottom = 8;
  const labelW = 196;
  const trackX = 210;
  const trackW = 366;
  const valueX = 589;
  const barH = 24;
  const height = top + Math.max(1, items.length) * rowH + bottom;
  const max = Math.max(1, Number(maxValue) || 0, ...items.map((item) => Number(item.value) || 0));

  const rows = items.map((item, index) => {
    const y = top + index * rowH;
    const cy = y + rowH / 2;
    const value = Math.max(0, Number(item.value) || 0);
    const barW = value <= 0 ? 0 : Math.max(3, (value / max) * trackW);
    const fullLabel = String(item.label ?? '');
    const clipped = truncate(fullLabel, 28);
    return `
      <g class="bar-row">
        <title>${esc(fullLabel)}: ${esc(item.display ?? '')} (n = ${esc(item.n ?? '')})</title>
        <text class="bar-label" x="${labelW}" y="${cy + 4}" text-anchor="end">${esc(clipped)}</text>
        <rect class="bar-track" x="${trackX}" y="${cy - barH / 2}" width="${trackW}" height="${barH}" rx="${barH / 2}"/>
        ${barW > 0 ? `<rect class="bar-fill bar-fill-${tone === 'amber' ? 'amber' : 'teal'}" x="${trackX}" y="${cy - barH / 2}" width="${barW.toFixed(2)}" height="${barH}" rx="${Math.min(barH / 2, barW / 2)}"/>` : ''}
        <text class="bar-value" x="${valueX}" y="${cy + 4}">${esc(item.display ?? '')}</text>
      </g>`;
  }).join('');

  return `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}" preserveAspectRatio="xMinYMin meet">
    <title>${esc(ariaLabel)}</title>
    <line class="chart-axis" x1="${trackX}" y1="${top}" x2="${trackX}" y2="${height - bottom}" aria-hidden="true"/>
    ${rows}
  </svg>`;
}

function concernLevel(count) {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 4) return 3;
  return 4;
}

/**
 * Grid of counts by zone (rows) and month (columns). Numbers are printed in each cell,
 * so the grid does not depend on colour.
 * rows: [{ zoneId, total, byMonth: { [monthKey]: count } }]
 */
export function concernGridSvg({ rows = [], monthKeys = [], monthLabels = [], zoneLabel = (id) => id, totalLabel = '', ariaLabel = '' } = {}) {
  const left = 8;
  const labelW = 178;
  const cellW = 46;
  const cellH = 32;
  const rowGap = 4;
  const top = 34;
  const totalW = 52;
  const width = left + labelW + monthKeys.length * cellW + totalW + 8;
  const height = top + Math.max(1, rows.length) * (cellH + rowGap) + 8;

  const header = monthLabels.map((label, index) => {
    const cx = left + labelW + index * cellW + cellW / 2;
    return `<text class="concern-month" x="${cx}" y="19" text-anchor="middle">${esc(label)}</text>`;
  }).join('');
  const totalHeaderX = left + labelW + monthKeys.length * cellW + totalW / 2;
  const totalHeader = `<text class="concern-month" x="${totalHeaderX}" y="19" text-anchor="middle">${esc(totalLabel)}</text>`;

  const body = rows.map((row, rowIndex) => {
    const y = top + rowIndex * (cellH + rowGap);
    const fullLabel = String(zoneLabel(row.zoneId) ?? row.zoneId);
    const cells = monthKeys.map((key, colIndex) => {
      const count = Number(row.byMonth && row.byMonth[key]) || 0;
      const x = left + labelW + colIndex * cellW + 2;
      const level = concernLevel(count);
      return `
        <g>
          <rect class="concern-cell concern-level-${level}" x="${x}" y="${y}" width="${cellW - 4}" height="${cellH}" rx="6"/>
          ${count > 0 ? `<text class="concern-count" x="${x + (cellW - 4) / 2}" y="${y + cellH / 2 + 4}" text-anchor="middle">${count}</text>` : ''}
        </g>`;
    }).join('');
    const totalX = left + labelW + monthKeys.length * cellW + totalW / 2;
    return `
      <g>
        <title>${esc(fullLabel)}: ${esc(row.total)}</title>
        <text class="concern-label" x="${left + labelW - 10}" y="${y + cellH / 2 + 4}" text-anchor="end">${esc(truncate(fullLabel, 25))}</text>
        ${cells}
        <text class="concern-total" x="${totalX}" y="${y + cellH / 2 + 4}" text-anchor="middle">${esc(row.total)}</text>
      </g>`;
  }).join('');

  return `<svg class="chart-svg concern-grid" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}" preserveAspectRatio="xMinYMin meet">
    <title>${esc(ariaLabel)}</title>
    ${header}
    ${totalHeader}
    ${body}
  </svg>`;
}

