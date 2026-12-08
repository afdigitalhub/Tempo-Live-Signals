-- In-app verification: a member pays, submits the payment reference, the founder approves or declines.
CREATE TABLE IF NOT EXISTS verification_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  payment_ref  text NOT NULL CHECK (char_length(payment_ref) BETWEEN 4 AND 60),
  payer_name   text NOT NULL CHECK (char_length(payer_name) BETWEEN 2 AND 60),
  amount       integer NOT NULL,
  currency     text NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  decided_by   uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS verification_one_pending ON verification_requests (user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS verification_requests_status ON verification_requests (status, created_at DESC);
INSERT INTO app_config (key, value) VALUES ('verification_pay_number', '""'::jsonb), ('verification_pay_name', '""'::jsonb)
  ON CONFLICT (key) DO NOTHING;
