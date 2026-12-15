-- Schema support only. This change is tested in disposable SQLite, not run on stored data.
ALTER TABLE history RENAME TO history_single_list;
CREATE TABLE history (
  list_id TEXT NOT NULL DEFAULT 'all',
  id TEXT NOT NULL,
  todo_id TEXT NOT NULL,
  change TEXT NOT NULL,
  title TEXT,
  actor TEXT,
  at INTEGER NOT NULL,
  PRIMARY KEY (list_id, id)
);
INSERT INTO history (id, todo_id, change, title, actor, at)
  SELECT id, todo_id, change, title, actor, at FROM history_single_list ORDER BY rowid;
DROP TABLE history_single_list;
CREATE INDEX history_by_list_time ON history (list_id, at);
