-- Projetos: responsável por equipe (líder) dentro de cada projeto.
--  * project_teams.leader_employee_id: quem responde pela equipe (ex.: Equipe Matemática).
--  * Precisa estar na equipe do projeto como Membro ou acima, com usuário no ERP
--    (a mesma regra de quem pode ser responsável por atividade).
--  * Os alertas de prazo passam a ir também para o responsável de cada equipe da atividade.
-- Rode DEPOIS da 20261201000062. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000063_desfazer_project_team_leader.sql

-- 1. Responsável pela equipe
ALTER TABLE public.project_teams ADD COLUMN IF NOT EXISTS leader_employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.project_team_leader_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.leader_employee_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.leader_employee_id IS DISTINCT FROM OLD.leader_employee_id)
       AND NOT public.project_is_assignable(NEW.project_id, NEW.leader_employee_id) THEN
        RAISE EXCEPTION 'O responsável pela equipe precisa estar na equipe do projeto (Membro ou acima).';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_team_leader_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_project_team_leader_guard ON public.project_teams;
CREATE TRIGGER trg_project_team_leader_guard BEFORE INSERT OR UPDATE ON public.project_teams
    FOR EACH ROW EXECUTE FUNCTION public.project_team_leader_guard();

-- 2. Alertas de prazo: o responsável pela equipe também recebe o das atividades da equipe
CREATE OR REPLACE FUNCTION public.project_deadline_alerts_due(p_today DATE DEFAULT NULL)
RETURNS TABLE (
    user_id UUID, project_id UUID, project_name TEXT, task_id UUID, task_name TEXT,
    end_date DATE, kind TEXT, role TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH today AS (
        SELECT COALESCE(p_today, (NOW() AT TIME ZONE 'America/Sao_Paulo')::DATE) AS d
    ),
    -- Atividades do cronograma (sem filhas) em aberto, dentro do aviso ou atrasadas
    due AS (
        SELECT t.id AS task_id, t.name::TEXT AS task_name, t.end_date, t.project_id, p.name::TEXT AS project_name,
               CASE WHEN t.end_date < (SELECT d FROM today) THEN 'atrasada' ELSE 'vence' END AS kind
          FROM public.project_tasks t
          JOIN public.projects p ON p.id = t.project_id
         WHERE p.status IN ('planejamento', 'ativo')
           AND t.progress < 100
           AND NOT EXISTS (SELECT 1 FROM public.project_tasks c WHERE c.parent_id = t.id)
           AND t.end_date <= (SELECT d FROM today) + p.warn_days
           -- atrasadas há mais de 60 dias não geram aviso novo (evita avalanche na primeira execução)
           AND t.end_date >= (SELECT d FROM today) - 60
    ),
    -- Responsáveis: funcionário ligado a usuário ativo que está na equipe (Membro ou acima)
    owners AS (
        SELECT DISTINCT pf.id AS user_id, d.*, 'responsavel'::TEXT AS role
          FROM due d
          JOIN public.project_task_assignees a ON a.task_id = d.task_id
          JOIN public.profiles pf ON pf.employee_id = a.employee_id AND pf.is_active = true
          JOIN public.project_members m ON m.project_id = d.project_id AND m.user_id = pf.id AND m.level >= 2
    ),
    -- Responsáveis pelas equipes da atividade (líder com usuário ativo e na equipe do projeto)
    leaders AS (
        SELECT DISTINCT pf.id AS user_id, d.*, 'lider'::TEXT AS role
          FROM due d
          JOIN public.project_task_teams tt ON tt.task_id = d.task_id
          JOIN public.project_teams pt ON pt.id = tt.team_id AND pt.leader_employee_id IS NOT NULL
          JOIN public.profiles pf ON pf.employee_id = pt.leader_employee_id AND pf.is_active = true
          JOIN public.project_members m ON m.project_id = d.project_id AND m.user_id = pf.id AND m.level >= 2
         WHERE NOT EXISTS (SELECT 1 FROM owners o WHERE o.user_id = pf.id AND o.task_id = d.task_id)
    ),
    -- Gerentes: nível 4 na equipe ou quem criou o projeto
    managers AS (
        SELECT DISTINCT pf.id AS user_id, d.*, 'gerente'::TEXT AS role
          FROM due d
          JOIN public.projects p ON p.id = d.project_id
          JOIN public.profiles pf ON pf.is_active = true AND (
                pf.id = p.created_by
             OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = d.project_id AND m.user_id = pf.id AND m.level = 4)
          )
    ),
    everyone AS (
        SELECT * FROM owners
        UNION ALL
        SELECT * FROM leaders
        UNION ALL
        -- Quem já recebe como responsável ou líder não recebe de novo como Gerente
        SELECT g.* FROM managers g
         WHERE NOT EXISTS (SELECT 1 FROM owners o WHERE o.user_id = g.user_id AND o.task_id = g.task_id)
           AND NOT EXISTS (SELECT 1 FROM leaders l WHERE l.user_id = g.user_id AND l.task_id = g.task_id)
    )
    SELECT e.user_id, e.project_id, e.project_name, e.task_id, e.task_name, e.end_date, e.kind, e.role
      FROM everyone e
     WHERE NOT EXISTS (
            SELECT 1 FROM public.project_alerts_sent s
             WHERE s.task_id = e.task_id AND s.user_id = e.user_id AND s.kind = e.kind AND s.due_date = e.end_date
     )
     ORDER BY e.user_id, e.project_name, e.end_date;
$$;
REVOKE ALL ON FUNCTION public.project_deadline_alerts_due(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.project_deadline_alerts_due(DATE) TO service_role;
