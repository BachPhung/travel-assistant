import { en, type Messages } from './en.ts';
import { vi } from './vi.ts';

type Entry = { name: string; short: string; messages: Messages };

/**
 * Every language the interface speaks. To add one: write its dictionary, add it here, and follow
 * the compiler to places.ts for the names it lacks. `name` is the language in its own words.
 */
export const LANGUAGES = {
  en: { name: 'English', short: 'EN', messages: en },
  vi: { name: 'Tiếng Việt', short: 'VI', messages: vi },
} satisfies Record<string, Entry>;

export type Language = keyof typeof LANGUAGES;

export const DEFAULT_LANGUAGE = 'en' satisfies Language;

const isLanguage = (tag: string): tag is Language => Object.hasOwn(LANGUAGES, tag);

export const LANGUAGE_CODES = Object.keys(LANGUAGES).filter(isLanguage);

/**
 * The language to show: the visitor's stored choice, else the first language their browser prefers
 * that we speak ("vi-VN" counts as "vi"), else English.
 */
export function pickLanguage(stored: string | null, preferred: readonly string[]): Language {
  if (stored !== null && isLanguage(stored)) return stored;
  const spoken = preferred
    .flatMap((tag) => [tag, tag.split('-')[0] ?? tag]) // the exact tag first, then the language alone
    .find(isLanguage);
  return spoken ?? DEFAULT_LANGUAGE;
}
