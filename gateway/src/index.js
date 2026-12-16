/**
 * API GATEWAY
 * -----------
 * The single front door for every client. Responsibilities:
 *   - Routing / reverse-proxy to the right microservice (service discovery via
 *     Docker Compose DNS — each service is reachable by its name).
 *   - Correlation-ID injection for distributed tracing.
 *   - Rate limiting (edge protection).
 *   - Resilience: a CIRCUIT BREAKER (opossum) per downstream service, so one
 *     failing service cannot cascade; callers get a fast 503 instead.
 *   - API COMPOSITION: `/api/overview/:id` fans out to several services and
 *     stitches a single response — the client makes one call, not six.
 */
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const CircuitBreaker = require('opossum');
const rateLimit = require('express-rate-limit');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');

const PORT = process.env.PORT || 8080;

// Downstream services (overridable via env; defaults are Compose service names).
const SERVICES = {
  shipment: process.env.SHIPMENT_URL || 'http://shipment:4001',
  compliance: process.env.COMPLIANCE_URL || 'http://compliance:4003',
  booking: process.env.BOOKING_URL || 'http://booking:4002',
  documentation: process.env.DOCUMENTATION_URL || 'http://documentation:4004',
  finance: process.env.FINANCE_URL || 'http://finance:4005',
  tracking: process.env.TRACKING_URL || 'http://tracking:4006',
  notification: process.env.NOTIFICATION_URL || 'http://notification:4007',
  workflow: process.env.WORKFLOW_URL || 'http://workflow:4008',
};

// First path segment after /api  ->  which service owns it.
const SEGMENT_TO_SERVICE = {
  shipments: 'shipment',
  screenings: 'compliance',
  reference: 'compliance',
  'duty-calculator': 'compliance',
  screen: 'compliance',
  bookings: 'booking',
  carriers: 'booking',
  lanes: 'booking',
  documents: 'documentation',
  finance: 'finance',
  tracking: 'tracking',
  notifications: 'notification',
  workflow: 'workflow',
};

const app = express();
app.use(cors());
app.use(express.json());

// Correlation ID for every inbound request, propagated downstream.
app.use((req, res, next) => {
  req.correlationId = req.headers['x-correlation-id'] || uuid();
  res.setHeader('x-correlation-id', req.correlationId);
  next();
});

// Edge rate limiting.
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));

// --- Resilient downstream caller (one circuit breaker per service) ---------

async function rawCall(serviceKey, { method, path, params, data, correlationId }) {
  const base = SERVICES[serviceKey];
  const resp = await axios({
    method,
    url: `${base}${path}`,
    params,
    data,
    timeout: 6000,
    headers: { 'x-correlation-id': correlationId },
    validateStatus: (s) => s < 500, // 4xx are valid business responses, not failures
  });
  return { status: resp.status, data: resp.data };
}

const breakers = {};
for (const key of Object.keys(SERVICES)) {
  const breaker = new CircuitBreaker((opts) => rawCall(key, opts), {
    timeout: 7000,
    errorThresholdPercentage: 50,
    resetTimeout: 10000,
    name: key,
  });
  breaker.on('open', () => logger.warn('Circuit OPEN', { service: key }));
  breaker.on('halfOpen', () => logger.info('Circuit HALF-OPEN', { service: key }));
  breaker.on('close', () => logger.info('Circuit CLOSED', { service: key }));
  breaker.fallback(() => ({ status: 503, data: { error: `${key} service unavailable (circuit open)` } }));
  breakers[key] = breaker;
}

const call = (serviceKey, opts) => breakers[serviceKey].fire(opts);

// --- Health & topology -----------------------------------------------------

app.get('/health', (req, res) => res.json({ status: 'UP', service: 'api-gateway' }));

app.get('/api/health/services', async (req, res) => {
  const results = await Promise.all(Object.entries(SERVICES).map(async ([key, base]) => {
    try {
      const { data } = await axios.get(`${base}/health`, { timeout: 3000 });
      return { service: key, url: base, status: data.status || 'UP' };
    } catch {
      return { service: key, url: base, status: 'DOWN' };
    }
  }));
  res.json({ gateway: 'UP', services: results, circuits: Object.fromEntries(
    Object.entries(breakers).map(([k, b]) => [k, b.opened ? 'OPEN' : 'CLOSED']),
  ) });
});

// --- API composition: one call, full shipment picture ----------------------

app.get('/api/overview/:id', async (req, res) => {
  const id = req.params.id;
  const cid = req.correlationId;
  const safe = async (p) => { try { return (await p).data; } catch { return null; } };

  const [shipment, screening, booking, documents, tracking, lc] = await Promise.all([
    safe(call('shipment', { method: 'get', path: `/shipments/${id}`, correlationId: cid })),
    safe(call('compliance', { method: 'get', path: `/screenings/${id}`, correlationId: cid })),
    safe(call('booking', { method: 'get', path: `/bookings/${id}`, correlationId: cid })),
    safe(call('documentation', { method: 'get', path: `/documents/${id}`, correlationId: cid })),
    safe(call('tracking', { method: 'get', path: `/tracking/${id}`, correlationId: cid })),
    safe(call('finance', { method: 'get', path: `/finance/lc/${id}`, correlationId: cid })),
  ]);

  if (!shipment || shipment.error) return res.status(404).json({ error: 'Shipment not found' });
  res.json({ shipment, screening, booking, documents: documents || [], tracking: tracking || [], letterOfCredit: lc });
});

// --- Generic reverse proxy for everything else -----------------------------

app.all('/api/*', async (req, res) => {
  const rest = req.path.replace(/^\/api/, ''); // e.g. /shipments/123
  const segment = rest.split('/').filter(Boolean)[0];
  const serviceKey = SEGMENT_TO_SERVICE[segment];
  if (!serviceKey) return res.status(404).json({ error: `No route for ${req.path}` });

  try {
    const { status, data } = await call(serviceKey, {
      method: req.method.toLowerCase(),
      path: rest,
      params: req.query,
      data: req.body,
      correlationId: req.correlationId,
    });
    res.status(status).json(data);
  } catch (err) {
    logger.error('Gateway proxy error', { service: serviceKey, path: rest, error: err.message });
    res.status(503).json({ error: `${serviceKey} service unavailable`, detail: err.message });
  }
});

app.listen(PORT, () => logger.info('API gateway listening', { port: PORT, services: Object.keys(SERVICES) }));
