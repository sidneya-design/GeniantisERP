-- Projetos: integrantes de cada equipe (ex.: quem faz parte da Equipe Matemática).
--  * project_team_members: pessoas da equipe. Precisam estar na equipe do projeto como Membro ou acima
--    (mesma regra do responsável). Só o Gerente do projeto define (o banco confere).
--  * Os alertas de prazo das atividades da equipe passam a ir para TODOS os integrantes, além do
--    responsável pela equipe, do responsável pela atividade e dos Gerentes (cada um recebe uma vez só).
--  * Alterações ficam no log de auditoria.
-- Rode DEPOIS da 20261201000070. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000071_desfazer_project_team_members.sql

-- 1. Integrantes
CREATE TABLE IF NOT EXISTS public.project_team_members (
    team_id UUID NOT NULL REFERENCES public.project_teams(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    added_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    PRIMARY KEY (team_id, employee_id)
);
CREATE INDEX IF NOT EXISTS idx_project_team_members_employee ON public.project_team_members (employee_id);

-- Projeto da equipe (para as regras de acesso)
CREATE OR REPLACE FUNCTION public.project_team_level(p_team UUID)
RETURNS SMALLINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT public.project_level(t.project_id) FROM public.project_teams t WHERE t.id = p_team), 0)::SMALLINT;
$$;
REVOKE ALL ON FUNCTION public.project_team_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_team_level(UUID) TO authenticated;

ALTER TABLE public.project_team_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Integrantes: leitura" ON public.project_team_members;
CREATE POLICY "Integrantes: leitura" ON public.project_team_members FOR SELECT TO authenticated
    USING (public.project_team_level(team_id) >= 1);
DROP POLICY IF EXISTS "Integrantes: inclusão" ON public.project_team_members;
CREATE POLICY "Integrantes: inclusão" ON public.project_team_members FOR INSERT TO authenticated
    WITH CHECK (public.project_team_level(team_id) >= 4);
DROP POLICY IF EXISTS "Integrantes: exclusão" ON public.project_team_members;
CREATE POLICY "Integrantes: exclusão" ON public.project_team_members FOR DELETE TO authenticated
    USING (public.project_team_level(team_id) >= 4);

-- Integrante precisa estar na equipe do projeto (Membro ou acima)
CREATE OR REPLACE FUNCTION public.project_team_member_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_project UUID;
BEGIN
    SELECT project_id INTO v_project FROM public.project_teams WHERE id = NEW.team_id;
    IF NOT public.project_is_assignable(v_project, NEW.employee_id) THEN
        RAISE EXCEPTION 'O integrante precisa estar na equipe do projeto (Membro ou acima).';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_team_member_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_project_team_member_guard ON public.project_team_members;
CREATE TRIGGER trg_project_team_member_guard BEFORE INSERT OR UPDATE ON public.project_team_members
    FOR EACH ROW EXECUTE FUNCTION public.project_team_member_guard();

DROP TRIGGER IF EXISTS trg_audit_project_team_members ON public.project_team_members;
CREATE TRIGGER trg_audit_project_team_members AFTER INSERT OR UPDATE OR DELETE ON public.project_team_members
    FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

-- 2. Alertas de prazo: também para todos os integrantes das equipes da atividade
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
    -- Integrantes das equipes da atividade (com usuário ativo e na equipe do projeto)
    team_members AS (
        SELECT DISTINCT pf.id AS user_id, d.*, 'equipe'::TEXT AS role
          FROM due d
          JOIN public.project_task_teams tt ON tt.task_id = d.task_id
          JOIN public.project_team_members ptm ON ptm.team_id = tt.team_id
          JOIN public.profiles pf ON pf.employee_id = ptm.employee_id AND pf.is_active = true
          JOIN public.project_members m ON m.project_id = d.project_id AND m.user_id = pf.id AND m.level >= 2
         WHERE NOT EXISTS (SELECT 1 FROM owners o WHERE o.user_id = pf.id AND o.task_id = d.task_id)
           AND NOT EXISTS (SELECT 1 FROM leaders l WHERE l.user_id = pf.id AND l.task_id = d.task_id)
    ),
    -- Gerentes: só quem está na equipe do projeto como Gerente (quem criou e saiu da equipe não recebe)
    managers AS (
        SELECT DISTINCT pf.id AS user_id, d.*, 'gerente'::TEXT AS role
          FROM due d
          JOIN public.project_members m ON m.project_id = d.project_id AND m.level = 4
          JOIN public.profiles pf ON pf.id = m.user_id AND pf.is_active = true
    ),
    everyone AS (
        SELECT * FROM owners
        UNION ALL
        SELECT * FROM leaders
        UNION ALL
        SELECT * FROM team_members
        UNION ALL
        -- Quem já recebe como responsável, líder ou integrante não recebe de novo como Gerente
        SELECT g.* FROM managers g
         WHERE NOT EXISTS (SELECT 1 FROM owners o WHERE o.user_id = g.user_id AND o.task_id = g.task_id)
           AND NOT EXISTS (SELECT 1 FROM leaders l WHERE l.user_id = g.user_id AND l.task_id = g.task_id)
           AND NOT EXISTS (SELECT 1 FROM team_members t WHERE t.user_id = g.user_id AND t.task_id = g.task_id)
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
