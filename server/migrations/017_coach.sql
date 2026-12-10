-- AI Coach: a coaching report written from a member's own closed journal trades.
CREATE TABLE IF NOT EXISTS coach_reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trade_count  integer NOT NULL,
  report       jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS coach_reports_user ON coach_reports (user_id, created_at DESC);
