-- News Shield: high-impact economic events. Signals on affected markets turn to WAIT around them.
CREATE TABLE IF NOT EXISTS news_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL,
  currency      text NOT NULL,          -- USD, EUR, GBP, JPY, AUD, CAD, CHF, NZD, CNY or ALL
  impact        text NOT NULL DEFAULT 'high' CHECK (impact IN ('high', 'medium')),
  at            timestamptz NOT NULL,
  before_min    integer NOT NULL DEFAULT 60 CHECK (before_min BETWEEN 0 AND 240),
  after_min     integer NOT NULL DEFAULT 60 CHECK (after_min BETWEEN 0 AND 240),
  note          text,
  source        text NOT NULL DEFAULT 'founder',
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  alerted_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (title, at)
);
CREATE INDEX IF NOT EXISTS news_events_at ON news_events (at);

-- Federal Reserve rate decisions from the Fed's published calendar (2:00 PM New York time; the press conference follows at 2:30).
INSERT INTO news_events (title, currency, impact, at, before_min, after_min, note, source) VALUES
  ('FOMC rate decision and press conference', 'USD', 'high', '2026-12-09 19:00:00+00', 60, 90, 'Federal Reserve decision with new projections (dot plot).', 'fed'),
  ('FOMC rate decision and press conference', 'USD', 'high', '2027-01-27 19:00:00+00', 60, 90, 'Federal Reserve decision.', 'fed'),
  ('FOMC rate decision and press conference', 'USD', 'high', '2027-03-17 18:00:00+00', 60, 90, 'Federal Reserve decision with new projections (dot plot).', 'fed')
ON CONFLICT (title, at) DO NOTHING;
