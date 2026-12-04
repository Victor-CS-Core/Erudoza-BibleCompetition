-- Task 3 (Combined Plan, Batch B): bounded guest / public sample set.
-- PublicQuestions stores ONLY the served guest shape plus provenance
-- (bank_question_id, flagged_by). The bank evidence field (full NKJV
-- verse text) is never copied into this table, so no guest or public
-- route can serialise it. GuestSessions holds a hash of the system-issued
-- player code only. Guests are not Users and never get a Sessions row.
CREATE TABLE IF NOT EXISTS PublicQuestions (
 id TEXT PRIMARY KEY,
 bank_question_id TEXT NOT NULL,
 book TEXT NOT NULL,
 chapter INTEGER NOT NULL,
 citation TEXT NOT NULL,
 question_text TEXT NOT NULL,
 accepted_answer_text TEXT NOT NULL,
 flagged_by TEXT,
 created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS GuestSessions (
 token_hash TEXT PRIMARY KEY,
 expires_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS GuestSessions_expiry ON GuestSessions(expires_at);
