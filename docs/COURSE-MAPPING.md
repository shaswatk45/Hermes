# Course Mapping — how HERMES earns full marks in both courses

This single project is engineered to satisfy two syllabi at once. Use this
document in your report / viva to point directly at where each concept lives.

---

## A. Microservices course

| Concept / rubric item | Where it is implemented | Evidence to show |
|---|---|---|
| **Service decomposition** by business capability | `services/*` — shipment, compliance, booking, documentation, finance, tracking, notification | Each folder is one bounded context with its own domain logic |
| **Independent deployability** | Each service has its own `package.json` + `Dockerfile` + image | `docker compose build <service>` builds one service alone |
| **Database per service** | `db/init.sql` creates 7 isolated databases; each service gets its own `DATABASE_URL` | No service queries another's DB; data crosses only via events/REST |
| **API Gateway pattern** | `gateway/src/index.js` | Single entry point; shows routing + cross-cutting concerns |
| **Service discovery** | Docker Compose DNS (services addressed by name, e.g. `http://shipment:4001`) | Env vars in `docker-compose.yml` |
| **Synchronous communication (REST)** | documentation & finance → shipment (`axios.get /shipments/:id`) | `services/documentation/src/index.js`, `services/finance/src/index.js` |
| **Asynchronous messaging** | RabbitMQ topic exchange `freight.events` (`shared/lib/broker.js`) | RabbitMQ UI at :15672 shows exchange + per-service queues |
| **Event-driven architecture / pub-sub** | Every service publishes/consumes domain events | `notification` binds `#` = fan-out to a new consumer with zero producer change |
| **Saga pattern (choreography)** | Shipment lifecycle driven by events, no orchestrator | `docs/ARCHITECTURE.md` §3 |
| **Compensation / failure path** | `compliance.hold` stops the saga and flags the shipment | Trigger with `Darkwater Freight` / `RU` destination |
| **Resilience — circuit breaker** | opossum breaker per downstream in the gateway | `gateway/src/index.js`; logs print `Circuit OPEN/CLOSED` |
| **Resilience — retry/backoff** | `shared/lib/retry.js` for DB & broker startup | Services survive being started before Postgres/RabbitMQ |
| **Health checks** | `/health` on every service; Compose healthchecks for infra | `GET /api/health/services` aggregates all |
| **Distributed tracing / correlation** | `x-correlation-id` generated at the edge, propagated through REST + events + logs | grep logs by one id across services |
| **Observability / structured logging** | `shared/lib/logger.js` emits JSON logs | `docker compose logs` |
| **Containerisation & orchestration** | Dockerfiles + `docker-compose.yml` | `docker compose up` |
| **API composition** | `/api/overview/:id` fans out to 6 services | `gateway/src/index.js` |
| **Rate limiting** | `express-rate-limit` at the gateway edge | `gateway/src/index.js` |
| **Scalability story** | Stateless services + broker = horizontally scalable | `docker compose up --scale booking=3` (queues load-balance) |

### Talking points for the viva
- *"Why microservices and not a monolith?"* — independent scaling (scale
  `booking` or `compliance` alone), independent deploys, fault isolation via
  circuit breakers, and team/domain alignment (each service = one trade capability).
- *"Choreography vs orchestration?"* — we chose **choreography** so services stay
  loosely coupled; the trade-off is harder end-to-end visibility, which we
  mitigate with correlation IDs + the notification feed + the gateway overview.
- *"How do you avoid a distributed monolith?"* — no shared database, no shared
  business code (only infra), async-first communication, events carry snapshots.

---

## B. Global Trade Management course

| GTM concept | Where it is implemented | Evidence to show |
|---|---|---|
| **Incoterms 2020** | `services/compliance/src/reference.js` (EXW→DDP) with cost/risk responsibility | Trade Tools → Incoterms reference; drives who pays freight/insurance |
| **HS code (Harmonized System) classification** | `HS_CODES` table; validation during screening | New Shipment HS dropdown; unknown codes get a provisional rate |
| **Customs valuation (CIF basis)** | `calcLandedCost()` uses goods + freight + insurance | Landed-cost breakdown in the drawer |
| **Duty / tariff calculation** | HS base rate + country modifier (FTA preference / trade remedy) | Duty rate shown per shipment |
| **Import VAT / GST** | `VAT_RATE` by destination country, applied on (customs value + duty) | Cost breakdown bar |
| **Total landed cost** | goods + freight + insurance + duty + VAT + brokerage | Big "landed cost" figure + calculator tool |
| **Denied-party screening** | `DENIED_PARTIES` list matched against shipper/consignee | Trade Tools → Screening; try `Darkwater Freight` |
| **Sanctioned / embargoed countries** | `SANCTIONED_COUNTRIES` (KP, IR, SY, CU, RU) | Set destination to `RU …` → hold |
| **Export/trade compliance workflow** | compliance **gates** the shipment before it can be booked | Saga stops on hold |
| **Multimodal transport** | Road pre-carriage → ocean/air main leg → road on-carriage | Booking route legs in the drawer |
| **Trade lanes & carriers** | `CARRIERS` by mode (Maersk, MSC, Lufthansa Cargo…) with transit times & rates | Cheapest-carrier selection logic |
| **Bill of Lading (B/L)** | `generateDocuments()` | Documents panel → view JSON |
| **Commercial Invoice** | `generateDocuments()` | line items, Incoterm, totals |
| **Certificate of Origin** | `generateDocuments()` | country of origin declaration |
| **Packing List** | `generateDocuments()` | packages & gross weight |
| **Trade finance — Letter of Credit (UCP 600)** | `services/finance` | Issue LC; terms list required docs, expiry, partial-shipment rule |
| **End-to-end shipment visibility / track & trace** | `services/tracking` timeline | Drawer timeline + checkpoints |

### Talking points for the viva
- *"Walk me through an import."* — Classify goods (HS) → screen parties and
  countries → value on a CIF basis → compute duty + VAT → produce the landed
  cost → book multimodal carriage → issue trade documents → optionally secure
  payment with an LC → track to delivery. HERMES does exactly this, each step
  owned by a different service.
- *"How does an Incoterm change the numbers?"* — the Incoterm records who bears
  freight and insurance; the compliance service stores that responsibility and
  the documents (invoice/B/L freight terms) reflect it.
- *"What makes a shipment non-compliant?"* — a denied-party name match or a
  sanctioned origin/destination; the system refuses to progress it.

---

## C. The overlap (why one project covers both)

The **Global Trade Management domain** maps naturally onto **microservice
boundaries**: customs/compliance, carrier booking, documentation, trade finance
and visibility are genuinely separate capabilities with separate data and
separate rates of change — exactly the conditions under which microservices are
the right architecture. HERMES uses the trade domain to *justify* the
decomposition, and the architecture to *operate* the trade domain.
