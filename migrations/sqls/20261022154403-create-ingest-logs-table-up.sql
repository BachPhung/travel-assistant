/* Replace with your SQL commands */
CREATE TABLE public.ingest_log(
  source      text PRIMARY KEY,       -- key of file in S3
  hash        text NOT NULL,          -- SHA-256 hashed content
  chunks      int  NOT NULL,
  ingested_at timestamptz NOT NULL
)