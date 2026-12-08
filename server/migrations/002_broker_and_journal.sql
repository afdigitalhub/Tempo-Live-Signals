-- Exness / MT5 connection (read-only, through MetaApi) and journal improvements.
-- The investor password is sent once to MetaApi and is never stored here.

CREATE TABLE broker_accounts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  provider          text NOT NULL DEFAULT 'metaapi',
  external_id       text NOT NULL,
  login             text NOT NULL,
  server            text NOT NULL,
  region            text,
  state             text,
  connection_status text,
  currency          text,
  last_sync_at      timestamptz,
  last_error        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE broker_deals (
  account_id  uuid NOT NULL REFERENCES broker_accounts(id) ON DELETE CASCADE,
  deal_id     text NOT NULL,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        text NOT NULL,
  entry_type  text,
  symbol      text,
  volume      numeric(20,4),
  price       numeric(20,8),
  profit      numeric(16,2) NOT NULL DEFAULT 0,
  commission  numeric(16,2) NOT NULL DEFAULT 0,
  swap        numeric(16,2) NOT NULL DEFAULT 0,
  position_id text,
  comment     text,
  time        timestamptz NOT NULL,
  PRIMARY KEY (account_id, deal_id)
);
CREATE INDEX broker_deals_user_time ON broker_deals (user_id, time DESC);
CREATE INDEX broker_deals_position ON broker_deals (account_id, position_id);

ALTER TABLE journal_trades
  ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'broker')),
  ADD COLUMN broker_position_id text;
CREATE UNIQUE INDEX journal_trades_broker_position ON journal_trades (user_id, broker_position_id) WHERE broker_position_id IS NOT NULL;
CREATE INDEX journal_trades_user_opened ON journal_trades (user_id, opened_at DESC);

INSERT INTO app_config (key, value) VALUES ('broker_access', '"founder"'::jsonb) ON CONFLICT (key) DO NOTHING;
