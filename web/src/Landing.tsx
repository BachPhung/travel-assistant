import { Coverage } from './Coverage.tsx';
import { DESTINATIONS } from './destinations.ts';
import { MessageView } from './MessageView.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import type { Message } from './useChat.ts';
import './landing.css';

// A real question from data/eval with the answer the Paris guide gives, rendered by the same
// component the chat uses so the example can't drift from the real thing
const EXAMPLE: Message[] = [
  { id: 'q', role: 'user', text: 'Can I visit the Louvre on a Tuesday?' },
  {
    id: 'a',
    role: 'assistant',
    text:
      'No, the Louvre is **closed on Tuesdays** [france_paris.md]. It opens 09:00–18:00 the ' +
      'rest of the week, and stays open until 21:00 on Wednesday and Friday. The Orangerie ' +
      'closes on Tuesdays too, so plan another museum for that day.',
  },
];

const ignoreRating = () => undefined;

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
          <Coverage />
        </section>

        <section className="proof" aria-labelledby="proof-title">
          <div className="proof-copy">
            <h2 id="proof-title">Every answer shows which guide it came from</h2>
            <p>
              The city is named right where the fact is used. If the
              guides don’t cover something, the answer says so instead of guessing.
            </p>
          </div>
          <div className="proof-example" aria-label="Example answer">
            {EXAMPLE.map((m) => (
              <MessageView key={m.id} message={m} onRate={ignoreRating} />
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
