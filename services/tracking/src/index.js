/**
 * TRACKING & VISIBILITY SERVICE
 * -----------------------------
 * Builds the track-and-trace timeline for every shipment by subscribing to the
 * key workflow events and appending milestones. Also lets an operator push a
 * manual checkpoint (which emits `tracking.milestone` so the Shipment service
 * can move the status to IN_TRANSIT / DELIVERED).
 */
const express = require('express');
const cors = require('cors');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');
const db = require('../lib/db');
const broker = require('../lib/broker');

const PORT = process.env.PORT || 4006;
const app = express();
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  req.correlationId = req.headers['x-correlation-id'] || uuid();
  res.setHeader('x-correlation-id', req.correlationId);
  next();
});

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS tracking_events (
    id           UUID PRIMARY KEY,
    shipment_id  UUID NOT NULL,
    reference    TEXT,
    status       TEXT NOT NULL,
    location     TEXT,
    description  TEXT,
    event_time   TIMESTAMPTZ DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_tracking_shipment ON tracking_events (shipment_id);
`;

async function addMilestone(shipmentId, reference, status, location, description) {
  await db.query(
    `INSERT INTO tracking_events (id, shipment_id, reference, status, location, description)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [uuid(), shipmentId, reference, status, location, description],
  );
  logger.info('Tracking milestone added', { shipmentId, status });
}

// ---- REST API -------------------------------------------------------------

app.get('/health', (req, res) =>
  res.json({ status: 'UP', service: 'tracking-service', time: new Date().toISOString() }));

app.get('/tracking/:shipmentId', async (req, res) => {
  const { rows } = await db.query(
    'SELECT * FROM tracking_events WHERE shipment_id = $1 ORDER BY event_time ASC',
    [req.params.shipmentId],
  );
  res.json(rows);
});

// Operator-pushed checkpoint (simulates a real scan event on the route).
app.post('/tracking/:shipmentId/checkpoint', async (req, res) => {
  const { status, location, description, reference } = req.body || {};
  if (!status) return res.status(400).json({ error: 'status is required' });
  await addMilestone(req.params.shipmentId, reference, status, location, description);
  await broker.publish('tracking.milestone', {
    shipmentId: req.params.shipmentId,
    reference,
    correlationId: req.correlationId,
    milestone: { status, location, description },
  });
  res.status(201).json({ ok: true });
});

// ---- Event choreography ---------------------------------------------------

async function handleEvent(routingKey, evt) {
  const ref = evt.reference;
  switch (routingKey) {
    case 'shipment.created':
      await addMilestone(evt.shipmentId, ref, 'CREATED', evt.snapshot?.origin, 'Shipment booked into the platform');
      break;
    case 'compliance.cleared':
      await addMilestone(evt.shipmentId, ref, 'CUSTOMS_CLEARED', evt.snapshot?.origin, 'Export compliance cleared');
      break;
    case 'compliance.hold':
      await addMilestone(evt.shipmentId, ref, 'ON_HOLD', null, `Compliance hold: ${evt.reason}`);
      break;
    case 'booking.confirmed':
      await addMilestone(evt.shipmentId, ref, 'BOOKED',
        evt.booking?.route?.legs?.[0]?.from,
        `Carrier ${evt.booking?.carrier} booked (${evt.booking?.mode}) — ETA ${String(evt.booking?.eta).slice(0, 10)}`);
      break;
    case 'document.generated':
      await addMilestone(evt.shipmentId, ref, 'DOCS_ISSUED', null,
        `${evt.documents?.length || 0} trade documents issued`);
      break;
    case 'finance.lc.issued':
      await addMilestone(evt.shipmentId, ref, 'LC_ISSUED', null,
        `Letter of Credit ${evt.lc?.lcNumber} issued`);
      break;
    default:
      break;
  }
}

async function start() {
  await db.init(SCHEMA);
  await broker.connect();
  await broker.consume('tracking-service.q',
    ['shipment.created', 'compliance.cleared', 'compliance.hold', 'booking.confirmed', 'document.generated', 'finance.lc.issued'],
    handleEvent);
  app.listen(PORT, () => logger.info('Tracking service listening', { port: PORT }));
}

start().catch((err) => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
