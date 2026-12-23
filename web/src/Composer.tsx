import type { FormEvent, KeyboardEvent } from 'react';
import { useMessages } from './i18n/language.ts';

const MAX_MESSAGE_LENGTH = 2000; // the server rejects longer messages

type Props = {
  value: string;
  busy: boolean; // an answer is streaming
  loading: boolean; // until an opened conversation is on screen, a new question would replace it
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
};

/** The question box: Enter sends, Shift+Enter starts a new line */
export function Composer({ value, busy, loading, onChange, onSubmit, onStop }: Props) {
  const t = useMessages();

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  }

  return (
    <form className="composer" onSubmit={submit}>
      <div className="composer-box">
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t.composer.placeholder}
          rows={2}
          maxLength={MAX_MESSAGE_LENGTH}
          disabled={loading}
          aria-label={t.composer.label}
        />
        {/* The keys keep these two apart: as one reused button, a click on Stop would become a
            click on Ask and send the text being typed */}
        {busy ? (
          <button
            key="stop"
            type="button"
            className="round"
            aria-label={t.composer.stop}
            onClick={onStop}
          >
            <StopIcon />
          </button>
        ) : (
          <button
            key="ask"
            type="submit"
            className="round"
            aria-label={t.composer.ask}
            disabled={!value.trim() || loading}
          >
            <SendIcon />
          </button>
        )}
      </div>
    </form>
  );
}

function SendIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M9 15V3.5M4 8.5l5-5 5 5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect x="4.5" y="4.5" width="9" height="9" rx="1.5" fill="currentColor" />
    </svg>
  );
}
