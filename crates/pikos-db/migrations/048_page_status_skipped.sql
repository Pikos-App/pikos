-- A page can be skipped: closed like a done one, counted apart from it. Open is exactly
-- 'not_started', so everything that read "not done" as open now names that status instead.
--
-- A partial index is used only by a query that repeats its predicate, so each index over open or
-- closed pages is made again with the new one.

DROP TRIGGER page_status_known_on_insert;
DROP TRIGGER page_status_known_on_update;

CREATE TRIGGER page_status_known_on_insert
BEFORE INSERT ON pages
WHEN NEW.status NOT IN ('not_started', 'done', 'skipped')
BEGIN
  SELECT RAISE(ABORT, 'pages.status must be not_started, done or skipped');
END;

CREATE TRIGGER page_status_known_on_update
BEFORE UPDATE OF status ON pages
WHEN NEW.status NOT IN ('not_started', 'done', 'skipped')
BEGIN
  SELECT RAISE(ABORT, 'pages.status must be not_started, done or skipped');
END;

-- With three values it never narrows a query, but an equality on status makes the planner pick it
-- over the partial indexes when there are no statistics.
DROP INDEX idx_pages_status;

DROP INDEX idx_view_manual;
DROP INDEX idx_view_title;
DROP INDEX idx_view_floating;
DROP INDEX idx_view_absolute;
DROP INDEX idx_view_unscheduled;
DROP INDEX idx_view_priority_floating;
DROP INDEX idx_view_priority_absolute;
DROP INDEX idx_view_priority_unscheduled;
DROP INDEX idx_view_done;
DROP INDEX idx_view_done_everywhere;
DROP INDEX idx_recent;
DROP INDEX idx_dated_floating;
DROP INDEX idx_dated_absolute;

CREATE INDEX idx_view_manual ON pages(folder_id, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started';

CREATE INDEX idx_view_title ON pages(folder_id, title_key, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started';

CREATE INDEX idx_view_floating ON pages(folder_id, order_start, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started' AND is_absolute = 0 AND order_start IS NOT NULL;

CREATE INDEX idx_view_absolute ON pages(folder_id, abs_start_utc, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started' AND is_absolute = 1;

CREATE INDEX idx_view_unscheduled ON pages(folder_id, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started' AND scheduled_start IS NULL;

CREATE INDEX idx_view_priority_floating
  ON pages(folder_id, priority, order_start, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started' AND is_absolute = 0 AND order_start IS NOT NULL;

CREATE INDEX idx_view_priority_absolute
  ON pages(folder_id, priority, abs_start_utc, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started' AND is_absolute = 1;

CREATE INDEX idx_view_priority_unscheduled ON pages(folder_id, priority, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started' AND scheduled_start IS NULL;

CREATE INDEX idx_recent ON pages(last_opened_at DESC)
  WHERE deleted_at IS NULL AND status = 'not_started' AND last_opened_at IS NOT NULL;

CREATE INDEX idx_dated_floating ON pages(order_start, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started' AND is_absolute = 0 AND order_start IS NOT NULL;

CREATE INDEX idx_dated_absolute ON pages(abs_start_utc, sort_order, created_at, id)
  WHERE deleted_at IS NULL AND status = 'not_started' AND is_absolute = 1;

-- Done and skipped pages together, as Completed lists them.
CREATE INDEX idx_view_closed ON pages(folder_id, completed_at DESC, id DESC)
  WHERE deleted_at IS NULL AND status <> 'not_started';

CREATE INDEX idx_view_closed_everywhere ON pages(completed_at DESC, id DESC)
  WHERE deleted_at IS NULL AND status <> 'not_started';

ALTER TABLE folder_counts ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0;

DROP TRIGGER folder_counts_on_insert;
DROP TRIGGER folder_counts_on_delete;
DROP TRIGGER folder_counts_on_update;

CREATE TRIGGER folder_counts_on_insert AFTER INSERT ON pages
WHEN NEW.deleted_at IS NULL
BEGIN
  INSERT INTO folder_counts (folder_key) SELECT COALESCE(NEW.folder_id, '')
  WHERE NOT EXISTS (SELECT 1 FROM folder_counts WHERE folder_key = COALESCE(NEW.folder_id, ''));
  UPDATE folder_counts
  SET open = open + (NEW.status = 'not_started'), done = done + (NEW.status = 'done'),
      skipped = skipped + (NEW.status = 'skipped')
  WHERE folder_key = COALESCE(NEW.folder_id, '');
END;

CREATE TRIGGER folder_counts_on_delete AFTER DELETE ON pages
WHEN OLD.deleted_at IS NULL
BEGIN
  UPDATE folder_counts
  SET open = open - (OLD.status = 'not_started'), done = done - (OLD.status = 'done'),
      skipped = skipped - (OLD.status = 'skipped')
  WHERE folder_key = COALESCE(OLD.folder_id, '');
END;

CREATE TRIGGER folder_counts_on_update AFTER UPDATE OF folder_id, status, deleted_at ON pages
WHEN OLD.folder_id IS NOT NEW.folder_id
  OR OLD.status IS NOT NEW.status
  OR (OLD.deleted_at IS NULL) IS NOT (NEW.deleted_at IS NULL)
BEGIN
  UPDATE folder_counts
  SET open = open - (OLD.status = 'not_started'), done = done - (OLD.status = 'done'),
      skipped = skipped - (OLD.status = 'skipped')
  WHERE OLD.deleted_at IS NULL AND folder_key = COALESCE(OLD.folder_id, '');
  INSERT INTO folder_counts (folder_key) SELECT COALESCE(NEW.folder_id, '')
  WHERE NEW.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM folder_counts WHERE folder_key = COALESCE(NEW.folder_id, ''));
  UPDATE folder_counts
  SET open = open + (NEW.status = 'not_started'), done = done + (NEW.status = 'done'),
      skipped = skipped + (NEW.status = 'skipped')
  WHERE NEW.deleted_at IS NULL AND folder_key = COALESCE(NEW.folder_id, '');
END;

DROP TRIGGER tag_counts_on_tag_insert;
DROP TRIGGER tag_counts_on_tag_delete;
DROP TRIGGER tag_counts_on_page_delete;
DROP TRIGGER tag_counts_on_page_update;

CREATE TRIGGER tag_counts_on_tag_insert AFTER INSERT ON page_tags
WHEN EXISTS (SELECT 1 FROM pages WHERE id = NEW.page_id AND deleted_at IS NULL AND status = 'not_started')
BEGIN
  INSERT INTO tag_counts (tag_id) SELECT NEW.tag_id
  WHERE NOT EXISTS (SELECT 1 FROM tag_counts WHERE tag_id = NEW.tag_id);
  UPDATE tag_counts SET open_pages = open_pages + 1 WHERE tag_id = NEW.tag_id;
END;

CREATE TRIGGER tag_counts_on_tag_delete AFTER DELETE ON page_tags
WHEN EXISTS (SELECT 1 FROM pages WHERE id = OLD.page_id AND deleted_at IS NULL AND status = 'not_started')
BEGIN
  UPDATE tag_counts SET open_pages = open_pages - 1 WHERE tag_id = OLD.tag_id;
END;

CREATE TRIGGER tag_counts_on_page_delete BEFORE DELETE ON pages
WHEN OLD.deleted_at IS NULL AND OLD.status = 'not_started'
BEGIN
  UPDATE tag_counts SET open_pages = open_pages - 1
  WHERE tag_id IN (SELECT tag_id FROM page_tags WHERE page_id = OLD.id);
END;

CREATE TRIGGER tag_counts_on_page_update AFTER UPDATE OF status, deleted_at ON pages
WHEN (OLD.deleted_at IS NULL AND OLD.status = 'not_started') IS NOT (NEW.deleted_at IS NULL AND NEW.status = 'not_started')
BEGIN
  INSERT INTO tag_counts (tag_id) SELECT tag_id FROM page_tags
  WHERE page_id = NEW.id AND tag_id NOT IN (SELECT tag_id FROM tag_counts);
  UPDATE tag_counts
  SET open_pages = open_pages + CASE WHEN NEW.deleted_at IS NULL AND NEW.status = 'not_started' THEN 1 ELSE -1 END
  WHERE tag_id IN (SELECT tag_id FROM page_tags WHERE page_id = NEW.id);
END;
