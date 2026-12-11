-- Daily engagement: visit streaks, the daily gold poll and its weekly winner, trade ideas, and once-a-day jobs.

-- One row per member per day they opened TEMPOFX (Ghana time is GMT, so days are UTC days).
CREATE TABLE IF NOT EXISTS user_days (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     date NOT NULL,
  PRIMARY KEY (user_id, day)
);

-- "Gold on <day>: UP or DOWN?" Members vote before that day's candle opens; the result is that day's
-- XAUUSD daily candle (close above open = up).
CREATE TABLE IF NOT EXISTS gold_polls (
  day         date PRIMARY KEY,
  open_price  numeric,
  close_price numeric,
  result      text CHECK (result IN ('up', 'down', 'flat')),
  resolved_at timestamptz
);
CREATE TABLE IF NOT EXISTS gold_votes (
  day        date NOT NULL,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  choice     text NOT NULL CHECK (choice IN ('up', 'down')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, user_id)
);
CREATE INDEX IF NOT EXISTS gold_votes_user ON gold_votes (user_id, day);

-- Trader of the week: the best poll predictor wins a free week of Pro.
CREATE TABLE IF NOT EXISTS weekly_awards (
  week_start date PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  correct    integer NOT NULL,
  votes      integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Jobs that must run once per day or week, even when the server restarts.
CREATE TABLE IF NOT EXISTS job_runs (
  key    text PRIMARY KEY,
  ran_at timestamptz NOT NULL DEFAULT now()
);

-- Trade ideas in the Community: a post can carry a pair and a direction, and its author marks the result.
ALTER TABLE community_posts ADD COLUMN IF NOT EXISTS idea_pair text;
ALTER TABLE community_posts ADD COLUMN IF NOT EXISTS idea_direction text CHECK (idea_direction IN ('BUY', 'SELL'));
ALTER TABLE community_posts ADD COLUMN IF NOT EXISTS idea_outcome text CHECK (idea_outcome IN ('tp', 'sl', 'be'));
CREATE INDEX IF NOT EXISTS community_posts_ideas ON community_posts (created_at DESC) WHERE deleted_at IS NULL AND idea_direction IS NOT NULL;

-- Messages: a friendly check-in after a few quiet days, and the weekly award.
ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_kind_check CHECK (kind IN ('chat', 'welcome', 'nudge', 'award'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS nudged_at timestamptz;
