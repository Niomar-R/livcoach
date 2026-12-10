-- Rollback van 20261210090000_appointments_trainer_overlap: zet de strengere regel uit
-- 20261208080000_packages_scheduling terug. Slaagt alleen als er geen overlappende, niet-geannuleerde
-- afspraken van één trainer zijn; anders weigert PostgreSQL met 23P01 en blijft de database ongewijzigd
-- (de rollback draait in één transactie). Zulke afspraken eerst handmatig verzetten of annuleren.
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_trainer_no_overlap" EXCLUDE USING gist
    ("tenant_id" WITH =, "trainer_user_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&)
    WHERE ("status" <> 'cancelled');
