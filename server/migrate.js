'use strict';

// Applies every SQL file in server/migrations once, in order.
// Safe to run on every start: applied files are recorded and skipped.

const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');

const LOCK_ID = 7270011;

async function migrate({ quiet = false } = {}) {
  const problems = config.validate();
  if (problems.length) throw new Error(problems.join(' '));

  const dir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const client = await db.getPool().connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())'
    );
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        if (!quiet) console.log(JSON.stringify({ level: 'info', msg: 'migration applied', file }));
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    client.release();
  }
}

module.exports = { migrate };

if (require.main === module) {
  migrate()
    .then(() => db.close())
    .catch(async (err) => {
      console.error(JSON.stringify({ level: 'fatal', msg: err.message }));
      await db.close();
      process.exit(1);
    });
}
