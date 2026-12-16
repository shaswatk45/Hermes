/**
 * NOTIFICATION SERVICE
 * --------------------
 * A pure event consumer. It binds to EVERY event (`#`) on the topic exchange
 * and turns each into a human-readable notification feed — demonstrating the
 * publish/subscribe fan-out: new consumers can be added with zero changes to
 * the producers.
 */
const express = require('express');
const cors = require('cors');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');
const db = require('../lib/db');
const broker = require('../lib/broker');

const PORT = process.env.PORT || 4007;
const app = express();
app.use(cors());
app.use(express.json());

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS notifications (
    id             UUID PRIMARY KEY,
    shipment_id    UUID,
    reference      TEXT,
    event_type     TEXT NOT NULL,
    channel        TEXT,
    message        TEXT NOT NULL,
    correlation_id TEXT,
    created_at     TIMESTAMPTZ DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_shipment ON notifications (shipment_id);
`;

function render(routingKey, evt) {
  switch (routingKey) {
    case 'shipment.created':
      return `New shipment ${evt.reference} created (${evt.snapshot?.origin} → ${evt.snapshot?.destination}).`;
    case 'compliance.cleared':
      return `Compliance cleared for ${evt.reference}. Landed cost ${evt.compliance?.landedCost} ${evt.snapshot?.currency || ''}.`;
    case 'compliance.hold':
      return `ACTION REQUIRED: ${evt.reference} placed on hold — ${evt.reason}.`;
    case 'booking.confirmed':
      return `${evt.reference} booked with ${evt.booking?.carrier} (${evt.booking?.mode}).`;
    case 'document.generated':
      return `Trade documents issued for ${evt.reference} (${evt.documents?.length || 0} docs).`;
    case 'finance.lc.issued':
      return `Letter of Credit ${evt.lc?.lcNumber} issued for ${evt.reference}.`;
    case 'finance.lc.pending':
      return `ACTION REQUIRED: Letter of Credit ${evt.lc?.lcNumber} for ${evt.reference} awaiting bank approval.`;
    case 'finance.lc.decided':
      return `Letter of Credit for ${evt.reference} ${evt.status === 'ACTIVE' ? 'APPROVED (now active)' : 'REJECTED'} by the bank.`;
    case 'customs.cleared':
      return `${evt.reference} manually CLEARED by customs — saga resumes.`;
    case 'customs.rejected':
      return `${evt.reference} REJECTED by customs — shipment cancelled (compensation).`;
    case 'tracking.milestone':
      return `${evt.reference}: ${evt.milestone?.status}${evt.milestone?.location ? ' @ ' + evt.milestone.location : ''}.`;
    default:
      return `Event ${routingKey} for ${evt.reference || evt.shipmentId}.`;
  }
}

app.get('/health', (req, res) =>
  res.json({ status: 'UP', service: 'notification-service', time: new Date().toISOString() }));

app.get('/notifications', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const { rows } = await db.query('SELECT * FROM notifications ORDER BY created_at DESC LIMIT $1', [limit]);
  res.json(rows);
});

app.get('/notifications/:shipmentId', async (req, res) => {
  const { rows } = await db.query(
    'SELECT * FROM notifications WHERE shipment_id = $1 ORDER BY created_at DESC',
    [req.params.shipmentId],
  );
  res.json(rows);
});

async function handleEvent(routingKey, evt) {
  await db.query(
    `INSERT INTO notifications (id, shipment_id, reference, event_type, channel, message, correlation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [uuid(), evt.shipmentId || null, evt.reference || null, routingKey, 'in-app',
      render(routingKey, evt), evt.correlationId || null],
  );
}

async function start() {
  await db.init(SCHEMA);
  await broker.connect();
  await broker.consume('notification-service.q', ['#'], handleEvent);
  app.listen(PORT, () => logger.info('Notification service listening', { port: PORT }));
}

start().catch((err) => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
