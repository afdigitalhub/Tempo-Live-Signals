-- Password help without an email service: a member's "forgot password" request appears in the Command Centre,
-- where the founder creates a secure one-time reset link and sends it to them.
CREATE TABLE IF NOT EXISTS password_help_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  handled_at  timestamptz,
  handled_by  uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS password_help_one_open ON password_help_requests (user_id) WHERE handled_at IS NULL;
