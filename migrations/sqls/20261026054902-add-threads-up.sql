-- One row per conversation, for the sidebar. The messages themselves live in the LangGraph
-- checkpoints (thread_id "<user_id>:<thread_id>"); this table only names and orders them.
CREATE TABLE public.threads (
  user_id    text        NOT NULL,
  thread_id  text        NOT NULL,
  title      text        NOT NULL, -- the first question, shortened
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, thread_id)
);

CREATE INDEX threads_user_recent ON public.threads (user_id, updated_at DESC);
