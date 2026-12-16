# HERMES — API Reference

All client traffic goes through the gateway. From the dashboard use the
relative prefix `/api` (nginx proxies it). Directly, use
`http://localhost:8090/api`.

Every response includes an `x-correlation-id` header for tracing.

---

## Shipment (via gateway → shipment:4001)

### `POST /api/shipments`
Create a shipment and start the saga.
```json
{
  "origin": "CN Shanghai",
  "destination": "DE Hamburg",
  "mode": "OCEAN",
  "incoterm": "FOB",
  "hsCode": "8471.30",
  "description": "Portable laptop computers",
  "quantity": 500,
  "weightKg": 2200,
  "goodsValue": 420000,
  "freight": 8500,
  "insurance": 2100,
  "currency": "USD",
  "shipper": { "name": "Shenzhen Tech Exports", "country": "CN" },
  "consignee": { "name": "Bavaria Imports GmbH", "country": "DE" }
}
```
`GET /api/shipments` · `GET /api/shipments/:id`

## Compliance (compliance:4003)
- `GET  /api/screenings/:shipmentId` — screening + costing result
- `POST /api/duty-calculator` — ad-hoc landed cost: `{ goodsValue, freight, insurance, hsCode, origin, destination, incoterm }`
- `POST /api/screen` — ad-hoc denied-party screening: `{ shipper:{name}, consignee:{name}, origin, destination }`
- `GET  /api/reference/incoterms` · `GET /api/reference/hs-codes` · `GET /api/reference/sanctioned-countries`

## Booking (booking:4002)
- `GET /api/bookings/:shipmentId`
- `GET /api/carriers`

## Documentation (documentation:4004)
- `GET /api/documents/:shipmentId` — all documents
- `GET /api/documents/:shipmentId/:type` — one of `BILL_OF_LADING|COMMERCIAL_INVOICE|CERTIFICATE_OF_ORIGIN|PACKING_LIST`

## Finance (finance:4005)
- `POST /api/finance/lc` — issue LC: `{ "shipmentId": "...", "issuingBank": "...", "advisingBank": "..." }`
- `GET  /api/finance/lc/:shipmentId`

## Tracking (tracking:4006)
- `GET  /api/tracking/:shipmentId`
- `POST /api/tracking/:shipmentId/checkpoint` — `{ status, location, description, reference }`

## Notification (notification:4007)
- `GET /api/notifications?limit=60`
- `GET /api/notifications/:shipmentId`

## Gateway-only
- `GET /api/health/services` — aggregated health + circuit states
- `GET /api/overview/:id` — **API composition**: shipment + screening + booking + documents + tracking + LC in one response

---

## Example: full flow with curl

```bash
# 1. create (capture the id)
ID=$(curl -s -X POST http://localhost:8090/api/shipments \
  -H 'content-type: application/json' \
  -d '{"origin":"CN Shanghai","destination":"DE Hamburg","mode":"OCEAN","incoterm":"CIF","hsCode":"8471.30","description":"Laptops","quantity":500,"weightKg":2200,"goodsValue":420000,"freight":8500,"insurance":2100,"currency":"USD","shipper":{"name":"Shenzhen Tech Exports","country":"CN"},"consignee":{"name":"Bavaria Imports GmbH","country":"DE"}}' \
  | python -c "import sys,json;print(json.load(sys.stdin)['id'])")

# 2. wait a moment for the saga, then see everything
sleep 3
curl -s http://localhost:8090/api/overview/$ID | python -m json.tool
```
