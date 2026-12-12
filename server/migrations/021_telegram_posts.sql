-- Signals the founder posted to Telegram, so the bot can post the result under the same message.
CREATE TABLE IF NOT EXISTS telegram_posts (
  analysis_id uuid NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  chat_id     text NOT NULL,
  message_id  bigint NOT NULL,
  outcome     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (analysis_id, chat_id)
);
-- People who joined the channel since the last morning post, to welcome them by first name.
CREATE TABLE IF NOT EXISTS telegram_joins (
  chat_id    text NOT NULL,
  user_id    bigint NOT NULL,
  first_name text NOT NULL,
  joined_at  timestamptz NOT NULL DEFAULT now(),
  welcomed   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (chat_id, user_id)
);
