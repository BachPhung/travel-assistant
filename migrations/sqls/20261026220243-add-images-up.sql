CREATE TABLE public.images(
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- markers: [image:42]
    sha256 text NOT NULL UNIQUE CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    media_version text NOT NULL CHECK (media_version ~ '^v[a-f0-9]{8}$'), -- encoder of its variants
    width         integer NOT NULL CHECK (width > 0),                            -- of the 1200 variant
    height        integer NOT NULL CHECK (height > 0),
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- Which guide shows which image, and how it describes it
CREATE TABLE public.guide_images (
  source   text   NOT NULL,                          -- same as ingest_log.source
  image_id integer NOT NULL REFERENCES public.images (id),
  ref_key  text   NOT NULL,                          -- docs/images/hanoi-hoan-kiem.jpg
  alt      text   NOT NULL DEFAULT '',
  PRIMARY KEY (source, image_id)
);

CREATE INDEX guide_images_image_id ON public.guide_images (image_id);

-- Every image key a guide referenced, found or not: uploading a missing one re-ingests that guide
ALTER TABLE public.ingest_log ADD COLUMN image_keys text[] NOT NULL DEFAULT '{}';
CREATE INDEX ingest_log_image_keys ON public.ingest_log USING gin (image_keys);