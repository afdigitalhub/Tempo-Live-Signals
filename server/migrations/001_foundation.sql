-- TEMPOFX LIVE SIGNALS: foundation schema
-- Every private table carries user_id and every query filters by it.

CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email            text NOT NULL,
  password_hash    text NOT NULL,
  display_name     text NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 60),
  role             text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin', 'founder')),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  is_verified      boolean NOT NULL DEFAULT false,
  timezone         text NOT NULL DEFAULT 'UTC',
  base_currency    text NOT NULL DEFAULT 'USD' CHECK (base_currency ~ '^[A-Z]{3}$'),
  default_risk_pct numeric(5,2) NOT NULL DEFAULT 1.00 CHECK (default_risk_pct > 0 AND default_risk_pct <= 10),
  experience_level text NOT NULL DEFAULT 'beginner' CHECK (experience_level IN ('beginner', 'intermediate', 'advanced', 'professional')),
  bio              text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 280),
  avatar_file_id   uuid,
  failed_logins    integer NOT NULL DEFAULT 0,
  locked_until     timestamptz,
  last_login_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));
-- Only one founder can ever exist.
CREATE UNIQUE INDEX users_single_founder ON users (role) WHERE role = 'founder';

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   bytea NOT NULL UNIQUE,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE password_resets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user ON password_resets (user_id);

CREATE TABLE audit_logs (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  ip          text,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_actor ON audit_logs (actor_id, created_at DESC);
CREATE INDEX audit_logs_created ON audit_logs (created_at DESC);

-- Private file storage (screenshots, avatars). Served only to the owner.
CREATE TABLE files (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    text NOT NULL CHECK (purpose IN ('avatar', 'analysis', 'journal_before', 'journal_after')),
  mime       text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  width      integer,
  height     integer,
  sha256     text NOT NULL,
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_owner ON files (owner_id, created_at DESC);

ALTER TABLE users
  ADD CONSTRAINT users_avatar_fk FOREIGN KEY (avatar_file_id) REFERENCES files(id) ON DELETE SET NULL;

-- Screenshot analyses: one uploaded chart -> one validated report.
CREATE TABLE analyses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_id       uuid REFERENCES files(id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'completed', 'needs_clearer_image', 'failed')),
  instrument    text,
  timeframe     text,
  user_instrument text,
  user_timeframe  text,
  decision      text CHECK (decision IN ('BUY', 'SELL', 'WAIT')),
  confidence    integer CHECK (confidence BETWEEN 0 AND 100),
  report        jsonb,
  error         text,
  model         text,
  duration_ms   integer,
  outcome       text CHECK (outcome IN ('tp1', 'tp2', 'sl', 'not_triggered', 'skipped')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz
);
CREATE INDEX analyses_user ON analyses (user_id, created_at DESC);
CREATE INDEX analyses_status ON analyses (status) WHERE status = 'processing';

-- Trading journal (Phase 6). Dashboard statistics are calculated from here.
CREATE TABLE journal_trades (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instrument      text NOT NULL,
  timeframe       text,
  side            text NOT NULL CHECK (side IN ('BUY', 'SELL')),
  strategy        text,
  session         text CHECK (session IN ('asian', 'london', 'new_york', 'overlap', 'other')),
  entry_price     numeric(20,8) NOT NULL,
  stop_loss       numeric(20,8),
  take_profit     numeric(20,8),
  position_size   numeric(20,4),
  risk_pct        numeric(5,2),
  exit_price      numeric(20,8),
  pnl             numeric(14,2),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opened_at       timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  emotions        text[] NOT NULL DEFAULT '{}',
  mistakes        text[] NOT NULL DEFAULT '{}',
  lessons         text NOT NULL DEFAULT '',
  notes           text NOT NULL DEFAULT '',
  followed_plan   boolean,
  before_file_id  uuid REFERENCES files(id) ON DELETE SET NULL,
  after_file_id   uuid REFERENCES files(id) ON DELETE SET NULL,
  analysis_id     uuid REFERENCES analyses(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX journal_trades_user ON journal_trades (user_id, closed_at DESC NULLS FIRST);

-- Platform settings managed by the founder.
CREATE TABLE app_config (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_config (key, value) VALUES
  ('registrations_open', 'true'::jsonb),
  ('announcement', '""'::jsonb),
  ('daily_analysis_limit', '20'::jsonb);
