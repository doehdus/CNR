CREATE TABLE IF NOT EXISTS listening_completed_plays (
 id TEXT PRIMARY KEY,
 participant_id TEXT NOT NULL REFERENCES listening_participants(id),
 trial_index INTEGER NOT NULL,
 recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS listening_completed_plays_trial ON listening_completed_plays(participant_id, trial_index);
