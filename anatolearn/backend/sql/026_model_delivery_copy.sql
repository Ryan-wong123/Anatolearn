-- Optional smaller copy of a model used for viewing. The original (file_path, file_size) stays for downloads.
-- delivery_path is NULL when no worthwhile copy exists (other formats, not smaller, optimisation failed or not run yet).
ALTER TABLE models ADD COLUMN IF NOT EXISTS delivery_path TEXT;
ALTER TABLE models ADD COLUMN IF NOT EXISTS delivery_size BIGINT NOT NULL DEFAULT 0;
ALTER TABLE models ADD COLUMN IF NOT EXISTS delivery_format TEXT;
