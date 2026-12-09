-- Lower launch prices: Pro from GH₵70 a month, Pro Max from GH₵140 a month.
UPDATE app_config SET value = '{"pro":{"week":20,"month":70,"quarter":180},"promax":{"week":40,"month":140,"quarter":360}}'::jsonb, updated_at = now()
 WHERE key = 'plan_prices';
