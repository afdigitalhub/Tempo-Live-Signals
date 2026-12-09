-- Referral programme: every member has an invite code. When someone they invited buys their first paid plan,
-- the inviter gets 7 free days. Invited members get 2 extra free analyses.
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bonus_analyses integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_rewarded_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS users_referral_code ON users (referral_code) WHERE referral_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_referred_by ON users (referred_by) WHERE referred_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS referral_rewards (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_id  uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  payment_ref  text,
  days         integer NOT NULL,
  plan         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS referral_rewards_referrer ON referral_rewards (referrer_id, created_at DESC);
