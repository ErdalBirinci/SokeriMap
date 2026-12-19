// SokeriMap landing page: language switch, header state and gentle reveal animations.
import { LANDING_LANGUAGES, LANDING_TEXT } from './landing-i18n.js';

const STORAGE_KEY = 'sokerimap.landingLang';
const LEGACY_STORAGE_KEY = 'sitemap.landingLang';
const SUPPORTED = LANDING_LANGUAGES.map((lang) => lang.code);
const select = document.getElementById('lang-select');
const header = document.getElementById('site-header');

function readSavedLanguage() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (saved && SUPPORTED.includes(saved)) return saved;
  } catch {
    // Storage may be unavailable; continue with the default language.
  }
  return 'en';
}

function applyLanguage(code) {
  const lang = SUPPORTED.includes(code) ? code : 'en';
  const text = LANDING_TEXT[lang];
  document.documentElement.lang = lang;
  document.title = text['meta.title'];

  const description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute('content', text['meta.description']);

  for (const el of document.querySelectorAll('[data-i18n]')) {
    const value = text[el.dataset.i18n];
    if (typeof value === 'string') el.textContent = value;
  }
  for (const el of document.querySelectorAll('[data-i18n-alt]')) {
    const value = text[el.dataset.i18nAlt];
    if (typeof value === 'string') el.setAttribute('alt', value);
  }
  for (const el of document.querySelectorAll('[data-i18n-aria-label]')) {
    const value = text[el.dataset.i18nAriaLabel];
    if (typeof value === 'string') el.setAttribute('aria-label', value);
  }

  if (select) select.value = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Ignore storage failures; the current page remains translated.
  }
}

if (select) {
  select.addEventListener('change', () => applyLanguage(select.value));
}
applyLanguage(readSavedLanguage());

if (header) {
  const updateHeader = () => header.classList.toggle('is-scrolled', window.scrollY > 12);
  window.addEventListener('scroll', updateHeader, { passive: true });
  updateHeader();
}

if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
    // The page still works online; offline support needs a secure context and a server.
  });
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const reveals = Array.from(document.querySelectorAll('.reveal'));
if (reveals.length > 0 && 'IntersectionObserver' in window && !reduceMotion) {
  document.documentElement.classList.add('reveal-ready');
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -36px 0px' });
  for (const el of reveals) observer.observe(el);
} else {
  for (const el of reveals) el.classList.add('is-visible');
}
