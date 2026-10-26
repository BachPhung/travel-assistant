import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Coverage } from './Coverage.tsx';
import { EXAMPLE_QUESTIONS } from './destinations.ts';
import { MessageView } from './MessageView.tsx';
import { Sidebar } from './Sidebar.tsx';
import { useChat } from './useChat.ts';
import { useThreads } from './useThreads.ts';

const MAX_MESSAGE_LENGTH = 2000; // the server rejects longer messages

type Props = {
  email?: string;
  onSignOut: () => void;
  onSignedOut: () => void;
};

export function Chat({ email, onSignOut, onSignedOut }: Props) {
  const chat = useChat(onSignedOut);
  const { messages, busy } = chat;
  const threads = useThreads(onSignedOut);
  const [input, setInput] = useState('');
  const [menuOpen, setMenuOpen] = useState(false); // the sidebar, on narrow screens
  const bottomRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // Keep the newest text in view while the answer streams in
  useEffect(() => bottomRef.current?.scrollIntoView({ block: 'end' }), [messages]);

  // Escape closes the sidebar on narrow screens; focus moves into it and back to the menu button
  useEffect(() => {
    if (!menuOpen) return;
    const menuButton = menuButtonRef.current;
    document.querySelector<HTMLElement>('.sidebar .new-chat')?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (menuButton?.offsetParent) menuButton.focus(); // only when the button is shown (narrow screens)
    };
  }, [menuOpen]);

  // Until an opened conversation's history is on screen, a new question would replace it
  const canAsk = !busy && !chat.loadingHistory;

  function ask(text: string) {
    if (!text.trim() || !canAsk) return;
    threads.touch(chat.threadId, text);
    void chat.send(text);
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || !canAsk) return;
    setInput('');
    ask(text);
  }

  // Enter sends, Shift+Enter starts a new line
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  }

  function newChat() {
    setMenuOpen(false);
    chat.newChat();
  }

  function openThread(threadId: string) {
    setMenuOpen(false);
    chat.openThread(threadId);
  }

  const empty = messages.length === 0 && !chat.loadingHistory;

  return (
    <div className="shell" data-menu={menuOpen ? 'open' : 'closed'}>
      <Sidebar
        threads={threads.threads}
        activeThreadId={chat.threadId}
        error={threads.error}
        email={email}
        onNewChat={newChat}
        onOpen={openThread}
        onSignOut={onSignOut}
      />
      <button
        className="scrim"
        aria-label="Close conversations"
        tabIndex={-1}
        onClick={() => setMenuOpen(false)}
      />

      <div className="chat">
        <header className="topbar">
          <button
            ref={menuButtonRef}
            className="quiet"
            aria-label="Show conversations"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <MenuIcon />
          </button>
          <span className="wordmark">Travel Assistant</span>
          <button className="quiet" onClick={newChat} disabled={messages.length === 0}>
            New chat
          </button>
        </header>

        <main className="thread" aria-busy={chat.loadingHistory}>
          {empty && (
            <section className="welcome">
              <h1>Where are you going?</h1>
              <Coverage />
              <ul className="examples">
                {EXAMPLE_QUESTIONS.map((q) => (
                  <li key={q}>
                    <button onClick={() => ask(q)}>{q}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {messages.map((m) => (
            <MessageView
              key={m.id}
              message={m}
              onRate={(value) => m.traceId && void chat.rate(m.id, m.traceId, value)}
            />
          ))}
          <div ref={bottomRef} />
        </main>

        <form className="composer" onSubmit={submit}>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask about opening hours, tickets, getting around…"
            rows={2}
            maxLength={MAX_MESSAGE_LENGTH}
            aria-label="Your question"
          />
          {busy ? (
            <button type="button" className="primary" onClick={chat.stop}>
              Stop
            </button>
          ) : (
            <button type="submit" className="primary" disabled={!input.trim() || !canAsk}>
              Ask
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

function MenuIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3 5.5h14M3 10h14M3 14.5h9" stroke="currentColor" strokeWidth="1.6" fill="none" />
    </svg>
  );
}
