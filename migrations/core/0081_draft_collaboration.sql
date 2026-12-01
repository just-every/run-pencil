ALTER TABLE flow_steps ADD COLUMN last_saved_by_operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL;
CREATE INDEX flow_steps_last_saved_by ON flow_steps(last_saved_by_operator_id);

CREATE TABLE draft_step_threads (
  id TEXT PRIMARY KEY NOT NULL,
  step_id TEXT NOT NULL UNIQUE REFERENCES flow_steps(id) ON DELETE CASCADE,
  resolved_at TEXT,
  resolved_by_operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL
);
CREATE INDEX draft_step_threads_resolver ON draft_step_threads(resolved_by_operator_id);

CREATE TABLE draft_step_comments (
  id TEXT PRIMARY KEY NOT NULL,
  thread_id TEXT NOT NULL REFERENCES draft_step_threads(id) ON DELETE CASCADE,
  author_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL
);
CREATE INDEX draft_step_comments_thread ON draft_step_comments(thread_id, created_at, id);
CREATE INDEX draft_step_comments_author ON draft_step_comments(author_id);

CREATE TABLE draft_mention_notifications (
  comment_id TEXT PRIMARY KEY NOT NULL REFERENCES draft_step_comments(id) ON DELETE CASCADE,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  read_at TEXT
);
CREATE INDEX draft_mention_notifications_operator ON draft_mention_notifications(operator_id, read_at);
