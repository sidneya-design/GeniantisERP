-- Desfaz a migration 20261201000074 (a tela do projeto deixa de se atualizar sozinha).
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['projects', 'project_members', 'project_phases', 'project_teams', 'project_team_members',
                             'project_tasks', 'project_task_assignees', 'project_task_teams', 'project_task_links',
                             'project_weekly_items', 'project_weekly_assignees'] LOOP
        IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;
