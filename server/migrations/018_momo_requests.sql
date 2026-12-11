-- Plan payments by Mobile Money while online checkout is not live: the member pays the founder's MoMo number,
-- sends the transaction ID here, and the founder approves it. Approval switches the plan on.
CREATE TABLE IF NOT EXISTS momo_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan         text NOT NULL CHECK (plan IN ('pro', 'promax')),
  period       text NOT NULL CHECK (period IN ('week', 'month', 'quarter')),
  amount       integer NOT NULL CHECK (amount > 0),
  currency     text NOT NULL,
  momo_ref     text NOT NULL CHECK (char_length(momo_ref) BETWEEN 4 AND 40),
  payer_name   text NOT NULL CHECK (char_length(payer_name) BETWEEN 2 AND 60),
  payer_number text NOT NULL CHECK (char_length(payer_number) BETWEEN 9 AND 15),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  decided_by   uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS momo_requests_status ON momo_requests (status, created_at);
CREATE INDEX IF NOT EXISTS momo_requests_user ON momo_requests (user_id, created_at DESC);
-- One transaction ID can only be claimed once.
CREATE UNIQUE INDEX IF NOT EXISTS momo_requests_ref ON momo_requests (upper(momo_ref)) WHERE status <> 'declined';
