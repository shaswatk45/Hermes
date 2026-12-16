/**
 * BOOKING & CARRIER SERVICE
 * -------------------------
 * Reacts to `compliance.cleared`: selects a carrier and builds a MULTIMODAL
 * route (road pre-carriage -> ocean/air main leg -> road on-carriage), prices
 * the freight, computes ETD/ETA, persists the booking and emits
 * `booking.confirmed`. Demonstrates trade-lane routing & transport modes.
 */
const express = require('express');
const cors = require('cors');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');
const db = require('../lib/db');
const broker = require('../lib/broker');

const PORT = process.env.PORT || 4002;
const app = express();
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  req.correlationId = req.headers['x-correlation-id'] || uuid();
  res.setHeader('x-correlation-id', req.correlationId);
  next();
});

// Carrier catalogue keyed by transport mode.
const CARRIERS = {
  OCEAN: [
    { name: 'Maersk Line', serviceLevel: 'FCL Standard', ratePerKg: 0.9, transitDays: 24 },
    { name: 'MSC', serviceLevel: 'FCL Economy', ratePerKg: 0.75, transitDays: 30 },
    { name: 'CMA CGM', serviceLevel: 'LCL Express', ratePerKg: 1.25, transitDays: 20 },
  ],
  AIR: [
    { name: 'Lufthansa Cargo', serviceLevel: 'Air Express', ratePerKg: 4.5, transitDays: 3 },
    { name: 'Emirates SkyCargo', serviceLevel: 'Air Standard', ratePerKg: 3.8, transitDays: 5 },
  ],
  ROAD: [
    { name: 'DB Schenker', serviceLevel: 'FTL', ratePerKg: 1.6, transitDays: 6 },
  ],
};

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS bookings (
    id            UUID PRIMARY KEY,
    shipment_id   UUID NOT NULL,
    reference     TEXT,
    carrier       TEXT NOT NULL,
    service_level TEXT,
    mode          TEXT,
    route         JSONB,
    etd           TIMESTAMPTZ,
    eta           TIMESTAMPTZ,
    freight_cost  NUMERIC,
    currency      TEXT,
    created_at    TIMESTAMPTZ DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_bookings_shipment ON bookings (shipment_id);
`;

const addDays = (date, days) => new Date(date.getTime() + days * 86400000);
const round = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Pick the cheapest carrier for the requested mode, then build the route legs.
function buildBooking(snapshot) {
  const mode = (snapshot.mode || 'OCEAN').toUpperCase();
  const fleet = CARRIERS[mode] || CARRIERS.OCEAN;
  const carrier = [...fleet].sort((a, b) => a.ratePerKg - b.ratePerKg)[0];

  const weight = Math.max(1, Number(snapshot.weightKg) || 1);
  const mainFreight = round(weight * carrier.ratePerKg + 150); // + fixed handling

  const etd = addDays(new Date(), 3); // departs in 3 days
  const preCarriageDays = 2;
  const onCarriageDays = 2;
  const mainArrival = addDays(etd, carrier.transitDays);
  const eta = addDays(mainArrival, onCarriageDays);

  const hub = mode === 'AIR' ? 'Airport Hub' : mode === 'ROAD' ? 'Inland Terminal' : 'Container Port';

  const route = {
    mode,
    legs: [
      {
        sequence: 1, mode: 'ROAD', type: 'Pre-carriage',
        from: snapshot.origin, to: `${snapshot.origin} ${hub}`,
        departs: new Date().toISOString(), arrives: addDays(new Date(), preCarriageDays).toISOString(),
      },
      {
        sequence: 2, mode, type: 'Main carriage', carrier: carrier.name,
        from: `${snapshot.origin} ${hub}`, to: `${snapshot.destination} ${hub}`,
        departs: etd.toISOString(), arrives: mainArrival.toISOString(),
      },
      {
        sequence: 3, mode: 'ROAD', type: 'On-carriage',
        from: `${snapshot.destination} ${hub}`, to: snapshot.destination,
        departs: mainArrival.toISOString(), arrives: eta.toISOString(),
      },
    ],
  };

  return {
    carrier: carrier.name,
    serviceLevel: carrier.serviceLevel,
    mode,
    route,
    etd: etd.toISOString(),
    eta: eta.toISOString(),
    freightCost: mainFreight,
    currency: snapshot.currency || 'USD',
  };
}

// ---- REST API -------------------------------------------------------------

app.get('/health', (req, res) =>
  res.json({ status: 'UP', service: 'booking-service', time: new Date().toISOString() }));

app.get('/carriers', (req, res) => res.json(CARRIERS));

app.get('/bookings/:shipmentId', async (req, res) => {
  const { rows } = await db.query(
    'SELECT * FROM bookings WHERE shipment_id = $1 ORDER BY created_at DESC LIMIT 1',
    [req.params.shipmentId],
  );
  if (!rows.length) return res.status(404).json({ error: 'No booking found' });
  res.json(rows[0]);
});

// ---- Event choreography ---------------------------------------------------

async function handleComplianceCleared(evt) {
  const snapshot = evt.snapshot || {};
  const b = buildBooking(snapshot);
  const id = uuid();

  await db.query(
    `INSERT INTO bookings
       (id, shipment_id, reference, carrier, service_level, mode, route, etd, eta, freight_cost, currency)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, evt.shipmentId, evt.reference, b.carrier, b.serviceLevel, b.mode,
      JSON.stringify(b.route), b.etd, b.eta, b.freightCost, b.currency],
  );

  await broker.publish('booking.confirmed', {
    shipmentId: evt.shipmentId,
    reference: evt.reference,
    correlationId: evt.correlationId,
    booking: b,
  });
  logger.info('Booking confirmed', { shipmentId: evt.shipmentId, carrier: b.carrier, mode: b.mode });
}

async function start() {
  await db.init(SCHEMA);
  await broker.connect();
  await broker.consume('booking-service.q', ['compliance.cleared'],
    (rk, evt) => handleComplianceCleared(evt));
  app.listen(PORT, () => logger.info('Booking service listening', { port: PORT }));
}

start().catch((err) => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
