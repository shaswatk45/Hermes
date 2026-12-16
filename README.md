# HERMES — AI-Based Freight & Global Trade Management Platform (Microservices)

> An event-driven **microservices** platform that moves an international
> shipment from booking to delivery — customs screening, duty & landed cost,
> carrier routing, trade documents, Letters of Credit and live tracking — across
> **8 independent services** that coordinate over a message bus, with human
> approval steps in dedicated **Customs** and **Trade Finance** portals.

Named after Hermes, the Greek god of trade, travellers and roads.

**Stack:** Node.js 20 + Express · RabbitMQ (topic exchange) · PostgreSQL
(database-per-service) · API Gateway (circuit breaker, rate limit, correlation
IDs, API composition) · nginx-served dashboard · Docker Compose.

---

## Quick start

**Prerequisite:** Docker Desktop running.

```bash
docker compose up -d --build
```

First boot pulls images and installs dependencies (a few minutes). Then open:

| URL | What |
|---|---|
| http://localhost:8080 | **Dashboard** (the demo UI) |
| http://localhost:8090/api/health/services | Gateway: live health of every service |
| http://localhost:15672 | RabbitMQ management UI (`guest` / `guest`) — watch the exchange & queues |

Optional — load ~18 realistic demo shipments (Windows PowerShell, after the
stack is up):

```powershell
powershell -ExecutionPolicy Bypass -File .\seed-demo.ps1
```

Stop with `docker compose down`; wipe all data with `docker compose down -v`.

---

## What the dashboard shows

| Tab | What it does |
|---|---|
| **Ask HERMES** | AI assistant — ask about any shipment, live trade metrics, the services or the patterns; answers come from live platform data |
| **Overview** | All 8 services with live health, key stats, and the event chain |
| **Create Shipment** | Create a shipment and watch each microservice hand off to the next in real time |
| **Shipments** | Search/filter every shipment; drill into landed cost, route, documents, tracking |
| **Customs Desk** | Compliance-officer portal: clear a held shipment (saga resumes) or reject it (compensating transaction cancels it) |
| **Trade Finance** | Issuing-bank portal: approve / reject Letters of Credit |
| **Saga Monitor** | Workflow orchestrator view — every shipment's saga state across all services |
| **Live Map** | Every shipment on its real trade lane, coloured by status |
| **Analytics** | Trade value, duty, landed cost, lanes, modes |
| **Trade Tools** | Landed-cost calculator, denied-party & sanctions screening, Incoterms 2020 reference |
| **Live Events** | Every event published on the bus, newest first |

### Try the happy path
1. **Create Shipment** → keep an example → **Create**.
2. Watch the live workflow tick green as events flow service-to-service.
3. Open **Shipments** → click the row → inspect landed cost, route, documents, tracking.

### Try the compliance hold → human task → resume / compensate
Create a shipment with shipper **`Darkwater Freight`** or a **Russian** origin/destination (e.g. `RU St Petersburg`) →
compliance publishes `compliance.hold` and the saga stops. The shipment appears
in the **Customs Desk** — *Clear* resumes booking; *Reject* triggers a
compensating transaction that cancels it.

---

## Why this is genuinely a microservices project

| Microservices principle | How HERMES implements it |
|---|---|
| Independent services | 8 business services + 1 gateway, each its own process, image, port and codebase |
| Database per service | One Postgres server, **one isolated database per service**; no shared tables, no cross-service SQL |
| API Gateway | Single entry point: routing, rate limiting, correlation IDs, circuit breaking, API composition (`/api/overview/:id`) |
| Async messaging | RabbitMQ **topic exchange** `freight.events`; services publish/subscribe to domain events |
| Saga (choreography + orchestration) | The shipment flow is event-choreographed; the **workflow** service tracks saga state and runs the human-task queue |
| Compensating transactions | Rejecting a held shipment publishes a compensation event that cancels it across services |
| Human-in-the-loop | Customs and Trade-Finance portals turn saga pauses into approval tasks |
| Sync + async mix | Events for the workflow; synchronous REST where request/response is needed |
| Resilience | Per-service **circuit breakers** (opossum), retries/backoff, health checks, graceful restart on broker loss |
| Observability | Structured JSON logs + **correlation IDs** traced across every service and event |
| Service discovery | Docker Compose DNS — services resolve each other by name |
| Containerisation | Every service is a container; `docker compose up` orchestrates the whole system |

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/COURSE-MAPPING.md`](docs/COURSE-MAPPING.md).

---

## Services & ports

| Service | Port | Responsibility |
|---|---|---|
| gateway | 8090→8080 | Routing, rate limit, correlation, circuit breaker, composition |
| shipment | 4001 | Shipment aggregate; starts the saga |
| booking | 4002 | Carrier selection, multimodal routing |
| compliance | 4003 | HS classification, sanctions screening, duty & landed cost |
| documentation | 4004 | B/L, Commercial Invoice, CoO, Packing List |
| finance | 4005 | Letters of Credit (UCP 600) |
| tracking | 4006 | Track-and-trace milestones |
| notification | 4007 | Event fan-out (subscribes to all events) |
| workflow | 4008 | Saga orchestrator & human-task queue |
| postgres | 5432 | One database per service |
| rabbitmq | 5672 / 15672 | Event bus |
| frontend | 8080→80 | Dashboard (nginx, proxies `/api` to the gateway) |

---

## Repository layout

```
hermes/
├─ docker-compose.yml        # orchestrates the whole system
├─ db/init.sql               # creates one database per service
├─ shared/lib/               # cross-cutting infra only (log, retry, db, broker)
├─ gateway/                  # API gateway
├─ services/
│  ├─ shipment/  booking/  compliance/  documentation/
│  ├─ finance/   tracking/  notification/  workflow/
├─ frontend/                 # nginx + static dashboard
├─ seed-demo.ps1             # loads demo shipments through the gateway
└─ docs/                     # architecture, course mapping, API, demo script
```

---

## Docs
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — diagrams, event flow, patterns
- [`docs/COURSE-MAPPING.md`](docs/COURSE-MAPPING.md) — point-by-point course cross-reference
- [`docs/API.md`](docs/API.md) — endpoint reference
- [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md) — a 5-minute live demo / viva script


## Troubleshooting
- **Workflow service keeps restarting on an old data volume** — the `workflow_db`
  database is only created on a fresh volume. Either run `docker compose down -v`
  and start again, or create it once:
  `docker compose exec postgres psql -U postgres -c "CREATE DATABASE workflow_db;"`
- **Dashboard shows old UI** — hard-refresh the browser (Ctrl+F5).
