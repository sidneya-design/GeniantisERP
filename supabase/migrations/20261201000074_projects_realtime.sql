-- Projetos: a tela do projeto se atualiza sozinha quando alguém muda algo (Supabase Realtime).
--  * Publica no tempo real só as tabelas cuja chave é um código próprio (projetos, tarefas, fases,
--    equipes, dependências e atividades semanais). Em exclusões o Supabase envia só a chave da linha,
--    sem conferir o acesso; nessas tabelas a chave é um código aleatório, que não revela nada.
--  * Tabelas que ligam pessoas a projetos (equipe do projeto, integrantes, responsáveis) ficam FORA:
--    a chave delas diria quem saiu de qual projeto. Mudanças nelas aparecem ao recarregar a página.
--  * Inclusões e alterações respeitam as regras de acesso (RLS): cada um só é avisado do que pode ver.
--  * Quem não está logado (chave pública do site) perde a leitura das tabelas de Projetos, também
--    para não conseguir abrir o tempo real. O sistema sempre exige login para Projetos.
-- Rode DEPOIS da 20261201000073. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000074_desfazer_projects_realtime.sql

DO $$
DECLARE
    t TEXT;
BEGIN
    -- 1. Sem acesso para quem não está logado (defesa extra; o RLS já bloqueava as linhas)
    FOREACH t IN ARRAY ARRAY['projects', 'project_members', 'project_phases', 'project_teams', 'project_team_members',
                             'project_tasks', 'project_task_assignees', 'project_task_teams', 'project_task_links',
                             'project_weekly_items', 'project_weekly_assignees', 'project_alerts_sent'] LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
        END IF;
    END LOOP;

    -- 2. Tempo real só nas tabelas com chave própria
    IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        CREATE PUBLICATION supabase_realtime;
    END IF;
    FOREACH t IN ARRAY ARRAY['projects', 'project_phases', 'project_teams', 'project_tasks', 'project_task_links', 'project_weekly_items'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
        END IF;
    END LOOP;
    -- Garante que as tabelas de ligação não estejam publicadas
    FOREACH t IN ARRAY ARRAY['project_members', 'project_team_members', 'project_task_assignees', 'project_task_teams', 'project_weekly_assignees'] LOOP
        IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;
