import hi from './hi';
import ps from './ps';
import roman from './roman';
import sd from './sd';
import skr from './skr';
import ur from './ur';

/** One dictionary per language, keyed by the English text shown in the app. */
export const DICTS: Record<string, Record<string, string>> = { ur, roman, hi, ps, skr, sd };
