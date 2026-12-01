-- Projetos: integrantes de uma equipe podem atualizar o % das atividades da própria equipe.
--  * Antes, só o responsável direto (Membro) ou quem edita o cronograma (Editor/Gerente) mudava o %.
--  * Agora também quem é integrante (ou responsável) de uma das equipes da atividade, desde que esteja
--    na equipe do projeto como Membro ou acima. Só o %: datas, nome e o resto continuam com o Editor.
-- Rode DEPOIS da 20261201000072. Pode ser rodada mais de uma vez.
-- Para desfazer: rode de novo a parte project_task_set_progress da 20261130000055.

CREATE OR REPLACE FUNCTION public.project_task_set_progress(p_task UUID, p_progress INTEGER)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_level SMALLINT := public.project_task_level(p_task);
    v_emp UUID := public.my_employee_id();
    v_allowed BOOLEAN;
BEGIN
    IF p_progress IS NULL OR p_progress < 0 OR p_progress > 100 THEN
        RAISE EXCEPTION 'O percentual precisa ficar entre 0 e 100.';
    END IF;
    v_allowed := v_level >= 3 OR (
        v_level >= 2 AND v_emp IS NOT NULL AND (
            -- responsável direto pela atividade
            EXISTS (SELECT 1 FROM public.project_task_assignees WHERE task_id = p_task AND employee_id = v_emp)
            -- integrante ou responsável de uma das equipes da atividade
            OR EXISTS (SELECT 1 FROM public.project_task_teams tt
                         JOIN public.project_team_members ptm ON ptm.team_id = tt.team_id
                        WHERE tt.task_id = p_task AND ptm.employee_id = v_emp)
            OR EXISTS (SELECT 1 FROM public.project_task_teams tt
                         JOIN public.project_teams pt ON pt.id = tt.team_id
                        WHERE tt.task_id = p_task AND pt.leader_employee_id = v_emp)
        )
    );
    IF NOT v_allowed THEN
        RAISE EXCEPTION 'Só o responsável, quem é da equipe da atividade ou quem edita o cronograma pode mudar o percentual.';
    END IF;
    UPDATE public.project_tasks SET progress = p_progress WHERE id = p_task;
END;
$$;
REVOKE ALL ON FUNCTION public.project_task_set_progress(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_task_set_progress(UUID, INTEGER) TO authenticated;
