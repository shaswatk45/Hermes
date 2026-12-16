# HERMES — Architecture

## 1. Context

HERMES is a distributed system for international freight & cargo management.
Clients talk only to the **API Gateway**; the gateway talks to a mesh of
**independent microservices**; services coordinate through an **event bus**
(RabbitMQ) and keep their data in **private databases**.

## 2. Component diagram

```
                          ┌─────────────────────────┐
         Browser ───────► │   Dashboard (nginx)      │  :8080
                          │   proxies /api ──────────┼───┐
                          └─────────────────────────┘   │
                                                         ▼
                          ┌──────────────────────────────────────────┐
                          │             API GATEWAY  :8090             │
                          │  routing · rate limit · correlation id     │
                          │  circuit breakers · API composition        │
                          └───┬───────┬───────┬───────┬───────┬────────┘
            REST (sync)       │       │       │       │       │
                  ┌───────────┘       │       │       │       └───────────┐
                  ▼                   ▼       ▼       ▼                    ▼
          ┌────────────┐      ┌────────────┐  ...  ┌────────────┐  ┌──────────────┐
          │  shipment  │      │ compliance │       │  tracking  │  │ notification │
          │   :4001    │      │   :4003    │       │   :4006    │  │    :4007     │
          └─────┬──────┘      └─────┬──────┘       └─────┬──────┘  └──────┬───────┘
                │ own DB            │ own DB             │ own DB         │ own DB
          ┌─────▼──────────────────▼────────────────────▼────────────────▼─────┐
          │                 PostgreSQL (one database per service)               │
          └──────────────────────────────────────────────────────────────────┘

        All services ⇄  ┌──────────────────────────────────────────┐
        publish/consume │   RabbitMQ topic exchange  freight.events │  :5672 / :15672
                        └──────────────────────────────────────────┘
```

## 3. The choreographed saga (shipment lifecycle)

No orchestrator runs the workflow — each service reacts to events and emits its
own. This is **choreography-based saga**.

```
POST /api/shipments
      │
      ▼
[shipment]  --shipment.created-->  [compliance]
                                        │
                   ┌────────────────────┴─────────────────────┐
                   ▼ (clean)                                   ▼ (denied party / sanctioned)
            compliance.cleared                           compliance.hold
                   │                                           │
                   ▼                                           ▼
              [booking] --booking.confirmed-->          [shipment] status = ON_HOLD
                   │                                     (saga stops — compensation path)
                   ▼
          [documentation]  (sync GET /shipments/:id)  --document.generated-->
                   │
                   ▼
              [tracking] seeds milestones ; operator pushes checkpoints
                   │
                   ▼
         tracking.milestone --> [shipment] status = IN_TRANSIT / DELIVERED

[notification] subscribes to '#' and records EVERY event (fan-out).
```

### Event catalogue (routing keys on `freight.events`)

| Event | Producer | Consumers |
|---|---|---|
| `shipment.created` | shipment | compliance, tracking, notification |
| `compliance.cleared` | compliance | shipment, booking, tracking, notification |
| `compliance.hold` | compliance | shipment, tracking, notification |
| `booking.confirmed` | booking | shipment, documentation, tracking, notification |
| `document.generated` | documentation | shipment, tracking, notification |
| `finance.lc.issued` | finance | tracking, notification |
| `tracking.milestone` | tracking | shipment, notification |

Every event carries a `correlationId` so one shipment can be traced across all
services and all logs.

## 4. Data ownership

Each service owns exactly one database and never reads another's:

| Service | Database | Core table |
|---|---|---|
| shipment | `shipment_db` | `shipments` |
| compliance | `compliance_db` | `screenings` |
| booking | `booking_db` | `bookings` |
| documentation | `documentation_db` | `documents` |
| finance | `finance_db` | `letters_of_credit` |
| tracking | `tracking_db` | `tracking_events` |
| notification | `notification_db` | `notifications` |

Data that one service needs from another arrives **in the event payload**
(e.g. the shipment snapshot travels with `shipment.created`) or via an explicit
**synchronous REST call** (documentation & finance fetch the shipment record).
This is the deliberate "no shared database" rule of microservices.

## 5. Cross-cutting patterns

- **API Gateway** (`gateway/`): the only public surface. Adds correlation IDs,
  rate limiting, per-service circuit breakers, and an **API composition**
  endpoint `/api/overview/:id` that fans out to six services and returns one
  stitched document.
- **Circuit breaker** (opossum): each downstream service has its own breaker.
  If a service starts failing, its breaker opens and callers get an immediate
  `503` fallback instead of hanging — preventing cascading failure.
- **Resilient startup** (`shared/lib/retry.js`): services retry Postgres and
  RabbitMQ connections with backoff, so container start-order doesn't matter.
- **Health checks**: every service exposes `/health`; Compose uses Postgres and
  RabbitMQ health to gate dependents; the gateway aggregates all of them.
- **Structured logging**: every log line is JSON with service name + correlation id.

## 6. Technology choices

| Concern | Choice | Rationale |
|---|---|---|
| Runtime | Node.js 20 + Express | Small, fast, easy to read per service |
| Messaging | RabbitMQ (AMQP, topic exchange) | Mature broker; routing keys model domain events cleanly |
| Persistence | PostgreSQL, 1 DB per service | Real RDBMS, enforces data ownership |
| Gateway resilience | opossum | De-facto Node circuit breaker |
| Packaging | Docker + Compose | One-command reproducible topology |
| UI | Static SPA behind nginx | Zero build step; proxies to the gateway |
```
