-- Rollback van 20261207120200_outbox. DESTRUCTIEF: verwijdert onverwerkte events (zie eerdere down.sql).
DROP FUNCTION IF EXISTS "mark_outbox_events_processed"(uuid[]);
DROP FUNCTION IF EXISTS "claim_outbox_events"(integer);
DROP TABLE IF EXISTS "outbox_events";
