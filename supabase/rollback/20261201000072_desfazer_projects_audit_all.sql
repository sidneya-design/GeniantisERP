-- Desfaz a migration 20261201000072: volta o log como antes (tarefas registram criar/alterar/excluir;
-- fases, equipes, dependências e semanais sem log). O que já foi gravado fica.
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['project_phases', 'project_teams', 'project_task_links', 'project_weekly_items'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%s ON public.%I', t, t);
    END LOOP;
    DROP TRIGGER IF EXISTS trg_audit_project_tasks ON public.project_tasks;
    CREATE TRIGGER trg_audit_project_tasks AFTER INSERT OR UPDATE OR DELETE ON public.project_tasks
        FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();
END $$;
