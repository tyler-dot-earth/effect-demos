-- Every event carries its todo's title now. Rows saved before that get it from
-- the todo's "added" row.
UPDATE history
SET title = COALESCE(
  (SELECT added.title FROM history added WHERE added.todo_id = history.todo_id AND added.change = 'added'),
  '(unknown todo)'
)
WHERE title IS NULL;
