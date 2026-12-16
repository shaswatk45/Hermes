/**
 * WORKFLOW / SAGA-ORCHESTRATOR SERVICE
 * ------------------------------------
 * The coordination hub that makes HERMES more than a linear pipeline.
 *   1. SAGA STATE: subscribes to every domain event and maintains the live
 *      state of each shipment's saga (screening → booking → docs → finance →
 *      tracking), including COMPENSATED (rolled-back) sagas.
 *   2. HUMAN-TASK QUEUE: turns events that need a human decision into tasks for
 *      a specific ROLE — Customs officers (review a compliance HOLD) and Banks
 *      (approve a Letter of Credit). These power the role-based portals.
 *   3. COORDINATION: when an officer resolves a task it publishes a decision
 *      event (customs.cleared / customs.rejected / finance.lc.approved …) that
 *      other services react to — resuming the saga or compensating it.
 * This is orchestration-based saga coordination on top of the choreography.
 */
const express = require('express');
const cors = require('cors');
const { v4: uuid } = require('uuid');
const logger = require('../lib/logger');
const db = require('../lib/db');
const broker = require('../lib/broker');

const PORT = process.env.PORT || 4008;
const app = express();
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  req.correlationId = req.headers['x-correlation-id'] || uuid();
  res.setHeader('x-correlation-id', req.correlationId);
  next();
});

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS sagas (
    shipment_id  UUID PRIMARY KEY,
    reference    TEXT,
    origin       TEXT,
    destination  TEXT,
    snapshot     JSONB,
    steps        JSONB NOT NULL DEFAULT '{}',
    state        TEXT NOT NULL DEFAULT 'RUNNING',
    created_at   TIMESTAMPTZ DEFAULT now(),
    updated_at   TIMESTAMPTZ DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id           UUID PRIMARY KEY,
    shipment_id  UUID,
    reference    TEXT,
    role         TEXT NOT NULL,
    type         TEXT NOT NULL,
    title        TEXT,
    detail       JSONB,
    status       TEXT NOT NULL DEFAULT 'OPEN',
    decision     TEXT,
    note         TEXT,
    resolved_by  TEXT,
    created_at   TIMESTAMPTZ DEFAULT now(),
    resolved_at  TIMESTAMPTZ
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_role ON tasks (role, status);
  CREATE INDEX IF NOT EXISTS idx_tasks_ship ON tasks (shipment_id);
`;

// ---- Saga state -----------------------------------------------------------

async function getSaga(id) {
  const { rows } = await db.query('SELECT * FROM sagas WHERE shipment_id = $1', [id]);
  return rows[0] || null;
}

async function upsertSaga(id, fields) {
  const existing = await getSaga(id);
  const steps = Object.assign({}, existing ? existing.steps : {}, fields.steps || {});
  const ref = fields.reference ?? (existing ? existing.reference : null);
  const origin = fields.origin ?? (existing ? existing.origin : null);
  const destination = fields.destination ?? (existing ? existing.destination : null);
  const snapshot = fields.snapshot ?? (existing ? existing.snapshot : null);
  const state = fields.state ?? (existing ? existing.state : 'RUNNING');
  if (existing) {
    await db.query(
      `UPDATE sagas SET reference=$2, origin=$3, destination=$4, snapshot=$5, steps=$6, state=$7, updated_at=now()
       WHERE shipment_id=$1`,
      [id, ref, origin, destination, snapshot ? JSON.stringify(snapshot) : null, JSON.stringify(steps), state],
    );
  } else {
    await db.query(
      `INSERT INTO sagas (shipment_id, reference, origin, destination, snapshot, steps, state)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, ref, origin, destination, snapshot ? JSON.stringify(snapshot) : null, JSON.stringify(steps), state],
    );
  }
}

async function createTask(t) {
  const { rows } = await db.query(
    `SELECT 1 FROM tasks WHERE shipment_id=$1 AND type=$2 AND status='OPEN' LIMIT 1`,
    [t.shipmentId, t.type],
  );
  if (rows.length) return; // idempotent — don't duplicate on event redelivery
  await db.query(
    `INSERT INTO tasks (id, shipment_id, reference, role, type, title, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [uuid(), t.shipmentId, t.reference, t.role, t.type, t.title, JSON.stringify(t.detail || {})],
  );
  logger.info('Human task created', { role: t.role, type: t.type, shipmentId: t.shipmentId });
}

async function resolveOpenTasks(shipmentId, type, decision) {
  await db.query(
    `UPDATE tasks SET status='RESOLVED', decision=$3, resolved_by='system', resolved_at=now()
     WHERE shipment_id=$1 AND type=$2 AND status='OPEN'`,
    [shipmentId, type, decision],
  );
}

// ---- Event choreography (build saga state + spawn human tasks) -------------

async function handleEvent(rk, evt) {
  const id = evt.shipmentId;
  if (!id) return;
  switch (rk) {
    case 'shipment.created':
      await upsertSaga(id, {
        reference: evt.reference, origin: evt.snapshot?.origin, destination: evt.snapshot?.destination,
        snapshot: evt.snapshot, steps: { created: 'DONE', screening: 'RUNNING' }, state: 'RUNNING',
      });
      break;
    case 'compliance.hold':
      await upsertSaga(id, { reference: evt.reference, steps: { screening: 'HELD' }, state: 'HELD' });
      await createTask({
        shipmentId: id, reference: evt.reference, role: 'CUSTOMS', type: 'REVIEW_HOLD',
        title: `Customs review — ${evt.reference}`, detail: { reason: evt.reason, partyChecks: evt.partyChecks },
      });
      break;
    case 'compliance.cleared':
      await upsertSaga(id, { reference: evt.reference, steps: { screening: 'CLEARED', booking: 'RUNNING' }, state: 'RUNNING' });
      await resolveOpenTasks(id, 'REVIEW_HOLD', 'CLEAR');
      break;
    case 'booking.confirmed':
      await upsertSaga(id, { steps: { booking: 'DONE', documentation: 'RUNNING' } });
      break;
    case 'document.generated':
      await upsertSaga(id, { steps: { documentation: 'DONE' } });
      break;
    case 'finance.lc.pending':
      await upsertSaga(id, { steps: { finance: 'PENDING' } });
      await createTask({
        shipmentId: id, reference: evt.reference, role: 'BANK', type: 'APPROVE_LC',
        title: `Letter of Credit approval — ${evt.reference}`, detail: { lc: evt.lc },
      });
      break;
    case 'finance.lc.decided':
      await upsertSaga(id, { steps: { finance: evt.status } });
      await resolveOpenTasks(id, 'APPROVE_LC', evt.status === 'ACTIVE' ? 'APPROVE' : 'REJECT');
      break;
    case 'tracking.milestone':
      if (evt.milestone?.status === 'DELIVERED') await upsertSaga(id, { steps: { tracking: 'DELIVERED' }, state: 'COMPLETED' });
      else await upsertSaga(id, { steps: { tracking: 'IN_TRANSIT' } });
      break;
    case 'customs.rejected':
      await upsertSaga(id, { steps: { screening: 'REJECTED' }, state: 'COMPENSATED' });
      break;
    default:
      break;
  }
}

// ---- REST API -------------------------------------------------------------

app.get('/health', (req, res) =>
  res.json({ status: 'UP', service: 'workflow-service', time: new Date().toISOString() }));

app.get('/workflow/tasks', async (req, res) => {
  const { role } = req.query;
  const status = req.query.status || 'OPEN';
  const params = []; const where = [];
  if (role) { params.push(role); where.push(`role = $${params.length}`); }
  if (status && status !== 'ALL') { params.push(status); where.push(`status = $${params.length}`); }
  const sql = 'SELECT * FROM tasks' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY created_at DESC LIMIT 200';
  const { rows } = await db.query(sql, params);
  res.json(rows);
});

app.get('/workflow/stats', async (req, res) => {
  const { rows: tr } = await db.query(`SELECT role, count(*) FILTER (WHERE status='OPEN') AS open FROM tasks GROUP BY role`);
  const { rows: sr } = await db.query(`SELECT state, count(*) FROM sagas GROUP BY state`);
  res.json({
    openByRole: Object.fromEntries(tr.map((r) => [r.role, Number(r.open)])),
    openTotal: tr.reduce((a, r) => a + Number(r.open), 0),
    sagaStates: Object.fromEntries(sr.map((r) => [r.state, Number(r.count)])),
  });
});

app.get('/workflow/sagas', async (req, res) => {
  const { rows } = await db.query(
    'SELECT shipment_id, reference, origin, destination, steps, state, updated_at FROM sagas ORDER BY updated_at DESC LIMIT 100');
  res.json(rows);
});

app.get('/workflow/sagas/:id', async (req, res) => {
  const s = await getSaga(req.params.id);
  if (!s) return res.status(404).json({ error: 'No saga for this shipment' });
  res.json(s);
});

// Resolve a human task -> publish the decision event that coordinates the services.
app.post('/workflow/tasks/:id/resolve', async (req, res) => {
  const { decision, note, actor } = req.body || {};
  const { rows } = await db.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Task not found' });
  const task = rows[0];
  if (task.status !== 'OPEN') return res.status(409).json({ error: 'Task already resolved' });

  const saga = await getSaga(task.shipment_id);
  const base = {
    shipmentId: task.shipment_id, reference: task.reference,
    correlationId: req.correlationId, note: note || null, actor: actor || 'operator',
  };

  if (task.type === 'REVIEW_HOLD') {
    if (decision === 'CLEAR') await broker.publish('customs.cleared', { ...base, snapshot: saga ? saga.snapshot : null });
    else if (decision === 'REJECT') await broker.publish('customs.rejected', { ...base, reason: note || 'Rejected by customs officer' });
    else return res.status(400).json({ error: 'decision must be CLEAR or REJECT' });
  } else if (task.type === 'APPROVE_LC') {
    if (decision === 'APPROVE') await broker.publish('finance.lc.approved', base);
    else if (decision === 'REJECT') await broker.publish('finance.lc.rejected', base);
    else return res.status(400).json({ error: 'decision must be APPROVE or REJECT' });
  } else {
    return res.status(400).json({ error: 'Unknown task type' });
  }

  await db.query(
    `UPDATE tasks SET status='RESOLVED', decision=$2, note=$3, resolved_by=$4, resolved_at=now() WHERE id=$1`,
    [task.id, decision, note || null, actor || 'operator'],
  );
  logger.info('Task resolved', { taskId: task.id, type: task.type, decision });
  res.json({ ok: true, taskId: task.id, decision });
});

async function start() {
  await db.init(SCHEMA);
  await broker.connect();
  await broker.consume('workflow-service.q', [
    'shipment.created', 'compliance.hold', 'compliance.cleared', 'booking.confirmed',
    'document.generated', 'finance.lc.pending', 'finance.lc.decided', 'tracking.milestone',
    'customs.rejected',
  ], handleEvent);
  app.listen(PORT, () => logger.info('Workflow service listening', { port: PORT }));
}

start().catch((err) => {
  logger.error('Startup failed', { error: err.message });
  process.exit(1);
});
