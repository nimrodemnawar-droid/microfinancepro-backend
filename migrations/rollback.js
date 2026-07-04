// migrations/rollback.js — Rollback the last applied migration
const { pool, testConnection } = require('../src/config/database');
require('dotenv').config();

const rollback = async () => {
  const ok = await testConnection();
  if (!ok) { console.error('DB connection failed'); process.exit(1); }

  const client = await pool.connect();
  try {
    const result = await client.query(
      'SELECT filename FROM _migrations ORDER BY applied_at DESC LIMIT 1'
    );
    if (!result.rows.length) {
      console.log('No migrations to rollback.');
      return;
    }
    const last = result.rows[0].filename;
    console.log(`Rolling back: ${last}`);
    await client.query('DELETE FROM _migrations WHERE filename=$1', [last]);
    console.log(`✓ Removed migration record for: ${last}`);
    console.log('Note: You must manually reverse the SQL changes if needed.');
  } finally {
    client.release();
    await pool.end();
  }
};

rollback();
