import type { ThreadSummary } from './api.ts';
import { failureText, type Failure } from './i18n/failure-text.ts';
import { useMessages } from './i18n/language.ts';
import type { Messages } from './i18n/en.ts';
import { LanguageSwitch } from './LanguageSwitch.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

type Props = {
  threads: ThreadSummary[];
  activeThreadId: string;
  error?: Failure;
  email?: string;
  onNewChat: () => void;
  onOpen: (threadId: string) => void;
  onSignOut: () => void;
};

/** How long ago a conversation was used; its heading is a text of the same name */
type Age = keyof Messages['sidebar']['groups'];
type Group = { age: Age; threads: ThreadSummary[] };

const DAY_MS = 24 * 60 * 60 * 1000;

function ageOf(updatedAt: string, startOfToday: number): Age {
  const time = Date.parse(updatedAt);
  if (time >= startOfToday) return 'today';
  if (time >= startOfToday - DAY_MS) return 'yesterday';
  if (time >= startOfToday - 6 * DAY_MS) return 'week';
  return 'earlier';
}

/** Splits a newest-first list into today / yesterday / the week before / earlier, in the user's time zone */
function groupByAge(threads: ThreadSummary[], now = new Date()): Group[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return threads.reduce<Group[]>((groups, thread) => {
    const age = ageOf(thread.updatedAt, startOfToday);
    const last = groups.at(-1);
    return last?.age === age
      ? [...groups.slice(0, -1), { age, threads: [...last.threads, thread] }]
      : [...groups, { age, threads: [thread] }];
  }, []);
}

export function Sidebar(props: Props) {
  const { threads, activeThreadId, error, email, onNewChat, onOpen, onSignOut } = props;
  const t = useMessages();
  return (
    <nav className="sidebar" aria-label={t.sidebar.label}>
      <div className="sidebar-head">
        <span className="wordmark">{t.app.name}</span>
        <button className="new-chat" onClick={onNewChat}>
          {t.app.newChat}
        </button>
      </div>

      <div className="sidebar-list">
        {error && <p className="sidebar-note error">{failureText(t, error)}</p>}
        {!error && threads.length === 0 && <p className="sidebar-note">{t.sidebar.empty}</p>}
        {groupByAge(threads).map((group) => (
          <section key={group.age} className="thread-group">
            <h2>{t.sidebar.groups[group.age]}</h2>
            <ul>
              {group.threads.map((thread) => (
                <li key={thread.threadId}>
                  <button
                    className="thread-link"
                    aria-current={thread.threadId === activeThreadId ? 'page' : undefined}
                    title={thread.title}
                    onClick={() => onOpen(thread.threadId)}
                  >
                    <span className="thread-title">{thread.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <div className="sidebar-foot">
        <span className="account" title={email}>
          {email}
        </span>
        <LanguageSwitch />
        <ThemeToggle />
        <button className="quiet sign-out" onClick={onSignOut}>
          {t.sidebar.signOut}
        </button>
      </div>
    </nav>
  );
}
