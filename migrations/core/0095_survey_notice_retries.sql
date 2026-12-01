ALTER TABLE survey_occurrences ADD COLUMN notice_attempts INTEGER NOT NULL DEFAULT 0 CHECK(notice_attempts BETWEEN 0 AND 6);
ALTER TABLE survey_occurrences ADD COLUMN notice_first_attempt_at TEXT;
ALTER TABLE survey_occurrences ADD COLUMN notice_reason TEXT;
