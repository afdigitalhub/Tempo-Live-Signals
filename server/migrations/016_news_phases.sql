-- News trading phases: before (no trades), spike (no trades), then post-news setups until the shield ends.
ALTER TABLE news_events ADD COLUMN IF NOT EXISTS spike_min integer NOT NULL DEFAULT 15 CHECK (spike_min BETWEEN 0 AND 240);
ALTER TABLE news_events ADD COLUMN IF NOT EXISTS post_alerted_at timestamptz;
-- FOMC: the statement at :00 and the press conference from :30, so the spike phase lasts 45 minutes.
UPDATE news_events SET spike_min = 45 WHERE title ILIKE 'FOMC%' AND spike_min = 15;
