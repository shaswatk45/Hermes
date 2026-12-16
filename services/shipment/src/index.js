/**
 * SHIPMENT SERVICE
 * ----------------
 * Owner of the Shipment aggregate and the entry point of the business workflow.
 * - Exposes REST to create/list/read shipments (synchronous, client-facing).
 * - Publishes `shipment.created` to kick off the choreographed saga.
 * - Reacts to downstream events (compliance / booking / documents / tracking)
 *   to advance each shipment's status. It NEVER calls other services directly
 *   to run the workflow — that is pure event choreography.
 */
const express = require('express');
const cors = require('cors');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');
const db = require('../lib/db');
const broker = require('../lib/broker');

const PORT = process.env.PORT || 4001;
const app = express();
app.use(cors());
app.use(express.json());

// Correlation-ID middleware: every request (and the events it spawns) carries
// one id end-to-end, so a single shipment can be traced across all services.
app.use((req, res, next) => {
  req.correlationId = req.headers['x-correlation-id'] || uuid();
  res.setHeader('x-correlation-id', req.correlationId);
  next();
});

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS shipments (
    id            UUID PRIMARY KEY,
    reference     TEXT UNIQUE NOT NULL,
    status        TEXT NOT NULL,
    origin        TEXT NOT NULL,
    destination   TEXT NOT NULL,
    mode          TEXT NOT NULL,
    incoterm      TEXT NOT NULL,
    hs_code       TEXT NOT NULL,
    description   TEXT,
    quantity      INTEGER,
    weight_kg     NUMERIC,
    goods_value   NUMERIC,
    freight       NUMERIC,
    insurance     NUMERIC,
    currency      TEXT,
    shipper_name      TEXT,
    shipper_country   TEXT,
    consignee_name    TEXT,
    consignee_country TEXT,
    compliance    JSONB,
    booking       JSONB,
    created_at    TIMESTAMPTZ DEFAULT now(),
    updated_at    TIMESTAMPTZ DEFAULT now()
  );
`;

const toApi = (r) => ({
  id: r.id,
  reference: r.reference,
  status: r.status,
  origin: r.origin,
  destination: r.destination,
  mode: r.mode,
  incoterm: r.incoterm,
  hsCode: r.hs_code,
  description: r.description,
  quantity: r.quantity,
  weightKg: r.weight_kg == null ? null : Number(r.weight_kg),
  goodsValue: r.goods_value == null ? null : Number(r.goods_value),
  freight: r.freight == null ? null : Number(r.freight),
  insurance: r.insurance == null ? null : Number(r.insurance),
  currency: r.currency,
  shipper: { name: r.shipper_name, country: r.shipper_country },
  consignee: { name: r.consignee_name, country: r.consignee_country },
  compliance: r.compliance,
  booking: r.booking,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// ---- REST API -------------------------------------------------------------

app.get('/health', (req, res) =>
  res.json({ status: 'UP', service: 'shipment-service', time: new Date().toISOString() }));

app.get('/shipments', async (req, res) => {
  const { rows } = await db.query('SELECT * FROM shipments ORDER BY created_at DESC');
  res.json(rows.map(toApi));
});

app.get('/shipments/:id', async (req, res) => {
  const { rows } = await db.query('SELECT * FROM shipments WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Shipment not found' });
  res.json(toApi(rows[0]));
});

app.post('/shipments', async (req, res) => {
  const b = req.body || {};
  const id = uuid();
  const reference = `HMS-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 89999)}`;
  const shipper = b.shipper || {};
  const consignee = b.consignee || {};
  try {
    await db.query(
      `INSERT INTO shipments
        (id, reference, status, origin, destination, mode, incoterm, hs_code, description,
         quantity, weight_kg, goods_value, freight, insurance, currency,
         shipper_name, shipper_country, consignee_name, consignee_country)
       VALUES ($1,$2,'SCREENING',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [id, reference, b.origin, b.destination, b.mode || 'OCEAN', b.incoterm || 'FOB',
        b.hsCode, b.description, b.quantity || 1, b.weightKg || 0, b.goodsValue || 0,
        b.freight || 0, b.insurance || 0, b.currency || 'USD',
        shipper.name, shipper.country, consignee.name, consignee.country],
    );

    // Fire the event that starts the saga. Carry a full snapshot so downstream
    // services can act without immediately calling us back.
    await broker.publish('shipment.created', {
      shipmentId: id,
      reference,
      correlationId: req.correlationId,
      snapshot: {
        origin: b.origin,
        destination: b.destination,
        mode: b.mode || 'OCEAN',
        incoterm: b.incoterm || 'FOB',
        hsCode: b.hsCode,
        description: b.description,
        quantity: b.quantity || 1,
        weightKg: b.weightKg || 0,
        goodsValue: b.goodsValue || 0,
        freight: b.freight || 0,
        insurance: b.insurance || 0,
        currency: b.currency || 'USD',
        shipper,
        consignee,
      },
    });

    const { rows } = await db.query('SELECT * FROM shipments WHERE id = $1', [id]);
    res.status(201).json(toApi(rows[0]));
  } catch (err) {
    logger.error('Create shipment failed', { error: err.message });
    res.status(500).json({ error: 'Could not create shipment' });
  }
});

// ---- Event choreography ---------------------------------------------------

async function setStatus(shipmentId, status, patch = {}) {
  const sets = ['status = $2', 'updated_at = now()'];
  const vals = [shipmentId, status];
  let i = 3;
  for (const [col, val] of Object.entries(patch)) {
    sets.push(`${col} = $${i}`);
    vals.push(val);
    i++;
  }
  await db.query(`UPDATE shipments SET ${sets.join(', ')} WHERE id = $1`, vals);
}

async function handleEvent(routingKey, evt) {
  switch (routingKey) {
    case 'compliance.cleared':
      await setStatus(evt.shipmentId, 'COMPLIANCE_CLEARED', { compliance: evt.compliance });
      break;
    case 'compliance.hold':
      await setStatus(evt.shipmentId, 'ON_HOLD', {
        compliance: { result: 'HOLD', reason: evt.reason },
      });
      break;
    case 'booking.confirmed':
      await setStatus(evt.shipmentId, 'BOOKED', { booking: evt.booking });
      break;
    case 'document.generated':
      await setStatus(evt.shipmentId, 'DOCUMENTS_READY');
      break;
    case 'tracking.milestone': {
      const next = evt.milestone?.status === 'DELIVERED' ? 'DELIVERED' : 'IN_TRANSIT';
      await setStatus(evt.shipmentId, next);
      break;
    }
    case 'customs.rejected':
      // Compensating transaction: a Customs officer rejected the held shipment.
      await setStatus(evt.shipmentId, 'CANCELLED', {
        compliance: { result: 'REJECTED', reason: evt.reason || 'Rejected by customs' },
      });
      break;
    default:
      break;
  }
  logger.info('Shipment updated from event', { routingKey, shipmentId: evt.shipmentId });
}

async function start() {
  await db.init(SCHEMA);
  await broker.connect();
  await broker.consume(
    'shipment-service.q',
    ['compliance.cleared', 'compliance.hold', 'booking.confirmed', 'document.generated', 'tracking.milestone', 'customs.rejected'],
    handleEvent,
  );
  app.listen(PORT, () => logger.info('Shipment service listening', { port: PORT }));
}

start().catch((err) => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
