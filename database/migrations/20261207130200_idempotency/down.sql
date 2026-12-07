-- Rollback van 20261207130200_idempotency. Verwijdert de opgeslagen antwoorden: een herhaald
-- verzoek met dezelfde sleutel wordt daarna opnieuw uitgevoerd. Alleen voor ontwikkeling, test en
-- een bewuste, afgesproken terugdraaiactie.
DROP TABLE IF EXISTS "idempotency_keys";
