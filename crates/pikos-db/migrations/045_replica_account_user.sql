-- The iCloud user the workspace first joined as, or NULL before its first join. Another user later
-- holds sync until the person chooses, so one person's pages never merge into another's account.
ALTER TABLE replica_meta ADD COLUMN account_user TEXT;
