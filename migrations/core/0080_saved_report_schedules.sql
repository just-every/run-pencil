CREATE TABLE saved_report_schedules (
 view_id TEXT PRIMARY KEY REFERENCES saved_report_views(id) ON DELETE CASCADE,
 cadence TEXT NOT NULL CHECK(cadence IN ('weekly','monthly')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 next_due_date TEXT NOT NULL,
 revision TEXT NOT NULL
);
CREATE INDEX saved_report_schedules_due ON saved_report_schedules(enabled,next_due_date,view_id);

CREATE TABLE saved_report_recipients (
 view_id TEXT NOT NULL REFERENCES saved_report_schedules(view_id) ON DELETE CASCADE,
 operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
 PRIMARY KEY(view_id,operator_id)
);

CREATE TABLE saved_report_deliveries (
 id TEXT PRIMARY KEY,
 view_id TEXT NOT NULL REFERENCES saved_report_schedules(view_id) ON DELETE CASCADE,
 operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
 due_date TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('sending','sent','failed','unknown','cancelled')),
 started_at TEXT NOT NULL,
 UNIQUE(view_id,operator_id,due_date)
);
CREATE INDEX saved_report_deliveries_sending ON saved_report_deliveries(started_at) WHERE status='sending';
