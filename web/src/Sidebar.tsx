import type { ThreadSummary } from './api.ts';
import { ThemeToggle } from './ThemeToggle.tsx';

type Props = {
  threads: ThreadSummary[];
  activeThreadId: string;
  error?: string;
  email?: string;
  onNewChat: () => void;
  onOpen: (threadId: string) => void;
  onSignOut: () => void;
};

type Group = { label: string; threads: ThreadSummary[] };

const DAY_MS = 24 * 60 * 60 * 1000;

function groupLabel(updatedAt: string, startOfToday: number): string {
  const time = Date.parse(updatedAt);
  if (time >= startOfToday) return 'Today';
  if (time >= startOfToday - DAY_MS) return 'Yesterday';
  if (time >= startOfToday - 6 * DAY_MS) return 'Previous 7 days';
  return 'Earlier';
}

/** Splits a newest-first list into Today / Yesterday / Previous 7 days / Earlier, in the user's time zone */
function groupByAge(threads: ThreadSummary[], now = new Date()): Group[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return threads.reduce<Group[]>((groups, thread) => {
    const label = groupLabel(thread.updatedAt, startOfToday);
    const last = groups.at(-1);
    return last?.label === label
      ? [...groups.slice(0, -1), { label, threads: [...last.threads, thread] }]
      : [...groups, { label, threads: [thread] }];
  }, []);
}

export function Sidebar(props: Props) {
  const { threads, activeThreadId, error, email, onNewChat, onOpen, onSignOut } = props;
  return (
    <nav className="sidebar" aria-label="Conversations">
      <div className="sidebar-head">
        <span className="wordmark">Travel Assistant</span>
        <button className="new-chat" onClick={onNewChat}>
          New chat
        </button>
      </div>

      <div className="sidebar-list">
        {error && <p className="sidebar-note error">{error}</p>}
        {!error && threads.length === 0 && (
          <p className="sidebar-note">Your conversations will be listed here.</p>
        )}
        {groupByAge(threads).map((group) => (
          <section key={group.label} className="thread-group">
            <h2>{group.label}</h2>
            <ul>
              {group.threads.map((t) => (
                <li key={t.threadId}>
                  <button
                    className="thread-link"
                    aria-current={t.threadId === activeThreadId ? 'page' : undefined}
                    title={t.title}
                    onClick={() => onOpen(t.threadId)}
                  >
                    <span className="thread-title">{t.title}</span>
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
        <ThemeToggle />
        <button className="quiet" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </nav>
  );
}
