const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const env = require('../config/env');

let pool = null;
let pglite = null;
let mode = null; // 'pg' | 'pglite'
let initPromise = null;
let activeDbPath = null;

async function initDb(customOptions = {}) {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const dbUrl = customOptions.databaseUrl !== undefined ? customOptions.databaseUrl : env.DATABASE_URL;

    if (dbUrl && !customOptions.forceEmbedded) {
      pool = new Pool({
        connectionString: dbUrl,
        max: Number(process.env.PG_POOL_MAX || 20),
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000
      });
      await pool.query('SELECT 1');
      mode = 'pg';
      activeDbPath = 'postgresql';
      return { mode, activeDbPath };
    }

    // Embedded PostgreSQL (real Postgres engine via PGlite) for local dev & tests when DATABASE_URL is not set
    const { PGlite } = require('@electric-sql/pglite');
    const pgDir = customOptions.pgDataDir || env.PG_DATA_DIR;
    if (pgDir === ':memory:' || pgDir === 'memory://') {
      pglite = new PGlite();
      activeDbPath = 'memory://';
    } else {
      fs.mkdirSync(path.dirname(pgDir), { recursive: true });
      pglite = new PGlite(pgDir);
      activeDbPath = pgDir;
    }
    await pglite.waitReady;
    mode = 'pglite';
    return { mode, activeDbPath };
  })();

  return initPromise;
}

async function query(sql, params = []) {
  await initDb();
  if (mode === 'pg') {
    return pool.query(sql, params);
  }
  return pglite.query(sql, params);
}

async function exec(sql) {
  await initDb();
  if (mode === 'pg') {
    return pool.query(sql);
  }
  return pglite.exec(sql);
}

async function withTransaction(fn) {
  await initDb();
  if (mode === 'pg') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  }
  return pglite.transaction(async tx => fn(tx));
}

function getDbMode() {
  return { mode, activeDbPath };
}

async function closeDb() {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
  if (pglite) {
    await pglite.close().catch(() => {});
    pglite = null;
  }
  mode = null;
  initPromise = null;
}

module.exports = {
  initDb,
  query,
  exec,
  withTransaction,
  getDbMode,
  closeDb
};
