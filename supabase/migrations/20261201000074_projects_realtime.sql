-- Projetos: a tela do projeto se atualiza sozinha quando alguém muda algo (Supabase Realtime).
--  * As tabelas do módulo passam a publicar as mudanças no canal de tempo real do Supabase.
--  * As regras de acesso (RLS) continuam valendo: cada pessoa só recebe as mudanças das linhas
--    que ela pode ver. Em exclusões, o Supabase envia só o identificador da linha apagada.
-- Rode DEPOIS da 20261201000073. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000074_desfazer_projects_realtime.sql

DO $$
DECLARE
    t TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        CREATE PUBLICATION supabase_realtime;
    END IF;
    FOREACH t IN ARRAY ARRAY['projects', 'project_members', 'project_phases', 'project_teams', 'project_team_members',
                             'project_tasks', 'project_task_assignees', 'project_task_teams', 'project_task_links',
                             'project_weekly_items', 'project_weekly_assignees'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;
