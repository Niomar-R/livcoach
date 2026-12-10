-- D-135 (gewijzigd 2026-12-10): een trainer mag overlappende afspraken hebben (duo- en groepstraining met
-- meerdere klanten tegelijk); een klant nog steeds niet. Alleen de trainerconstraint vervalt;
-- `appointments_client_no_overlap` uit 20261208080000_packages_scheduling blijft ongewijzigd.
-- Geen gegevens worden gewijzigd; `btree_gist` blijft nodig voor de klantconstraint.
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_trainer_no_overlap";
