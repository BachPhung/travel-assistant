DROP INDEX public.ingest_log_image_keys;
ALTER TABLE public.ingest_log DROP COLUMN image_keys;
DROP TABLE public.guide_images;
DROP TABLE public.images;
