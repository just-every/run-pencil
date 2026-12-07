-- The active rule belongs to the form. Existing work keeps the deadline and score at release.
ALTER TABLE flows ADD COLUMN follow_up_metric TEXT CHECK(follow_up_metric IN ('nps','csat','ces'));
ALTER TABLE flows ADD COLUMN follow_up_threshold INTEGER;
ALTER TABLE flows ADD COLUMN follow_up_hours INTEGER CHECK(follow_up_hours BETWEEN 1 AND 8760);
ALTER TABLE flows ADD COLUMN follow_up_assignee TEXT REFERENCES operators(id) ON DELETE SET NULL;

ALTER TABLE submission_workflows ADD COLUMN follow_up_metric TEXT CHECK(follow_up_metric IN ('nps','csat','ces'));
ALTER TABLE submission_workflows ADD COLUMN follow_up_score INTEGER;
ALTER TABLE submission_workflows ADD COLUMN due_at TEXT;
ALTER TABLE submission_workflows ADD COLUMN contacted_at TEXT;
ALTER TABLE submission_workflows ADD COLUMN closed_at TEXT;
ALTER TABLE submission_workflows ADD COLUMN outcome TEXT;
