-- Membership plans (Free, Pro, Pro Max) and the blue check, paid online through Paystack and switched on automatically.
ALTER TABLE users ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN IF NOT EXISTS plan_until timestamptz;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_plan_check CHECK (plan IN ('free', 'pro', 'promax'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider     text NOT NULL DEFAULT 'paystack',
  reference    text NOT NULL UNIQUE,
  plan         text NOT NULL CHECK (plan IN ('pro', 'promax', 'verify')),
  period       text NOT NULL CHECK (period IN ('week', 'month', 'quarter', 'once')),
  amount       integer NOT NULL CHECK (amount > 0),
  currency     text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed', 'abandoned')),
  channel      text,
  message      text,
  plan_until   timestamptz,
  paid_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_user ON payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payments_status ON payments (status, created_at DESC);

INSERT INTO app_config (key, value) VALUES
  ('plan_prices', '{"pro":{"week":30,"month":100,"quarter":250},"promax":{"week":60,"month":200,"quarter":500}}'::jsonb)
  ON CONFLICT (key) DO NOTHING;
