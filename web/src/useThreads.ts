import { useEffect, useState } from 'react';
import { ApiError, listThreads, type ThreadSummary } from './api.ts';
import { failed, type Failure } from './i18n/failure-text.ts';

/** The sidebar's conversation list; calls onSignedOut when the API says the session is gone */
export function useThreads(onSignedOut: () => void) {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [error, setError] = useState<Failure>();

  useEffect(() => {
    let current = true;
    listThreads()
      .then((list) => {
        if (!current) return;
        // A question asked before the list arrived is already at the top: keep it there
        setThreads((local) => mergeById(local, list));
      })
      .catch((err: unknown) => {
        if (!current) return;
        if (err instanceof ApiError && err.isSignedOut) onSignedOut();
        else setError(failed('threadsFailed'));
      });
    return () => {
      current = false;
    };
  }, [onSignedOut]);

  /** Moves a conversation to the top when the user asks in it, adding it if it is new */
  function touch(threadId: string, question: string) {
    setThreads((all) => {
      const existing = all.find((t) => t.threadId === threadId);
      const updatedAt = new Date().toISOString();
      const touched = existing
        ? { ...existing, updatedAt }
        : { threadId, title: question, updatedAt };
      return [touched, ...all.filter((t) => t.threadId !== threadId)];
    });
  }

  return { threads, error, touch };
}

// Local entries first (they are the newest), then the server's ones not already shown
function mergeById(local: ThreadSummary[], server: ThreadSummary[]): ThreadSummary[] {
  const shown = new Set(local.map((t) => t.threadId));
  return [...local, ...server.filter((t) => !shown.has(t.threadId))];
}
