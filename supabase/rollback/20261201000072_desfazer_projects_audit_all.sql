-- Desfaz a migration 20261201000072 (para de registrar no log essas tabelas; o que já foi gravado fica).
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['project_phases', 'project_teams', 'project_task_assignees', 'project_task_teams',
                             'project_task_links', 'project_weekly_items', 'project_weekly_assignees'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%s ON public.%I', t, t);
    END LOOP;
END $$;
