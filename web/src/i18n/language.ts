import { useSyncExternalStore } from 'react';
import type { Messages } from './en.ts';
import { DEFAULT_LANGUAGE, LANGUAGES, pickLanguage, type Language } from './languages.ts';

const STORAGE_KEY = 'language';

let current: Language = DEFAULT_LANGUAGE;
const listeners = new Set<() => void>();

function show(language: Language) {
  current = language;
  document.documentElement.lang = language; // so screen readers and hyphenation use the right one
  listeners.forEach((listener) => listener());
}

function storedChoice(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage refused: follow the browser
  }
}

/**
 * Settles the language before the first render. `preferred` is the browser's list
 * (navigator.languages). What is picked from it is not stored: it follows the browser until the
 * visitor chooses.
 */
export function initLanguage(preferred: readonly string[]) {
  show(pickLanguage(storedChoice(), preferred));
}

export const getLanguage = (): Language => current;

/** Shows the language the visitor chose and keeps it for later visits */
export function setLanguage(language: Language) {
  show(language);
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch (err) {
    console.warn('The language will not be remembered: this browser refused to store it', err);
  }
}

export function onLanguageChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useLanguage = (): Language =>
  useSyncExternalStore(onLanguageChange, getLanguage, getLanguage);

/** The interface's texts in the language being shown */
export const useMessages = (): Messages => LANGUAGES[useLanguage()].messages;
