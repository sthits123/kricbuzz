import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from '../config/config.js';

const { Pool } = pg;
const pool = new Pool({ connectionString: config.databaseUrl });
const migrationsDir = path.dirname(fileURLToPath(import.meta.url));

async function migrateUp(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const files = (await readdir(migrationsDir))
    .filter((name) => /^\d+_[a-z0-9_-]+\.sql$/i.test(name))
    .sort();
  const applied = new Set(
    (await client.query('SELECT name FROM schema_migrations')).rows.map((row) => row.name),
  );

  for (const name of files) {
    if (applied.has(name)) continue;
    await client.query('BEGIN');
    try {
      await client.query(await readFile(path.join(migrationsDir, name), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      await client.query('COMMIT');
      console.log(`Applied ${name}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
}

async function migrateDown(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  const latest = (await client.query(
    'SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1',
  )).rows[0];
  if (!latest) return;

  const downFile = latest.name.replace(/\.sql$/i, '.down.sql');
  await client.query('BEGIN');
  try {
    await client.query(await readFile(path.join(migrationsDir, downFile), 'utf8'));
    await client.query('DELETE FROM schema_migrations WHERE name = $1', [latest.name]);
    await client.query('COMMIT');
    console.log(`Reverted ${latest.name}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

const direction = process.argv[2] ?? 'up';
if (!['up', 'down'].includes(direction)) {
  throw new Error('Migration direction must be "up" or "down"');
}

try {
  const client = await pool.connect();
  try {
    if (direction === 'up') await migrateUp(client);
    else await migrateDown(client);
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
