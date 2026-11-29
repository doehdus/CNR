CREATE TABLE IF NOT EXISTS listening_studies (
 id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, snapshot TEXT NOT NULL,
 owner_user_id TEXT, control_hash TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS listening_participants (
 id TEXT PRIMARY KEY, study_id TEXT NOT NULL REFERENCES listening_studies(id),
 participant_code TEXT NOT NULL, group_id TEXT NOT NULL, token_hash TEXT NOT NULL,
 order_json TEXT NOT NULL, joined_at TEXT NOT NULL, duplicate_submissions INTEGER NOT NULL DEFAULT 0,
 UNIQUE(study_id, participant_code), UNIQUE(study_id, token_hash)
);
CREATE TABLE IF NOT EXISTS listening_plays (
 participant_id TEXT NOT NULL REFERENCES listening_participants(id), trial_index INTEGER NOT NULL,
 ticket TEXT NOT NULL UNIQUE, started_at TEXT NOT NULL, delivered_at TEXT, ended_at TEXT,
 PRIMARY KEY(participant_id, trial_index)
);
CREATE TABLE IF NOT EXISTS listening_responses (
 id TEXT PRIMARY KEY, participant_id TEXT NOT NULL REFERENCES listening_participants(id),
 trial_index INTEGER NOT NULL, payload TEXT NOT NULL, submitted_at TEXT NOT NULL,
 UNIQUE(participant_id, trial_index)
);
CREATE TABLE IF NOT EXISTS listening_reviews (
 id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL UNIQUE,
 response_id TEXT NOT NULL REFERENCES listening_responses(id), payload TEXT NOT NULL,
 reviewed_by TEXT NOT NULL, reviewed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS listening_participants_study ON listening_participants(study_id, group_id);
CREATE INDEX IF NOT EXISTS listening_reviews_response ON listening_reviews(response_id, id);
