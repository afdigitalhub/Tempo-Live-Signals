-- Free account sync: the member uploads a screenshot of the MT5 Trade or History screen,
-- the AI reads it, the member confirms, and the dashboard and journal update.

ALTER TABLE files DROP CONSTRAINT files_purpose_check;
ALTER TABLE files ADD CONSTRAINT files_purpose_check CHECK (purpose IN ('avatar', 'analysis', 'journal_before', 'journal_after', 'account'));

ALTER TABLE journal_trades DROP CONSTRAINT journal_trades_source_check;
ALTER TABLE journal_trades ADD CONSTRAINT journal_trades_source_check CHECK (source IN ('manual', 'broker', 'screenshot'));

CREATE TABLE account_snapshots (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_id      uuid REFERENCES files(id) ON DELETE SET NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'discarded')),
  screen       text NOT NULL CHECK (screen IN ('trade', 'history', 'other')),
  data         jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);
CREATE INDEX account_snapshots_user ON account_snapshots (user_id, status, created_at DESC);
