/**
 * TRADE DOCUMENTATION SERVICE
 * ---------------------------
 * Reacts to `booking.confirmed`. To build the documents it needs the full
 * shipment record, so it makes a SYNCHRONOUS REST call to the Shipment service
 * (service-to-service request/response) — contrasting with the asynchronous
 * event flow everywhere else. Generates:
 *   - Bill of Lading (B/L)
 *   - Commercial Invoice
 *   - Certificate of Origin
 *   - Packing List
 * then emits `document.generated`.
 */
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');
const db = require('../lib/db');
const broker = require('../lib/broker');

const PORT = process.env.PORT || 4004;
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
  CREATE TABLE IF NOT EXISTS documents (
    id           UUID PRIMARY KEY,
    shipment_id  UUID NOT NULL,
    reference    TEXT,
    type         TEXT NOT NULL,
    doc_number   TEXT NOT NULL,
    payload      JSONB,
    created_at   TIMESTAMPTZ DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_documents_shipment ON documents (shipment_id);
`;

const docNo = (prefix) => `${prefix}-${Date.now().toString().slice(-8)}-${Math.floor(100 + Math.random() * 899)}`;
const round = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function generateDocuments(shipment, booking) {
  const unitPrice = shipment.quantity ? round(shipment.goodsValue / shipment.quantity) : shipment.goodsValue;

  const billOfLading = {
    type: 'BILL_OF_LADING',
    docNumber: docNo('BL'),
    carrier: booking?.carrier,
    vesselMode: booking?.mode,
    portOfLoading: shipment.origin,
    portOfDischarge: shipment.destination,
    shipper: shipment.shipper,
    consignee: shipment.consignee,
    cargoDescription: shipment.description,
    hsCode: shipment.hsCode,
    grossWeightKg: shipment.weightKg,
    packages: shipment.quantity,
    freightTerms: shipment.incoterm,
    issuedAt: new Date().toISOString(),
  };

  const commercialInvoice = {
    type: 'COMMERCIAL_INVOICE',
    docNumber: docNo('INV'),
    seller: shipment.shipper,
    buyer: shipment.consignee,
    incoterm: shipment.incoterm,
    currency: shipment.currency,
    lineItems: [{
      description: shipment.description,
      hsCode: shipment.hsCode,
      quantity: shipment.quantity,
      unitPrice,
      amount: round(shipment.goodsValue),
    }],
    freight: round(shipment.freight || booking?.freightCost || 0),
    insurance: round(shipment.insurance || 0),
    totalValue: round((shipment.goodsValue || 0) + (shipment.freight || 0) + (shipment.insurance || 0)),
    issuedAt: new Date().toISOString(),
  };

  const certificateOfOrigin = {
    type: 'CERTIFICATE_OF_ORIGIN',
    docNumber: docNo('CO'),
    exporter: shipment.shipper,
    importer: shipment.consignee,
    countryOfOrigin: shipment.shipper?.country,
    countryOfDestination: shipment.consignee?.country,
    goods: shipment.description,
    hsCode: shipment.hsCode,
    declaration: 'The undersigned hereby declares that the above goods wholly originate in the stated country of origin.',
    issuedAt: new Date().toISOString(),
  };

  const packingList = {
    type: 'PACKING_LIST',
    docNumber: docNo('PL'),
    shipper: shipment.shipper,
    consignee: shipment.consignee,
    totalPackages: shipment.quantity,
    totalGrossWeightKg: shipment.weightKg,
    contents: shipment.description,
    issuedAt: new Date().toISOString(),
  };

  return [billOfLading, commercialInvoice, certificateOfOrigin, packingList];
}

// ---- REST API -------------------------------------------------------------

app.get('/health', (req, res) =>
  res.json({ status: 'UP', service: 'documentation-service', time: new Date().toISOString() }));

app.get('/documents/:shipmentId', async (req, res) => {
  const { rows } = await db.query(
    'SELECT * FROM documents WHERE shipment_id = $1 ORDER BY created_at ASC',
    [req.params.shipmentId],
  );
  res.json(rows);
});

app.get('/documents/:shipmentId/:type', async (req, res) => {
  const { rows } = await db.query(
    'SELECT * FROM documents WHERE shipment_id = $1 AND type = $2 ORDER BY created_at DESC LIMIT 1',
    [req.params.shipmentId, req.params.type.toUpperCase()],
  );
  if (!rows.length) return res.status(404).json({ error: 'Document not found' });
  res.json(rows[0]);
});

// ---- Event choreography ---------------------------------------------------

async function handleBookingConfirmed(evt) {
  // Synchronous service-to-service call to fetch the authoritative shipment.
  let shipment;
  try {
    const { data } = await axios.get(`${SHIPMENT_URL}/shipments/${evt.shipmentId}`, {
      headers: { 'x-correlation-id': evt.correlationId },
      timeout: 5000,
    });
    shipment = data;
  } catch (err) {
    logger.error('Could not fetch shipment for documents', { error: err.message, shipmentId: evt.shipmentId });
    throw err; // let the broker retry/dead-letter
  }

  const docs = generateDocuments(shipment, evt.booking);
  for (const doc of docs) {
    await db.query(
      `INSERT INTO documents (id, shipment_id, reference, type, doc_number, payload)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [uuid(), evt.shipmentId, evt.reference, doc.type, doc.docNumber, JSON.stringify(doc)],
    );
  }

  await broker.publish('document.generated', {
    shipmentId: evt.shipmentId,
    reference: evt.reference,
    correlationId: evt.correlationId,
    documents: docs.map((d) => ({ type: d.type, docNumber: d.docNumber })),
  });
  logger.info('Trade documents generated', { shipmentId: evt.shipmentId, count: docs.length });
}

async function start() {
  await db.init(SCHEMA);
  await broker.connect();
  await broker.consume('documentation-service.q', ['booking.confirmed'],
    (rk, evt) => handleBookingConfirmed(evt));
  app.listen(PORT, () => logger.info('Documentation service listening', { port: PORT }));
}

start().catch((err) => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
