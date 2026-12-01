-- Desfaz a migration 20261201000061 (apaga a marcação de terceiro e a empresa de cada cadastro).
DROP INDEX IF EXISTS public.idx_employees_third_party;
ALTER TABLE public.employees DROP CONSTRAINT IF EXISTS chk_employees_third_party_company;
ALTER TABLE public.employees DROP COLUMN IF EXISTS third_party_company;
ALTER TABLE public.employees DROP COLUMN IF EXISTS is_third_party;
