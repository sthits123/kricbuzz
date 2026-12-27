CREATE TABLE chat_rate_limit_events (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX chat_rate_limit_events_user_time_idx
  ON chat_rate_limit_events (user_id, created_at DESC);
