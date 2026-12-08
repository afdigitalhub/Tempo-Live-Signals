-- Online status (last time a member used the app) and when a member was verified.
ALTER TABLE users ADD COLUMN IF NOT EXISTS seen_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_at timestamptz;
UPDATE users SET verified_at = created_at WHERE is_verified AND verified_at IS NULL;
CREATE INDEX IF NOT EXISTS users_seen_at ON users (seen_at DESC);
INSERT INTO app_config (key, value) VALUES ('verification_whatsapp', '""'::jsonb), ('verification_price', '120'::jsonb), ('verification_currency', '"GHS"'::jsonb)
  ON CONFLICT (key) DO NOTHING;
