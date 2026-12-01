-- Projetos: tudo do módulo passa a ir para o log de auditoria (Logs).
--  * Já registravam: projetos, equipe do projeto, tarefas e integrantes das equipes.
--  * Passam a registrar: fases, equipes responsáveis, responsáveis e equipes de cada atividade,
--    dependências entre tarefas e atividades semanais com seus responsáveis.
--  * O log guarda quem fez, quando e o que mudou (antes e depois).
-- Rode DEPOIS da 20261201000071. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000072_desfazer_projects_audit_all.sql

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['project_phases', 'project_teams', 'project_task_assignees', 'project_task_teams',
                             'project_task_links', 'project_weekly_items', 'project_weekly_assignees'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%s ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER trg_audit_%s AFTER INSERT OR UPDATE OR DELETE ON public.%I
                        FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()', t, t);
    END LOOP;
END $$;
