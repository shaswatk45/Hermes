// Cross-cutting infrastructure library: structured JSON logging.
// Shared by every service for consistent, correlation-aware logs.
// NOTE: only infra concerns live in /shared — never business logic.
const SERVICE = process.env.SERVICE_NAME || 'unknown-service';

function log(level, msg, meta = {}) {
  const entry = { ts: new Date().toISOString(), level, service: SERVICE, msg, ...meta };
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(entry));
}

module.exports = {
  info: (m, meta) => log('info', m, meta),
  warn: (m, meta) => log('warn', m, meta),
  error: (m, meta) => log('error', m, meta),
};
