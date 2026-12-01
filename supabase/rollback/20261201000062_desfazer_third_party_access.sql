-- Desfaz a migration 20261201000062 (responsável interno e término do acesso de terceiros).
-- Não reativa usuários que já foram desativados pela rotina.
DROP FUNCTION IF EXISTS public.third_party_access_run(DATE);
DROP TABLE IF EXISTS public.third_party_alerts_sent;
DROP TRIGGER IF EXISTS trg_employees_third_party_guard ON public.employees;
DROP FUNCTION IF EXISTS public.employees_third_party_guard();
DROP INDEX IF EXISTS public.idx_employees_access_until;
ALTER TABLE public.employees DROP COLUMN IF EXISTS access_until;
ALTER TABLE public.employees DROP COLUMN IF EXISTS sponsor_employee_id;
-- project_level e my_third_party_expired: rode de novo a 20261201000060 e depois
-- DROP FUNCTION IF EXISTS public.my_third_party_expired();
