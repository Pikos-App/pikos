-- The search index keeps a row per chunk of a page body, so a save reindexes only the chunks it
-- changed (PKOS-0219). Every chunk's row also carries the page's title, subtitle, tags and calendar
-- metadata, so a page of one chunk matches and ranks from one row as it did when the index held a
-- row per page. Each page also has a row of those alone, so a page with no body is still found.
--
-- A row's id is the page's rowid shifted left 20 bits plus a slot: 0 for the page's own row, from 1
-- for its chunks. Every row of a page sorts together, newest page first, and `rowid >> 20` is the
-- page. `search_rows` names the slot each chunk holds, since a chunk's own key is text.
--
-- The index holds no copy of the text (`content=''`): a page's text is in its chunks, and a row is
-- deleted by its id alone (`contentless_delete=1`).

DROP TRIGGER pages_fts_insert;
DROP TRIGGER pages_fts_update;
DROP TRIGGER pages_fts_delete;
DROP TABLE pages_fts;

CREATE VIRTUAL TABLE pages_fts USING fts5(
  title, subtitle, text, tags, mirror_search_text,
  content='', contentless_delete=1
);

CREATE TABLE search_rows (
  page_id  TEXT NOT NULL,
  -- '' for the page's own row.
  chunk_id TEXT NOT NULL,
  row      INTEGER NOT NULL UNIQUE,
  PRIMARY KEY (page_id, chunk_id)
) WITHOUT ROWID;

-- Pages with a chunk past the first slot: the only pages whose words can sit in different rows.
CREATE INDEX search_rows_long_pages ON search_rows(row) WHERE (row & 1048575) >= 2;

CREATE TRIGGER pages_fts_insert AFTER INSERT ON pages BEGIN
  INSERT INTO search_rows (page_id, chunk_id, row) VALUES (NEW.id, '', NEW.rowid << 20);
  INSERT INTO pages_fts (rowid, title, subtitle, text, tags, mirror_search_text)
  VALUES (NEW.rowid << 20, NEW.title, NEW.subtitle, '', NEW.tags, NEW.mirror_search_text);
END;

-- A change to what every row of the page carries rewrites them all, the chunks' text derived again.
CREATE TRIGGER pages_fts_update AFTER UPDATE OF title, subtitle, tags, mirror_search_text ON pages
WHEN NEW.title IS NOT OLD.title OR NEW.subtitle IS NOT OLD.subtitle OR NEW.tags IS NOT OLD.tags
  OR NEW.mirror_search_text IS NOT OLD.mirror_search_text
BEGIN
  DELETE FROM pages_fts WHERE rowid IN (SELECT row FROM search_rows WHERE page_id = NEW.id);
  INSERT INTO pages_fts (rowid, title, subtitle, text, tags, mirror_search_text)
  SELECT s.row, NEW.title, NEW.subtitle, COALESCE(pikos_chunk_text(c.body), ''), NEW.tags,
         NEW.mirror_search_text
  FROM search_rows AS s LEFT JOIN page_chunks AS c
    ON c.page_id = s.page_id AND c.chunk_id = s.chunk_id
  WHERE s.page_id = NEW.id;
END;

-- A page's chunks go by their own trigger as the delete cascades to them.
CREATE TRIGGER pages_fts_delete AFTER DELETE ON pages BEGIN
  DELETE FROM pages_fts WHERE rowid = OLD.rowid << 20;
  DELETE FROM search_rows WHERE page_id = OLD.id AND chunk_id = '';
END;

-- A new chunk takes the page's lowest free slot, so slots stay below the page's chunk count.
CREATE TRIGGER pages_fts_chunk_insert AFTER INSERT ON page_chunks BEGIN
  INSERT INTO search_rows (page_id, chunk_id, row)
  SELECT NEW.page_id, NEW.chunk_id, (p.rowid << 20) + COALESCE((
    SELECT MIN(s.row & 1048575) + 1 FROM search_rows AS s
    WHERE s.page_id = NEW.page_id
      AND NOT EXISTS (SELECT 1 FROM search_rows AS t WHERE t.row = s.row + 1)
  ), 1)
  FROM pages AS p WHERE p.id = NEW.page_id;
  INSERT INTO pages_fts (rowid, title, subtitle, text, tags, mirror_search_text)
  SELECT s.row, p.title, p.subtitle, pikos_chunk_text(NEW.body), p.tags, p.mirror_search_text
  FROM search_rows AS s JOIN pages AS p ON p.id = s.page_id
  WHERE s.page_id = NEW.page_id AND s.chunk_id = NEW.chunk_id;
END;

CREATE TRIGGER pages_fts_chunk_update AFTER UPDATE OF body ON page_chunks
WHEN NEW.body IS NOT OLD.body
BEGIN
  DELETE FROM pages_fts WHERE rowid =
    (SELECT row FROM search_rows WHERE page_id = OLD.page_id AND chunk_id = OLD.chunk_id);
  INSERT INTO pages_fts (rowid, title, subtitle, text, tags, mirror_search_text)
  SELECT s.row, p.title, p.subtitle, pikos_chunk_text(NEW.body), p.tags, p.mirror_search_text
  FROM search_rows AS s JOIN pages AS p ON p.id = s.page_id
  WHERE s.page_id = NEW.page_id AND s.chunk_id = NEW.chunk_id;
END;

CREATE TRIGGER pages_fts_chunk_delete AFTER DELETE ON page_chunks BEGIN
  DELETE FROM pages_fts WHERE rowid =
    (SELECT row FROM search_rows WHERE page_id = OLD.page_id AND chunk_id = OLD.chunk_id);
  DELETE FROM search_rows WHERE page_id = OLD.page_id AND chunk_id = OLD.chunk_id;
END;

-- Every existing page and chunk, numbered in page order.
INSERT INTO search_rows (page_id, chunk_id, row)
SELECT id, '', rowid << 20 FROM pages;
INSERT INTO search_rows (page_id, chunk_id, row)
SELECT c.page_id, c.chunk_id,
       (p.rowid << 20) + ROW_NUMBER() OVER (PARTITION BY c.page_id ORDER BY c.ord)
FROM page_chunks AS c JOIN pages AS p ON p.id = c.page_id;

INSERT INTO pages_fts (rowid, title, subtitle, text, tags, mirror_search_text)
SELECT s.row, p.title, p.subtitle, COALESCE(pikos_chunk_text(c.body), ''), p.tags,
       p.mirror_search_text
FROM search_rows AS s JOIN pages AS p ON p.id = s.page_id
LEFT JOIN page_chunks AS c ON c.page_id = s.page_id AND c.chunk_id = s.chunk_id;

-- Built from the definition just made, so the first open records it rather than rebuilding.
UPDATE search_index_definition SET definition = NULL;
