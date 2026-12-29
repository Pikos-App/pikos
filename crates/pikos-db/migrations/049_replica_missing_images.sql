-- Images a page here shows whose file this device lacks, with when iCloud last answered for each,
-- in milliseconds, or NULL when it hasn't. Kept in the file so a relaunch doesn't ask again.
CREATE TABLE replica_missing_images (
  name     TEXT PRIMARY KEY,
  asked_at INTEGER
) WITHOUT ROWID;

-- When every page was last read for missing images, in milliseconds, or NULL before the first time.
ALTER TABLE replica_meta ADD COLUMN images_checked_at INTEGER;
