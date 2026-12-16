// Event bus wrapper over RabbitMQ (AMQP) using a durable TOPIC exchange.
// This is the backbone of the system's EVENT-DRIVEN / CHOREOGRAPHED SAGA:
// services publish domain events and react to others' events, staying
// loosely coupled (no service calls another to run the workflow).
const amqp = require('amqplib');
const logger = require('./logger');
const { retry } = require('./retry');

const EXCHANGE = 'freight.events';
let channel = null;

async function connect() {
  const url = process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672';
  const conn = await retry(() => amqp.connect(url), { label: 'rabbitmq connection' });
  conn.on('close', () => {
    logger.error('Broker connection closed — exiting so the orchestrator restarts us');
    process.exit(1);
  });
  conn.on('error', (err) => logger.error('Broker connection error', { error: err.message }));
  channel = await conn.createChannel();
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  logger.info('Connected to event bus', { exchange: EXCHANGE });
  return channel;
}

// Publish a domain event. `routingKey` is e.g. "shipment.created".
async function publish(routingKey, message) {
  if (!channel) throw new Error('Broker channel not initialised');
  const payload = Buffer.from(JSON.stringify(message));
  channel.publish(EXCHANGE, routingKey, payload, {
    persistent: true,
    contentType: 'application/json',
  });
  logger.info('Event published', { routingKey, correlationId: message.correlationId });
}

// Subscribe a durable queue to one or more routing keys.
// `#` matches every event (used by the notification service).
async function consume(queueName, routingKeys, handler) {
  if (!channel) throw new Error('Broker channel not initialised');
  const q = await channel.assertQueue(queueName, { durable: true });
  for (const key of routingKeys) await channel.bindQueue(q.queue, EXCHANGE, key);
  channel.prefetch(10);
  await channel.consume(q.queue, async (msg) => {
    if (!msg) return;
    const routingKey = msg.fields.routingKey;
    try {
      const content = JSON.parse(msg.content.toString());
      await handler(routingKey, content);
      channel.ack(msg);
    } catch (err) {
      logger.error('Event handler failed', { routingKey, error: err.message });
      // Drop poison messages instead of requeue-looping forever.
      channel.nack(msg, false, false);
    }
  });
  logger.info('Subscribed to events', { queue: queueName, routingKeys });
}

module.exports = { connect, publish, consume, EXCHANGE };
