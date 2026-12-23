import { useEffect, useRef, useState } from 'react';
import { ApiError, loadHistory, sendFeedback, streamChat } from './api.ts';
import type { ImageRef } from './image-markers.ts';
import { failed, SENDING, type Failure, type Progress } from './i18n/failure-text.ts';

export type Message = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  status?: Progress; // what the server is doing, shown until the first token arrives
  error?: Failure;
  stopped?: boolean; // the user stopped the answer before it was finished
  images?: ImageRef[]; // the pictures this answer may show, from the server's allowlist
  traceId?: string; // needed to send 👍/👎
  feedback?: 0 | 1;
};

const THREAD_KEY = 'threadId';

// localStorage can throw (private mode, blocked storage): the chat still works, it just
// starts a new conversation on every visit
function savedThreadId(): string {
  try {
    return localStorage.getItem(THREAD_KEY) ?? crypto.randomUUID();
  } catch {
    return crypto.randomUUID();
  }
}

function saveThreadId(threadId: string): void {
  try {
    localStorage.setItem(THREAD_KEY, threadId);
  } catch {
    // not persisted: see savedThreadId
  }
}

const failureFrom = (err: unknown): Failure =>
  err instanceof ApiError ? err.failure : failed('unknown');

/** Chat state for one conversation; calls onSignedOut when the API says the session is gone */
export function useChat(onSignedOut: () => void) {
  const [threadId, setThreadId] = useState(savedThreadId);
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const handleError = (err: unknown) => {
    if (err instanceof ApiError && err.isSignedOut) onSignedOut();
  };

  // The thread whose history is on screen; until it equals threadId the history is loading
  const [shownThread, setShownThread] = useState<string | null>(null);
  // A conversation started in this tab has no history to fetch
  const freshThread = useRef<string | null>(null);

  // Persist the thread and load its history (after a reload, or when picked in the sidebar)
  useEffect(() => {
    saveThreadId(threadId);
    if (freshThread.current === threadId) return;
    let current = true; // ignore a slow response for a thread the user already left
    loadHistory(threadId)
      .then((rows) => {
        if (!current) return;
        const history = rows.map((r) => ({ id: crypto.randomUUID(), ...r }));
        // A question sent before the history arrived must not be wiped by it
        setMessages((all) => (all.length ? all : history));
        setShownThread(threadId);
      })
      .catch((err: unknown) => {
        if (!current) return;
        if (err instanceof ApiError && err.isSignedOut) return onSignedOut();
        setMessages([
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            text: '',
            error: failed('historyFailed'),
          },
        ]);
        setShownThread(threadId);
      });
    return () => {
      current = false;
    };
  }, [threadId, onSignedOut]);

  // Leaving the chat (sign-out, expired session) stops the answer, so the server stops paying for it
  useEffect(() => () => abortRef.current?.abort(), []);

  // Updates one message by id: after "New chat" the old answer's id is gone, so its late events
  // (a last token, "stopped") change nothing in the new conversation
  const patchMessage = (id: string, patch: (m: Message) => Partial<Message>) =>
    setMessages((all) => all.map((m) => (m.id === id ? { ...m, ...patch(m) } : m)));

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setBusy(true);
    const answerId = crypto.randomUUID();
    const patchLast = (patch: (m: Message) => Partial<Message>) => patchMessage(answerId, patch);
    setMessages((all) => [
      ...all,
      { id: crypto.randomUUID(), role: 'user', text },
      { id: answerId, role: 'assistant', text: '', status: SENDING },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      for await (const ev of streamChat(threadId, text, controller.signal)) {
        if (ev.type === 'status') patchLast(() => ({ status: { code: ev.code, label: ev.label } }));
        if (ev.type === 'images') patchLast(() => ({ images: ev.images }));
        if (ev.type === 'reset') patchLast(() => ({ text: '' }));
        if (ev.type === 'token') patchLast((m) => ({ text: m.text + ev.text, status: undefined }));
        if (ev.type === 'done') {
          patchLast(() => ({
            traceId: ev.traceId,
            status: undefined,
          }));
        }
        if (ev.type === 'error') {
          patchLast(() => ({
            error: { code: ev.code, serverText: ev.message },
            status: undefined,
          }));
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        patchLast(() => ({ status: undefined, stopped: true }));
      } else {
        patchLast(() => ({ status: undefined, error: failureFrom(err) }));
        handleError(err);
      }
    } finally {
      setBusy(false);
      // A newer question (in another thread) may already own the ref
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  /** Stops the answer being streamed; the server stops calling Claude too */
  function stop() {
    abortRef.current?.abort();
  }

  async function rate(id: string, traceId: string, value: 0 | 1) {
    const setFeedback = (feedback: 0 | 1 | undefined) =>
      setMessages((all) => all.map((m) => (m.id === id ? { ...m, feedback } : m)));
    setFeedback(value); // optimistic: the buttons lock at once
    try {
      await sendFeedback(traceId, value);
    } catch (err) {
      setFeedback(undefined); // let the user try again
      handleError(err);
    }
  }

  function switchTo(id: string, fresh: boolean) {
    stop();
    setMessages([]);
    freshThread.current = fresh ? id : null;
    setShownThread(fresh ? id : null);
    setThreadId(id);
  }

  function newChat() {
    switchTo(crypto.randomUUID(), true);
  }

  /** Continues an earlier conversation */
  function openThread(id: string) {
    if (id !== threadId) switchTo(id, false);
  }

  const loadingHistory = shownThread !== threadId;

  return { threadId, messages, loadingHistory, busy, send, stop, rate, newChat, openThread };
}
