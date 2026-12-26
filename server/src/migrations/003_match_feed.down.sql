ALTER TABLE balls
  DROP CONSTRAINT balls_match_seq_unique,
  DROP CONSTRAINT balls_seq_check,
  DROP CONSTRAINT balls_match_id_fkey,
  DROP COLUMN seq,
  DROP COLUMN match_id;

ALTER INDEX balls_innings_id_idx RENAME TO match_deliveries_innings_id_idx;
ALTER TABLE balls RENAME TO match_deliveries;
ALTER TABLE matches DROP COLUMN last_delivery_seq;
