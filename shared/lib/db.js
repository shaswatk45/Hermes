// Per-service Postgres access. Each service receives its OWN DATABASE_URL
// pointing at its OWN database — enforcing the "database per service" pattern.
const { Pool } = require('pg');
const logger = require('./logger');
const { retry } = require('./retry');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

pool.on('error', (err) => logger.error('Idle Postgres client error', { error: err.message }));

// Wait for Postgres to accept connections, then apply this service's schema.
async function init(schemaSql) {
  await retry(() => pool.query('SELECT 1'), { label: 'postgres connection' });
  if (schemaSql) await pool.query(schemaSql);
  logger.info('Database ready');
}

const query = (text, params) => pool.query(text, params);

module.exports = { pool, init, query };
