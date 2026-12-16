/**
 * TRADE FINANCE SERVICE
 * ---------------------
 * Issues Letters of Credit (LC) against a shipment — the classic trade-finance
 * instrument that guarantees the seller gets paid once documents are presented.
 * LC issuance is client-initiated (REST), fetches the shipment value over a
 * synchronous call, persists the LC and emits `finance.lc.issued`.
 */
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');
const db = require('../lib/db');
const broker = require('../lib/broker');

const PORT = process.env.PORT || 4005;
const SHIPMENT_URL = process.env.SHIPMENT_SERVICE_URL || 'http://shipment:4001';

const app = express();
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  req.correlationId = req.headers['x-correlation-id'] || uuid();
  res.setHeader('x-correlation-id', req.correlationId);
  next();
});

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS letters_of_credit (
    id            UUID PRIMARY KEY,
    shipment_id   UUID NOT NULL,
    reference     TEXT,
    lc_number     TEXT UNIQUE NOT NULL,
    amount        NUMERIC,
    currency      TEXT,
    applicant     TEXT,
    beneficiary   TEXT,
    issuing_bank  TEXT,
    advising_bank TEXT,
    incoterm      TEXT,
    status        TEXT NOT NULL,
    terms         JSONB,
    created_at    TIMESTAMPTZ DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_lc_shipment ON letters_of_credit (shipment_id);
`;

const round = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

app.get('/health', (req, res) =>
  res.json({ status: 'UP', service: 'finance-service', time: new Date().toISOString() }));

app.get('/finance/lc/:shipmentId', async (req, res) => {
  const { rows } = await db.query(
    'SELECT * FROM letters_of_credit WHERE shipment_id = $1 ORDER BY created_at DESC LIMIT 1',
    [req.params.shipmentId],
  );
  if (!rows.length) return res.status(404).json({ error: 'No LC issued for this shipment' });
  res.json(rows[0]);
});

// Issue a Letter of Credit for a shipment.
app.post('/finance/lc', async (req, res) => {
  const { shipmentId, issuingBank, advisingBank } = req.body || {};
  if (!shipmentId) return res.status(400).json({ error: 'shipmentId is required' });

  let shipment;
  try {
    const { data } = await axios.get(`${SHIPMENT_URL}/shipments/${shipmentId}`, {
      headers: { 'x-correlation-id': req.correlationId }, timeout: 5000,
    });
    shipment = data;
  } catch (err) {
    return res.status(502).json({ error: 'Could not reach shipment service', detail: err.message });
  }

  const amount = round((shipment.goodsValue || 0) + (shipment.freight || 0) + (shipment.insurance || 0));
  const lcNumber = `LC-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 899999)}`;
  const id = uuid();
  const terms = {
    documentsRequired: ['Commercial Invoice', 'Bill of Lading', 'Certificate of Origin', 'Packing List'],
    latestShipmentDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    expiryDate: new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10),
    partialShipments: 'NOT ALLOWED',
    transhipment: 'ALLOWED',
    rulesGoverning: 'UCP 600',
  };

  // LC is applied for, then waits for the issuing bank to APPROVE it (human step
  // handled in the Trade Finance portal) — it is not active until then.
  await db.query(
    `INSERT INTO letters_of_credit
       (id, shipment_id, reference, lc_number, amount, currency, applicant, beneficiary,
        issuing_bank, advising_bank, incoterm, status, terms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'PENDING_APPROVAL',$12)`,
    [id, shipmentId, shipment.reference, lcNumber, amount, shipment.currency || 'USD',
      shipment.consignee?.name || 'Buyer', shipment.shipper?.name || 'Seller',
      issuingBank || "Buyer's Bank Intl.", advisingBank || "Seller's Bank Ltd.",
      shipment.incoterm, JSON.stringify(terms)],
  );

  await broker.publish('finance.lc.pending', {
    shipmentId, reference: shipment.reference, correlationId: req.correlationId,
    lc: { lcNumber, amount, currency: shipment.currency || 'USD' },
  });

  const { rows } = await db.query('SELECT * FROM letters_of_credit WHERE id = $1', [id]);
  logger.info('Letter of Credit applied for (pending approval)', { shipmentId, lcNumber, amount });
  res.status(201).json(rows[0]);
});

// React to the bank's decision from the Trade Finance portal.
async function handleLcDecision(rk, evt) {
  const status = rk === 'finance.lc.approved' ? 'ACTIVE' : 'REJECTED';
  const { rows } = await db.query(
    'SELECT * FROM letters_of_credit WHERE shipment_id = $1 ORDER BY created_at DESC LIMIT 1', [evt.shipmentId]);
  if (!rows.length) return;
  await db.query('UPDATE letters_of_credit SET status = $2 WHERE id = $1', [rows[0].id, status]);
  await broker.publish('finance.lc.decided', {
    shipmentId: evt.shipmentId, reference: rows[0].reference, correlationId: evt.correlationId,
    status, lcNumber: rows[0].lc_number,
  });
  logger.info('LC decision applied', { shipmentId: evt.shipmentId, status });
}

async function start() {
  await db.init(SCHEMA);
  await broker.connect();
  await broker.consume('finance-service.q', ['finance.lc.approved', 'finance.lc.rejected'], handleLcDecision);
  app.listen(PORT, () => logger.info('Finance service listening', { port: PORT }));
}

start().catch((err) => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
