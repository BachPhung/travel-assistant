-- Cities that can have restaurant suggestions. city is the guide's key without ".md".
-- Adding a city is one row; switching one off changes no restaurant.
CREATE TABLE public.restaurant_cities (
  city    text    PRIMARY KEY CHECK (city ~ '^[a-z0-9_-]{1,80}$'),
  name_en text    NOT NULL,
  name_vi text    NOT NULL,
  enabled boolean NOT NULL DEFAULT false
);

INSERT INTO public.restaurant_cities (city, name_en, name_vi) VALUES
  ('vietnam_hanoi',            'Hanoi',            'Hà Nội'),
  ('vietnam_ho-chi-minh-city', 'Ho Chi Minh City', 'Thành phố Hồ Chí Minh'),
  ('vietnam_da-nang',          'Da Nang',          'Đà Nẵng'),
  ('vietnam_ha-giang',         'Ha Giang',         'Hà Giang'),
  ('vietnam_long-xuyen',       'Long Xuyen',       'Long Xuyên');

CREATE TABLE public.restaurants (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- markers: [restaurant:12]
  -- ON UPDATE CASCADE: correcting a city key is one statement, not a rewrite by hand
  city          text NOT NULL REFERENCES public.restaurant_cities (city) ON UPDATE CASCADE,
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  address       text NOT NULL CHECK (char_length(address) BETWEEN 1 AND 300),
  -- name and address as src/restaurants/candidate.ts normalises them: what makes two entries one place
  name_key      text NOT NULL CHECK (name_key <> ''),
  address_key   text NOT NULL CHECK (address_key <> ''),
  area          text NOT NULL DEFAULT '' CHECK (char_length(area) <= 80),
  dishes        text NOT NULL DEFAULT '' CHECK (char_length(dishes) <= 200),
  note          text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  opened_on     date,                                -- set only when an admin verified it
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'listed', 'rejected', 'unlisted')),
  status_reason text,
  -- an account id, or cli:<machine> for the laptop command; no users table to point at
  proposed_by   text NOT NULL CHECK (proposed_by <> ''),
  proposed_at   timestamptz NOT NULL DEFAULT now(),
  checked_at    timestamptz,                         -- last time an admin confirmed it is open
  kept_at       timestamptz,                         -- last "keep listed" or "relist" decision
  UNIQUE (city, name_key, address_key),
  CONSTRAINT restaurants_listed_is_checked CHECK (status <> 'listed' OR checked_at IS NOT NULL),
  -- A CHECK that yields NULL passes, so a missing reason has to be turned into a plain false
  CONSTRAINT restaurants_reason_fits_status CHECK (
    (status IN ('pending', 'listed') AND status_reason IS NULL)
    OR (status_reason IS NOT NULL AND (
      (status = 'rejected' AND status_reason IN ('duplicate', 'insufficient_evidence', 'unfit'))
      OR (status = 'unlisted' AND status_reason IN ('closed', 'retired', 'poor_reviews', 'other'))
    ))
  )
);

CREATE TABLE public.restaurant_links (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id integer NOT NULL REFERENCES public.restaurants (id),
  kind          text NOT NULL CHECK (kind IN ('article', 'video')),
  url           text NOT NULL CHECK (url ~ '^https://' AND char_length(url) <= 500),
  site          text NOT NULL CHECK (site <> ''),    -- vnexpress.net: one website counts once
  published_on  date,                                -- no date: the link never counts as recent
  added_by      text NOT NULL CHECK (added_by <> ''),
  added_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, url)
);

-- Append-only record of who decided what. Each row is about exactly one item that exists:
-- one restaurant or one city today; a later item type adds its own nullable column here.
CREATE TABLE public.moderation_decisions (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id integer REFERENCES public.restaurants (id),
  city          text REFERENCES public.restaurant_cities (city) ON UPDATE CASCADE,
  action        text NOT NULL CHECK (action ~ '^[a-z_]{1,40}$'),     -- add_link, unlist, ...
  reason        text CHECK (reason ~ '^[a-z_]{1,40}$'),              -- a code such as closed
  detail        text CHECK (char_length(detail) <= 500),             -- e.g. the added address
  decided_by    text NOT NULL CHECK (decided_by <> ''),
  decided_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT moderation_decisions_one_item CHECK (num_nonnulls(restaurant_id, city) = 1)
);

-- The history of one restaurant; city decisions are too few to need an index
CREATE INDEX moderation_decisions_restaurant ON public.moderation_decisions (restaurant_id);
