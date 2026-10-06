CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE destinations (
  id          serial PRIMARY KEY,
  name        text NOT NULL,
  country     text NOT NULL,
  best_months int[] NOT NULL
);
CREATE INDEX destinations_country_idx ON destinations (country);

INSERT INTO destinations (name, country, best_months) VALUES
  ('Kyoto', 'Japan', '{4,5,10,11}'),
  ('Lisbon', 'Portugal', '{5,6,9,10}'),
  ('Đà Lạt', 'Vietnam', '{12,1,2,3}');