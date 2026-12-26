ALTER TABLE matches
  ADD COLUMN last_delivery_seq BIGINT NOT NULL DEFAULT 0;

ALTER TABLE match_deliveries RENAME TO balls;
ALTER INDEX match_deliveries_innings_id_idx RENAME TO balls_innings_id_idx;
ALTER TABLE balls
  ADD COLUMN match_id BIGINT,
  ADD COLUMN seq BIGINT;

WITH numbered AS (
  SELECT b.id, i.match_id,
         ROW_NUMBER() OVER (PARTITION BY i.match_id ORDER BY b.id) AS seq
    FROM balls b
    JOIN match_innings i ON i.id = b.innings_id
)
UPDATE balls b
   SET match_id = numbered.match_id,
       seq = numbered.seq
  FROM numbered
 WHERE numbered.id = b.id;

UPDATE matches m
   SET last_delivery_seq = COALESCE((
     SELECT MAX(b.seq) FROM balls b WHERE b.match_id = m.id
   ), 0);

ALTER TABLE balls
  ALTER COLUMN match_id SET NOT NULL,
  ALTER COLUMN seq SET NOT NULL,
  ADD CONSTRAINT balls_match_id_fkey
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  ADD CONSTRAINT balls_seq_check CHECK (seq > 0),
  ADD CONSTRAINT balls_match_seq_unique UNIQUE (match_id, seq);
