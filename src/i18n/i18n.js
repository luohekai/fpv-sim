// Lightweight reactive i18n helper supporting zh-TW (default) and en

import { TRANSLATIONS } from './translations.js';

const SUPPORTED_LOCALES = ['zh-TW', 'en'];
let currentLocale = 'zh-TW';
const listeners = new Set();

export function normalizeLocale(locale) {
  if (locale === 'en' || (typeof locale === 'string' && locale.toLowerCase().startsWith('en'))) {
    return 'en';
  }
  return 'zh-TW';
}

export function getLocale() {
  return currentLocale;
}

export function t(key, fallback = '') {
  const table = TRANSLATIONS[currentLocale] || TRANSLATIONS['zh-TW'];
  if (key in table) return table[key];
  if (key in TRANSLATIONS.en) return TRANSLATIONS.en[key];
  return fallback || key;
}

export function applyTranslations(root = (typeof document !== 'undefined' ? document : null)) {
  if (!root) return;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLocale === 'zh-TW' ? 'zh-Hant-TW' : 'en';
    document.title = t('metaTitle');
  }

  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });

  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key));
  });

  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key));
  });
}

export function setLocale(locale) {
  const next = SUPPORTED_LOCALES.includes(locale) ? locale : normalizeLocale(locale);
  if (next === currentLocale) {
    applyTranslations();
    return currentLocale;
  }
  currentLocale = next;
  applyTranslations();
  for (const fn of listeners) {
    try {
      fn(currentLocale);
    } catch {
      // Ignore individual listener errors
    }
  }
  return currentLocale;
}

export function toggleLocale() {
  return setLocale(currentLocale === 'zh-TW' ? 'en' : 'zh-TW');
}

export function onLocaleChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}
