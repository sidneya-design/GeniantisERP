-- Projetos como sistema de gerenciamento de projetos:
--  * Papéis na equipe do projeto: 1 Leitor, 2 Membro, 3 Editor, 4 Gerente.
--  * Só é responsável por tarefa ou atividade quem está na equipe do projeto como Membro ou acima
--    (pelo usuário do ERP ligado ao cadastro de funcionário). Atribuições antigas continuam como estão.
--  * Carteira: a lista de projetos traz o % previsto para hoje, para comparar com o realizado.
-- Rode DEPOIS da 20261130000056. Pode ser rodada mais de uma vez.

-- 1. Responsável precisa ser da equipe
CREATE OR REPLACE FUNCTION public.project_is_assignable(p_project UUID, p_employee UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.project_members m
          JOIN public.profiles p ON p.id = m.user_id
         WHERE m.project_id = p_project AND p.employee_id = p_employee AND m.level >= 2
    );
$$;
REVOKE ALL ON FUNCTION public.project_is_assignable(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_is_assignable(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.project_task_assignee_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.project_is_assignable((SELECT project_id FROM public.project_tasks WHERE id = NEW.task_id), NEW.employee_id) THEN
        RAISE EXCEPTION 'Só quem está na equipe do projeto (Membro ou acima) pode ser responsável.';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_project_task_assignee_guard ON public.project_task_assignees;
CREATE TRIGGER trg_project_task_assignee_guard BEFORE INSERT OR UPDATE ON public.project_task_assignees
    FOR EACH ROW EXECUTE FUNCTION public.project_task_assignee_guard();

CREATE OR REPLACE FUNCTION public.project_weekly_assignee_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.project_is_assignable((SELECT project_id FROM public.project_weekly_items WHERE id = NEW.item_id), NEW.employee_id) THEN
        RAISE EXCEPTION 'Só quem está na equipe do projeto (Membro ou acima) pode ser responsável.';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_project_weekly_assignee_guard ON public.project_weekly_assignees;
CREATE TRIGGER trg_project_weekly_assignee_guard BEFORE INSERT OR UPDATE ON public.project_weekly_assignees
    FOR EACH ROW EXECUTE FUNCTION public.project_weekly_assignee_guard();

-- 2. Carteira: % previsto para hoje (quanto já deveria estar feito pelas datas)
DROP FUNCTION IF EXISTS public.project_my_projects();
CREATE FUNCTION public.project_my_projects()
RETURNS TABLE (
    id UUID, name VARCHAR, code VARCHAR, description TEXT, color VARCHAR, status VARCHAR,
    start_date DATE, end_date DATE, level SMALLINT, task_count BIGINT, late_count BIGINT, progress NUMERIC,
    planned NUMERIC, first_date DATE, last_date DATE, member_count BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH visible AS (
        SELECT p.*, public.project_level(p.id) AS lvl FROM public.projects p
    ),
    leaves AS (
        SELECT t.*, (t.end_date - t.start_date + 1) AS dur,
               LEAST(GREATEST((CURRENT_DATE - t.start_date + 1)::NUMERIC / (t.end_date - t.start_date + 1), 0), 1) * 100 AS expected
          FROM public.project_tasks t
         WHERE NOT EXISTS (SELECT 1 FROM public.project_tasks c WHERE c.parent_id = t.id)
    )
    SELECT v.id, v.name, v.code, v.description, v.color, v.status, v.start_date, v.end_date, v.lvl,
           (SELECT count(*) FROM leaves l WHERE l.project_id = v.id),
           (SELECT count(*) FROM leaves l WHERE l.project_id = v.id AND l.progress < 100 AND l.end_date < CURRENT_DATE),
           (SELECT COALESCE(round(sum(l.progress::NUMERIC * l.dur) / NULLIF(sum(l.dur), 0), 1), 0) FROM leaves l WHERE l.project_id = v.id),
           (SELECT COALESCE(round(sum(l.expected * l.dur) / NULLIF(sum(l.dur), 0), 1), 0) FROM leaves l WHERE l.project_id = v.id),
           (SELECT min(t.start_date) FROM public.project_tasks t WHERE t.project_id = v.id),
           (SELECT max(t.end_date) FROM public.project_tasks t WHERE t.project_id = v.id),
           (SELECT count(*) FROM public.project_members m WHERE m.project_id = v.id)
      FROM visible v
     WHERE v.lvl >= 1
     ORDER BY (v.status IN ('concluido', 'cancelado')), v.name;
$$;
REVOKE ALL ON FUNCTION public.project_my_projects() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_my_projects() TO authenticated;
