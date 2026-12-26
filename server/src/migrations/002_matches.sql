CREATE TABLE IF NOT EXISTS matches (
  id BIGSERIAL PRIMARY KEY,
  team_a_name TEXT NOT NULL,
  team_b_name TEXT NOT NULL,
  overs INTEGER NOT NULL DEFAULT 20 CHECK (overs BETWEEN 1 AND 50),
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'simulating', 'completed', 'failed')),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS match_innings (
  id BIGSERIAL PRIMARY KEY,
  match_id BIGINT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings_number SMALLINT NOT NULL CHECK (innings_number IN (1, 2)),
  batting_team_name TEXT NOT NULL,
  bowling_team_name TEXT NOT NULL,
  total_runs INTEGER NOT NULL DEFAULT 0,
  wickets INTEGER NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls INTEGER NOT NULL DEFAULT 0,
  overs NUMERIC(5, 1) NOT NULL DEFAULT 0,
  current_run_rate NUMERIC(6, 2) NOT NULL DEFAULT 0,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (match_id, innings_number)
);

CREATE TABLE IF NOT EXISTS match_deliveries (
  id BIGSERIAL PRIMARY KEY,
  innings_id BIGINT NOT NULL REFERENCES match_innings(id) ON DELETE CASCADE,
  innings_number SMALLINT NOT NULL CHECK (innings_number IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number > 0),
  ball_number INTEGER NOT NULL CHECK (ball_number BETWEEN 1 AND 6),
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  batter_runs INTEGER NOT NULL CHECK (batter_runs BETWEEN 0 AND 6),
  extras JSONB NOT NULL DEFAULT '{"type":null,"runs":0}'::jsonb,
  total_runs INTEGER NOT NULL CHECK (total_runs >= 0),
  wickets INTEGER NOT NULL DEFAULT 0 CHECK (wickets IN (0, 1)),
  is_legal BOOLEAN NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS match_deliveries_innings_id_idx
  ON match_deliveries (innings_id, id);
