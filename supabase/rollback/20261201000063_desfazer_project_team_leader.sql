-- Desfaz a migration 20261201000063 (responsável por equipe).
-- Para voltar os alertas ao formato anterior, rode de novo a 20261201000059 depois deste arquivo.
DROP TRIGGER IF EXISTS trg_project_team_leader_guard ON public.project_teams;
DROP FUNCTION IF EXISTS public.project_team_leader_guard();
ALTER TABLE public.project_teams DROP COLUMN IF EXISTS leader_employee_id;
