-- Zápis hodin na nepřidělenou zakázku/servis (appka Felucia Tech, 2026-12-07)
ALTER TABLE "vykaz_prace" ADD COLUMN "mimoPrideleni" BOOLEAN NOT NULL DEFAULT false;
