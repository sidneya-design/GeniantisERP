-- Desfaz a migration 20261201000059 (alertas de vencimento dos projetos).
-- Apaga o registro de avisos enviados e o limite de aviso de cada projeto; não mexe nas tarefas.
DROP FUNCTION IF EXISTS public.project_deadline_alerts_due(DATE);
DROP TABLE IF EXISTS public.project_alerts_sent;
ALTER TABLE public.projects DROP CONSTRAINT IF EXISTS chk_projects_warn_days;
ALTER TABLE public.projects DROP COLUMN IF EXISTS warn_days;
