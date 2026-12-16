// Resilience helper: retry with backoff.
// Used to tolerate Postgres / RabbitMQ not being ready yet at boot
// (a classic distributed-systems startup-ordering problem).
const logger = require('./logger');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function retry(fn, { retries = 30, delayMs = 2000, label = 'operation' } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      logger.warn(`Retrying ${label}`, { attempt, retries, error: err.message });
      await sleep(delayMs);
    }
  }
  throw lastErr;
}

module.exports = { retry, sleep };
