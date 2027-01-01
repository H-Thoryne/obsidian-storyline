/**
 * Interface translation.
 *
 * The English source text doubles as the lookup key, so English needs no
 * dictionary and a missing translation falls back to readable English:
 *
 *     tr('Add scene')
 *     tr('Moved {count} scenes to {act}', { count, act })
 *
 * To add a language, create a dictionary next to `hu.ts` and register it in
 * DICTIONARIES and UI_LANGUAGE_OPTIONS.
 *
 * Only translate text at the point where it is displayed. Values that are saved
 * to notes or settings, compared, or used as keys must stay in English.
 */
import { getLanguage } from 'obsidian';
import { HU } from './hu';

export type UiLanguage = 'en' | 'hu';
/** `'auto'` follows the language Obsidian itself is set to. */
export type UiLanguageSetting = 'auto' | UiLanguage;
export type TranslationVars = Record<string, string | number | boolean | null | undefined>;

const DICTIONARIES: Record<UiLanguage, Readonly<Record<string, string>> | null> = {
    en: null,
    hu: HU,
};

/** Language names are listed in their own language, so they are never translated. */
export const UI_LANGUAGE_OPTIONS: ReadonlyArray<{ value: UiLanguage; label: string }> = [
    { value: 'en', label: 'English' },
    { value: 'hu', label: 'Magyar' },
];

let currentLanguage: UiLanguage = 'en';

export function resolveUiLanguage(setting: string | undefined, appLanguage: string): UiLanguage {
    const isSupported = (code: string): code is UiLanguage => UI_LANGUAGE_OPTIONS.some(option => option.value === code);
    if (setting && isSupported(setting)) return setting;
    const base = appLanguage.toLowerCase().split(/[-_]/)[0];
    return isSupported(base) ? base : 'en';
}

export function setUiLanguage(setting: string | undefined): void {
    currentLanguage = resolveUiLanguage(setting, getLanguage());
}

/** Locale for dates in the interface; `undefined` keeps the system locale. */
export function getUiLocale(): string | undefined {
    return currentLanguage === 'en' ? undefined : currentLanguage;
}

/** Translate `text`, then fill its `{name}` placeholders from `vars`. */
export function tr(text: string, vars?: TranslationVars): string {
    const dictionary = DICTIONARIES[currentLanguage];
    const translated = dictionary && Object.prototype.hasOwnProperty.call(dictionary, text) ? dictionary[text] : text;
    if (!vars) return translated;
    return translated.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : placeholder);
}

/**
 * Translate `text` and capitalize the result. Used for "Characters" as a count
 * unit: some languages use a different word for it than for the people in a story,
 * which is what the capitalized key 'Characters' means.
 */
export function trCapitalized(text: string): string {
    const translated = tr(text);
    return translated.charAt(0).toUpperCase() + translated.slice(1);
}

/**
 * Translate a generated structure label such as "Act 2" or "Chapter 3: Title".
 * Board columns and groups use the English form as their key, so the key stays
 * as it is and only the displayed text goes through here.
 */
export function trStructureLabel(label: string): string {
    const match = label.match(/^(Act|Chapter) (\S+?)((?: —|:) .*)?$/s);
    if (!match) return tr(label);
    const [, kind, number, rest = ''] = match;
    return (kind === 'Act' ? tr('Act {n}', { n: number }) : tr('Chapter {n}', { n: number })) + rest;
}
