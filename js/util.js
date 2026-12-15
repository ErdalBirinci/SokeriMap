// Small, dependency-free helpers shared by UI and pure modules.

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape a value for safe use in HTML text and quoted attributes. */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

export function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function round(value, decimals = 1) {
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

/** Add a suggestion to a list, case-insensitively, keeping the list bounded. */
export function addSuggestion(list, value, maxItems = 40, maxLength = 80) {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
  if (!clean) return list;
  const key = clean.toLocaleLowerCase();
  if (list.some((item) => item.toLocaleLowerCase() === key)) return list;
  return [...list, clean].slice(-maxItems);
}

/** Make a stable identifier without relying on a server or a crypto API. */
export function uid(prefix = 'p') {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}

export function deepClone(value) {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fall through to JSON for plain data.
    }
  }
  return JSON.parse(JSON.stringify(value));
}

/** Truncate text for narrow SVG labels. The full text stays in <title> and tables. */
export function truncate(text, max = 24) {
  const clean = String(text ?? '');
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1))}…`;
}

function pad2(number) {
  return String(number).padStart(2, '0');
}

/** Convert a Date to the value format used by <input type="datetime-local"> (local time). */
export function toLocalInputValue(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Parse a datetime-local value as local time. Returns null when invalid. */
export function fromLocalInputValue(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function startOfLocalMonth(dateInput) {
  const date = new Date(dateInput);
  return new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0);
}

export function monthKey(dateInput) {
  const date = new Date(dateInput);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

/** Turn plain text into a safe file name fragment. */
export function fileStamp(dateInput = new Date()) {
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return 'export';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

