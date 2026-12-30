import { useSyncExternalStore } from 'react';
import { local } from './storage';
import { DICTS } from './lang';

/**
 * App language. The shared building blocks (text, menus, section titles, buttons, field labels,
 * tabs, chips, notices, toasts, confirm boxes, empty states) pass their text through tr(), so one
 * dictionary per language translates the screens. Names, amounts and anything the user typed are
 * never translated; text missing from a dictionary is shown in English.
 */
export type AppLang = 'en' | 'ur' | 'roman' | 'hi' | 'ps' | 'skr' | 'sd';

export const LANGS: { code: AppLang; name: string; native: string; rtl: boolean }[] = [
  { code: 'en', name: 'English', native: 'English', rtl: false },
  { code: 'ur', name: 'Urdu', native: 'اردو', rtl: true },
  { code: 'roman', name: 'Roman Urdu', native: 'Roman Urdu', rtl: false },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', rtl: false },
  { code: 'ps', name: 'Pashto', native: 'پښتو', rtl: true },
  { code: 'skr', name: 'Saraiki', native: 'سرائیکی', rtl: true },
  { code: 'sd', name: 'Sindhi', native: 'سنڌي', rtl: true },
];
const CODES = LANGS.map((l) => l.code);

const KEY = 'kaarobarly.lang';
let lang: AppLang = 'en';
const listeners = new Set<() => void>();

local
  .get<AppLang>(KEY)
  .then((v) => {
    if (v && v !== 'en' && CODES.includes(v)) {
      lang = v;
      listeners.forEach((l) => l());
    }
  })
  .catch(() => {});

export function setLang(next: AppLang) {
  lang = next;
  void local.set(KEY, next);
  listeners.forEach((l) => l());
}
export const getLang = () => lang;
export const isRtl = () => LANGS.find((l) => l.code === lang)?.rtl ?? false;
export function useLang(): AppLang {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => lang,
  );
}

/** Translate fixed UI text into the chosen language; anything not in the dictionary is shown as is. */
export function tr(s: string): string;
export function tr(s: string | undefined): string | undefined;
export function tr(s: string | undefined) {
  if (lang === 'en' || !s) return s;
  const d = DICTS[lang];
  if (!d) return s;
  const hit = d[s];
  if (hit) return hit;
  const t = s.trim();
  if (t === s || !t) return s;
  const h = d[t];
  return h ? s.replace(t, h) : s;
}

/** tr() for React children: plain strings (and strings inside arrays) are translated, the rest is left alone. */
export function trNode<T>(c: T): T {
  if (lang === 'en') return c;
  if (typeof c === 'string') return tr(c) as T;
  if (Array.isArray(c)) return c.map((x) => (typeof x === 'string' ? tr(x) : x)) as T;
  return c;
}
