-- Projetos: o log de auditoria (Logs) registra só o que precisa ser acompanhado.
--  * Exclusões: projeto, tarefa, fase, equipe responsável, dependência e atividade semanal.
--  * Papéis e acesso: quem entra ou sai da equipe do projeto e mudanças de papel
--    (Leitor, Membro, Editor, Gerente); quem entra ou sai como integrante de uma equipe.
--  * Criação e alteração do projeto (nome, situação, datas) também continuam registradas.
--  * Edições do dia a dia (datas, %, nome e responsáveis de tarefas, atividades semanais) deixam
--    de ir para o log, para ele não encher (uma importação geraria uma linha por tarefa).
--  * Login e saída do sistema continuam registrados como antes.
-- Rode DEPOIS da 20261201000071. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000072_desfazer_projects_audit_all.sql

DO $$
DECLARE
    t TEXT;
BEGIN
    -- Só exclusões
    FOREACH t IN ARRAY ARRAY['project_tasks', 'project_phases', 'project_teams', 'project_task_links', 'project_weekly_items'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%s ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER trg_audit_%s AFTER DELETE ON public.%I
                        FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()', t, t);
    END LOOP;
    -- Papéis e acesso: tudo (entrar, mudar papel, sair)
    FOREACH t IN ARRAY ARRAY['projects', 'project_members', 'project_team_members'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%s ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER trg_audit_%s AFTER INSERT OR UPDATE OR DELETE ON public.%I
                        FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()', t, t);
    END LOOP;
    -- Responsáveis das tarefas e das semanais: sem log (muito volume, pouco valor)
    FOREACH t IN ARRAY ARRAY['project_task_assignees', 'project_task_teams', 'project_weekly_assignees'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%s ON public.%I', t, t);
    END LOOP;
END $$;
