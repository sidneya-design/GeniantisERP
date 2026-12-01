-- Desfaz a migration 20261201000074 (a tela do projeto deixa de se atualizar sozinha).
-- Não devolve a leitura das tabelas para quem não está logado (não é usada pelo sistema).
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['projects', 'project_phases', 'project_teams', 'project_tasks', 'project_task_links', 'project_weekly_items'] LOOP
        IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;
