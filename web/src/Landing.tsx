import { CityCarousel } from './CityCarousel.tsx';
import { DESTINATIONS } from './destinations.ts';
import { ThemeToggle } from './ThemeToggle.tsx';
import './landing.css';

type Props = { error?: string; onSignIn: () => void };

export function Landing({ error, onSignIn }: Props) {
  return (
    <div className="landing">
      <header className="landing-head">
        <span className="wordmark">Travel Assistant</span>
        <ThemeToggle />
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>Practical answers from {DESTINATIONS.length}&nbsp;city guides</h1>
            <p className="lede">
              Ask about opening hours, tickets and getting around, in English or Vietnamese.
            </p>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button className="primary landing-cta" onClick={onSignIn}>
              Sign in with Google
            </button>
            <p className="fineprint">Free, up to 20 questions a day.</p>
          </div>
          <CityCarousel />
        </section>
      </main>
    </div>
  );
}
