-- Several MT5 screenshots can be saved together; extra screenshots of the same screen are merged into one.
ALTER TABLE account_snapshots DROP CONSTRAINT account_snapshots_status_check;
ALTER TABLE account_snapshots ADD CONSTRAINT account_snapshots_status_check CHECK (status IN ('pending', 'confirmed', 'discarded', 'merged'));
