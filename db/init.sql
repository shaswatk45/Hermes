-- HERMES :: database-per-service bootstrap
-- A single Postgres server hosts one ISOLATED database per microservice.
-- No service may read another service's database — all cross-service data
-- flow happens over the RabbitMQ event bus or the gateway, never the DB.

CREATE DATABASE shipment_db;
CREATE DATABASE compliance_db;
CREATE DATABASE booking_db;
CREATE DATABASE documentation_db;
CREATE DATABASE finance_db;
CREATE DATABASE tracking_db;
CREATE DATABASE notification_db;
CREATE DATABASE workflow_db;
