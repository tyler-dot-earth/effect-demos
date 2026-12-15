CREATE TABLE history (
  id TEXT PRIMARY KEY,
  todo_id TEXT NOT NULL,
  change TEXT NOT NULL,
  title TEXT,
  at INTEGER NOT NULL
);

CREATE INDEX history_by_time ON history (at);
CREATE INDEX history_by_todo ON history (todo_id);
