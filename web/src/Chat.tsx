import { useEffect, useRef, useState } from 'react';
import { Composer } from './Composer.tsx';
import { useMessages } from './i18n/language.ts';
import { MessageView } from './MessageView.tsx';
import { Sidebar } from './Sidebar.tsx';
import { TripIdeas } from './TripIdeas.tsx';
import { useChat } from './useChat.ts';
import { useThreads } from './useThreads.ts';
import './chat.css';

type Props = {
  email?: string;
  onSignOut: () => void;
  onSignedOut: () => void;
};

export function Chat({ email, onSignOut, onSignedOut }: Props) {
  const t = useMessages();
  const chat = useChat(onSignedOut);
  const { messages, busy } = chat;
  const threads = useThreads(onSignedOut);
  const [input, setInput] = useState('');
  const [menuOpen, setMenuOpen] = useState(false); // the sidebar, on narrow screens
  const threadRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // Keep the newest text in view while the answer streams in
  useEffect(() => {
    if (messages.length > 0) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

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

  function submit() {
    if (!input.trim() || !canAsk) return;
    setInput('');
    ask(input.trim());
    // Asked with the button, which now gives way to Stop: don't lose the keyboard user's place
    if (document.activeElement instanceof HTMLButtonElement) threadRef.current?.focus();
  }

  function stop() {
    chat.stop();
    threadRef.current?.focus(); // the button gives way to Ask
  }

  // The chosen card goes away with the start page: move focus to where the answer appears, not to
  // the question box, which would open the keyboard on a phone
  function pickTrip(question: string) {
    ask(question);
    threadRef.current?.focus();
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
        aria-label={t.chat.closeMenu}
        tabIndex={-1}
        onClick={() => setMenuOpen(false)}
      />

      <div className="chat">
        <header className="topbar">
          <button
            ref={menuButtonRef}
            className="quiet"
            aria-label={t.chat.showMenu}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <MenuIcon />
          </button>
          <span className="wordmark">{t.app.name}</span>
          <button className="quiet" onClick={newChat} disabled={messages.length === 0}>
            {t.app.newChat}
          </button>
        </header>

        {/* The question box keeps its place among these children, so it keeps its text and focus
            when it moves from the middle of the start page to the bottom */}
        <main className="conversation" data-empty={empty}>
          <div
            className="thread"
            ref={threadRef}
            role="region"
            aria-label={t.chat.conversation}
            tabIndex={-1}
            aria-busy={chat.loadingHistory}
          >
            {empty && (
              <h1 className="greeting">
                <CompassIcon />
                {t.chat.greeting}
              </h1>
            )}
            {messages.map((m) => (
              <MessageView
                key={m.id}
                message={m}
                onRate={(value) => m.traceId && void chat.rate(m.id, m.traceId, value)}
              />
            ))}
            <div ref={bottomRef} />
          </div>
          <Composer
            value={input}
            busy={busy}
            loading={chat.loadingHistory}
            onChange={setInput}
            onSubmit={submit}
            onStop={stop}
          />
          {empty && <TripIdeas disabled={!canAsk} onPick={pickTrip} />}
        </main>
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

function CompassIcon() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="13.5" stroke="currentColor" strokeWidth="2" fill="none" />
      <path d="M22.5 9.5 18.4 18.4 9.5 22.5 13.6 13.6Z" fill="currentColor" />
    </svg>
  );
}
