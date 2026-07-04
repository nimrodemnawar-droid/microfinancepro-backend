// migrations/run.js — Run all SQL migrations in order
const fs   = require('fs');
const path = require('path');
const { pool, testConnection } = require('../src/config/database');
require('dotenv').config();

const run = async () => {
  const ok = await testConnection();
  if (!ok) { console.error('DB connection failed'); process.exit(1); }

  const client = await pool.connect();
  try {
    // Create migrations table if it doesn't exist
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id         SERIAL PRIMARY KEY,
        filename   VARCHAR(255) UNIQUE NOT NULL,
        applied_at TIMESTAMPTZ DEFAULT NOW()
      )`);

    // Get already-applied migrations
    const applied = await client.query('SELECT filename FROM _migrations');
    const appliedSet = new Set(applied.rows.map(r => r.filename));

    // Get all .sql files sorted
    const migDir   = path.join(__dirname);
    const sqlFiles = fs.readdirSync(migDir)
      .filter(f => f.endsWith('.sql'))
      .sort();

    for (const file of sqlFiles) {
      if (appliedSet.has(file)) {
        console.log(`  ✓ Already applied: ${file}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
      console.log(`  ⟶ Running: ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO _migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`  ✓ Applied: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`  ✗ Failed: ${file} — ${err.message}`);
        process.exit(1);
      }
    }

    console.log('\n✓ All migrations complete.\n');
  } finally {
    client.release();
    await pool.end();
  }
};

run();
