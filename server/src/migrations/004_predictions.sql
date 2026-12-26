CREATE TABLE predictions (
  id BIGSERIAL PRIMARY KEY,
  match_id BIGINT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings_number SMALLINT NOT NULL CHECK (innings_number IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number BETWEEN 1 AND 50),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  actual_runs INTEGER,
  points INTEGER CHECK (points IS NULL OR points IN (0, 3, 10)),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT predictions_score_check CHECK (
    (actual_runs IS NULL AND points IS NULL) OR
    (actual_runs IS NOT NULL AND points IS NOT NULL)
  ),
  CONSTRAINT predictions_one_per_fan_over
    UNIQUE (user_id, match_id, innings_number, over_number)
);

CREATE INDEX predictions_match_leaderboard_idx
  ON predictions (match_id, points DESC);
