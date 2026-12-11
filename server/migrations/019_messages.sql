-- Private chat between each member and the TEMPOFX team (the founder and admins).
-- One conversation per member; from_team marks messages the team sent.
CREATE TABLE IF NOT EXISTS messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  from_team  boolean NOT NULL,
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  kind       text NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'welcome')),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX IF NOT EXISTS messages_member ON messages (member_id, created_at);
CREATE INDEX IF NOT EXISTS messages_unread_team ON messages (member_id) WHERE from_team AND read_at IS NULL;
CREATE INDEX IF NOT EXISTS messages_unread_member ON messages (created_at) WHERE NOT from_team AND read_at IS NULL;
-- Each member gets the welcome message once.
CREATE UNIQUE INDEX IF NOT EXISTS messages_one_welcome ON messages (member_id) WHERE kind = 'welcome';
