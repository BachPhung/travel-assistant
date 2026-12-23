import { CityCarousel } from './CityCarousel.tsx';
import { failureText, type Failure } from './i18n/failure-text.ts';
import { useMessages } from './i18n/language.ts';
import { GUIDES } from './i18n/places.ts';
import { LanguageSwitch } from './LanguageSwitch.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import './landing.css';

type Props = { error?: Failure; onSignIn: () => void };

export function Landing({ error, onSignIn }: Props) {
  const t = useMessages();
  return (
    <div className="landing">
      <header className="landing-head">
        <span className="wordmark">{t.app.name}</span>
        <div className="landing-tools">
          <LanguageSwitch />
          <ThemeToggle />
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>{t.landing.headline({ guides: GUIDES.length })}</h1>
            <p className="lede">{t.landing.lede}</p>
            {error && (
              <p className="error" role="alert">
                {failureText(t, error)}
              </p>
            )}
            <button className="primary landing-cta" onClick={onSignIn}>
              {t.landing.signIn}
            </button>
            <p className="fineprint">{t.landing.free}</p>
          </div>
          <CityCarousel />
        </section>
      </main>
    </div>
  );
}
