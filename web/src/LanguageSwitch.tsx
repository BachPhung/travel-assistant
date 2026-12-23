import { setLanguage, useLanguage, useMessages } from './i18n/language.ts';
import { LANGUAGES, LANGUAGE_CODES } from './i18n/languages.ts';

/** One button per language the interface speaks, each named in its own words */
export function LanguageSwitch() {
  const current = useLanguage();
  const t = useMessages();
  return (
    <div className="language-switch" role="group" aria-label={t.language.label}>
      {LANGUAGE_CODES.map((code) => (
        <button
          key={code}
          className="quiet"
          lang={code}
          aria-label={LANGUAGES[code].name}
          title={LANGUAGES[code].name}
          aria-pressed={code === current}
          onClick={() => setLanguage(code)}
        >
          {LANGUAGES[code].short}
        </button>
      ))}
    </div>
  );
}
