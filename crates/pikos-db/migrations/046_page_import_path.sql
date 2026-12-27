-- The file an imported page came from, as `<vault folder>/<path in the vault>`, so importing the
-- vault again skips it. NULL for a page made in Pikos.
ALTER TABLE pages ADD COLUMN import_path TEXT;
