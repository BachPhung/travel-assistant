-- Questions asked per user per UTC day; user_id '*' holds the total across all users
CREATE TABLE public.usage_daily (
  user_id   text NOT NULL,
  day       date NOT NULL,
  questions int  NOT NULL,
  PRIMARY KEY (user_id, day)
);