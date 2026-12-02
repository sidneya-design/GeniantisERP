-- Desfaz a 20261202000075_project_member_notify.sql (para de avisar quem entra na equipe).
-- Os avisos já criados continuam no sino de cada pessoa.
DROP TRIGGER IF EXISTS trg_project_notify_member ON public.project_members;
DROP FUNCTION IF EXISTS public.project_notify_member();
