/**
 * COMPLIANCE & CUSTOMS SERVICE  (Global Trade Management core)
 * ------------------------------------------------------------
 * Reacts to `shipment.created` and performs:
 *   1. HS code validation / classification lookup
 *   2. Denied-party + sanctioned-country screening
 *   3. Duty + import-VAT + landed-cost calculation (Incoterms-aware)
 * Emits `compliance.cleared` (with a full cost breakdown) or
 * `compliance.hold` (with a reason) — the decision that lets the saga proceed
 * or stops it. Also exposes standalone GTM tools used by the dashboard.
 */
const express = require('express');
const cors = require('cors');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');
const db = require('../lib/db');
const broker = require('../lib/broker');
const ref = require('./reference');

const PORT = process.env.PORT || 4003;
const app = express();
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  req.correlationId = req.headers['x-correlation-id'] || uuid();
  res.setHeader('x-correlation-id', req.correlationId);
  next();
});

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS screenings (
    id            UUID PRIMARY KEY,
    shipment_id   UUID NOT NULL,
    reference     TEXT,
    result        TEXT NOT NULL,
    reason        TEXT,
    hs_code       TEXT,
    duty_rate     NUMERIC,
    duty_amount   NUMERIC,
    landed_cost   NUMERIC,
    breakdown     JSONB,
    party_checks  JSONB,
    created_at    TIMESTAMPTZ DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_screenings_shipment ON screenings (shipment_id);
`;

// ---- Core GTM logic -------------------------------------------------------

function round(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }

// Denied-party & sanctioned-country screening.
function screenParties({ shipper = {}, consignee = {}, origin, destination }) {
  const checks = [];
  let blocked = false;
  let reason = null;

  const originCc = (origin || '').slice(0, 2).toUpperCase();
  const destCc = (destination || '').slice(0, 2).toUpperCase();

  for (const [role, party] of [['shipper', shipper], ['consignee', consignee]]) {
    const name = (party.name || '').trim();
    const hit = ref.DENIED_PARTIES.find((d) => name && name.toLowerCase().includes(d.toLowerCase().slice(0, 8)));
    const match = ref.DENIED_PARTIES.find((d) => name && d.toLowerCase() === name.toLowerCase()) || (hit ? name : null);
    checks.push({ role, name, deniedPartyMatch: Boolean(match), list: 'Consolidated Denied Parties' });
    if (match) { blocked = true; reason = `Denied-party match on ${role}: "${name}"`; }
  }

  for (const [label, cc] of [['origin', originCc], ['destination', destCc]]) {
    const sanctioned = ref.SANCTIONED_COUNTRIES.includes(cc);
    checks.push({ role: `${label}-country`, country: cc, sanctioned, list: 'Embargo / Sanctions' });
    if (sanctioned && !blocked) { blocked = true; reason = `Sanctioned ${label} country: ${cc}`; }
  }

  return { blocked, reason, checks };
}

// Duty + VAT + landed cost. Duty base is the CIF customs value.
function calcLandedCost({ goodsValue = 0, freight = 0, insurance = 0, hsCode, destination, origin, incoterm = 'FOB' }) {
  const hs = ref.HS_CODES[hsCode];
  const baseDuty = hs ? hs.baseDuty : 0.05; // fallback rate for unknown codes
  const originCc = (origin || '').slice(0, 2).toUpperCase();
  const destCc = (destination || '').slice(0, 2).toUpperCase();

  const modifier = ref.COUNTRY_DUTY_MODIFIER[originCc] || 0;
  const dutyRate = Math.max(0, round((baseDuty + modifier) * 1000) / 1000);
  const vatRate = ref.VAT_RATE[destCc] != null ? ref.VAT_RATE[destCc] : 0.1;

  const customsValue = round(Number(goodsValue) + Number(freight) + Number(insurance)); // CIF basis
  const duty = round(customsValue * dutyRate);
  const importVat = round((customsValue + duty) * vatRate);
  const brokerageFee = round(Math.max(45, customsValue * 0.003)); // flat-ish customs brokerage
  const landedCost = round(Number(goodsValue) + Number(freight) + Number(insurance) + duty + importVat + brokerageFee);

  const incoDef = ref.INCOTERMS[incoterm] || ref.INCOTERMS.FOB;

  return {
    hsCode,
    hsDescription: hs ? hs.description : 'Unknown / unclassified — provisional rate applied',
    hsKnown: Boolean(hs),
    incoterm,
    incotermName: incoDef.name,
    dutyRate,
    vatRate,
    breakdown: {
      goodsValue: round(goodsValue),
      freight: round(freight),
      insurance: round(insurance),
      customsValue,
      duty,
      importVat,
      brokerageFee,
    },
    landedCost,
    costResponsibility: {
      freight: incoDef.freightBy,
      insurance: incoDef.insuranceBy,
    },
  };
}

// ---- REST API -------------------------------------------------------------

app.get('/health', (req, res) =>
  res.json({ status: 'UP', service: 'compliance-service', time: new Date().toISOString() }));

app.get('/screenings/:shipmentId', async (req, res) => {
  const { rows } = await db.query(
    'SELECT * FROM screenings WHERE shipment_id = $1 ORDER BY created_at DESC LIMIT 1',
    [req.params.shipmentId],
  );
  if (!rows.length) return res.status(404).json({ error: 'No screening found' });
  res.json(rows[0]);
});

app.get('/reference/incoterms', (req, res) => res.json(ref.INCOTERMS));
app.get('/reference/hs-codes', (req, res) =>
  res.json(Object.entries(ref.HS_CODES).map(([code, v]) => ({ code, ...v }))));
app.get('/reference/sanctioned-countries', (req, res) => res.json(ref.SANCTIONED_COUNTRIES));

// Standalone landed-cost calculator (used by the dashboard's "Trade Tools").
app.post('/duty-calculator', (req, res) => {
  res.json(calcLandedCost(req.body || {}));
});

// Standalone denied-party screening tool.
app.post('/screen', (req, res) => {
  res.json(screenParties(req.body || {}));
});

// ---- Event choreography ---------------------------------------------------

async function handleShipmentCreated(evt) {
  const s = evt.snapshot || {};
  const parties = screenParties({
    shipper: s.shipper,
    consignee: s.consignee,
    origin: s.origin,
    destination: s.destination,
  });

  const id = uuid();

  if (parties.blocked) {
    await db.query(
      `INSERT INTO screenings (id, shipment_id, reference, result, reason, hs_code, party_checks)
       VALUES ($1,$2,$3,'HOLD',$4,$5,$6)`,
      [id, evt.shipmentId, evt.reference, parties.reason, s.hsCode, JSON.stringify(parties.checks)],
    );
    await broker.publish('compliance.hold', {
      shipmentId: evt.shipmentId,
      reference: evt.reference,
      correlationId: evt.correlationId,
      result: 'HOLD',
      reason: parties.reason,
      partyChecks: parties.checks,
    });
    logger.warn('Shipment placed ON HOLD', { shipmentId: evt.shipmentId, reason: parties.reason });
    return;
  }

  const costing = calcLandedCost({
    goodsValue: s.goodsValue,
    freight: s.freight,
    insurance: s.insurance,
    hsCode: s.hsCode,
    destination: s.destination,
    origin: s.origin,
    incoterm: s.incoterm,
  });

  await db.query(
    `INSERT INTO screenings
       (id, shipment_id, reference, result, hs_code, duty_rate, duty_amount, landed_cost, breakdown, party_checks)
     VALUES ($1,$2,$3,'CLEARED',$4,$5,$6,$7,$8,$9)`,
    [id, evt.shipmentId, evt.reference, costing.hsCode, costing.dutyRate,
      costing.breakdown.duty, costing.landedCost,
      JSON.stringify(costing), JSON.stringify(parties.checks)],
  );

  await broker.publish('compliance.cleared', {
    shipmentId: evt.shipmentId,
    reference: evt.reference,
    correlationId: evt.correlationId,
    result: 'CLEARED',
    compliance: { ...costing, partyChecks: parties.checks },
    snapshot: s, // forward so Booking can route without calling us back
  });
  logger.info('Shipment CLEARED by compliance', {
    shipmentId: evt.shipmentId, dutyRate: costing.dutyRate, landedCost: costing.landedCost,
  });
}

// A Customs officer cleared a held shipment in the portal: compute the duty/
// landed cost now (screening was skipped on the HOLD) and re-emit
// `compliance.cleared` so Booking and the rest of the saga proceed.
async function handleCustomsCleared(evt) {
  const s = evt.snapshot || {};
  const costing = calcLandedCost({
    goodsValue: s.goodsValue, freight: s.freight, insurance: s.insurance,
    hsCode: s.hsCode, destination: s.destination, origin: s.origin, incoterm: s.incoterm,
  });
  await db.query(
    `INSERT INTO screenings
       (id, shipment_id, reference, result, hs_code, duty_rate, duty_amount, landed_cost, breakdown, party_checks)
     VALUES ($1,$2,$3,'CLEARED',$4,$5,$6,$7,$8,$9)`,
    [uuid(), evt.shipmentId, evt.reference, costing.hsCode, costing.dutyRate,
      costing.breakdown.duty, costing.landedCost, JSON.stringify(costing),
      JSON.stringify([{ role: 'manual-override', clearedBy: evt.actor || 'customs officer', note: evt.note || null }])],
  );
  await broker.publish('compliance.cleared', {
    shipmentId: evt.shipmentId, reference: evt.reference, correlationId: evt.correlationId,
    result: 'CLEARED', compliance: { ...costing, manualOverride: true, partyChecks: [] }, snapshot: s,
  });
  logger.info('Manual customs clearance → compliance.cleared', { shipmentId: evt.shipmentId });
}

async function start() {
  await db.init(SCHEMA);
  await broker.connect();
  await broker.consume('compliance-service.q', ['shipment.created', 'customs.cleared'],
    (rk, evt) => (rk === 'customs.cleared' ? handleCustomsCleared(evt) : handleShipmentCreated(evt)));
  app.listen(PORT, () => logger.info('Compliance service listening', { port: PORT }));
}

start().catch((err) => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
