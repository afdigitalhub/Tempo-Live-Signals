-- Pro and Pro Max: the member's chart setup (pairs, chart type, indicators, layout) saved to the account.
ALTER TABLE users ADD COLUMN IF NOT EXISTS chart_prefs jsonb NOT NULL DEFAULT '{}'::jsonb;
