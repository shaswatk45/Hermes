# HERMES — 5-minute demo / viva script

A tight sequence that shows the examiner both the microservices machinery and
the trade-management domain. Have three things open: the **Dashboard**
(:8080), the **RabbitMQ UI** (:15672), and a **terminal** running
`docker compose logs -f`.

---

### 0. Before you start (30s)
> "HERMES is a freight & global-trade platform built as 7 independent
> microservices behind an API gateway, talking over a RabbitMQ event bus, each
> with its own database. One command — `docker compose up` — starts the lot."

Show **System Overview**: 7 services green, the event-flow diagram, the stats.

---

### 1. The architecture is real, not cosmetic (1 min)
- Open **RabbitMQ UI → Exchanges**: point to `freight.events` (topic exchange).
- **Queues**: one durable queue per service (`shipment-service.q`, …).
- `GET http://localhost:8090/api/health/services` → live status + **circuit
  breaker** states. "Each downstream has its own breaker so one failure can't
  cascade."

---

### 2. Book a shipment — watch the saga (1.5 min)
- **New Shipment** → defaults (Shanghai → Hamburg, laptops, CIF) → **Create**.
- The **Saga Progress** panel ticks green step by step:
  created → compliance cleared → booked → documents → in transit.
- In the logs terminal, point out the **same correlation id** appearing in
  shipment → compliance → booking → documentation. "That's distributed tracing."
- In RabbitMQ, message rates blip as events flow.

> "No service orchestrates this. Each one reacts to an event and emits the next.
> That's a **choreographed saga**."

---

### 3. The trade-management depth (1.5 min)
Open the shipment (Shipments → click the row):
- **Compliance & landed cost**: HS code classification, duty rate (incl. a
  country modifier standing in for an FTA/trade-remedy adjustment), import VAT,
  and the **total landed cost** bar. "Duty is on the CIF customs value."
- **Booking & route**: the **multimodal** legs — road → ocean → road — with
  carrier, ETD/ETA, freight.
- **Trade documents**: click a pill to show the generated **Bill of Lading /
  Commercial Invoice / Certificate of Origin / Packing List** JSON.
- **Issue Letter of Credit** → UCP 600 terms, required documents, expiry.
- **Add Tracking Checkpoint** a few times → status advances to DELIVERED.

---

### 4. Compliance can stop a shipment (30s)
- **New Shipment**, set **Shipper = `Darkwater Freight`** (or destination
  `RU Moscow`) → **Create**.
- Saga halts at **Compliance — ON HOLD** with the reason. "The screening gate
  is also the saga's compensation path — downstream services never run."

---

### 5. Close (30s)
Open **Event Feed**: every event captured by the notification service, which
subscribes to `#`. "Adding a new consumer — analytics, audit, EDI — needs zero
changes to producers. That's the payoff of event-driven microservices."

> "So: a real microservices system — gateway, per-service DBs, async saga,
> circuit breakers, tracing — operating a real global-trade workflow — HS codes,
> Incoterms, duty & landed cost, screening, trade documents and an LC."

---

## If something isn't green
- Services retry Postgres/RabbitMQ on boot; give it ~30–60s on first run.
- `docker compose ps` to see health; `docker compose logs <service>` for one service.
- Re-run a single service: `docker compose restart compliance`.
