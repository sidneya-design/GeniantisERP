-- Projetos: alertas de vencimento das atividades do cronograma (sino do ERP + e-mail).
--  * Cada projeto tem o seu limite de aviso (warn_days, padrão 3 dias corridos), ajustável pelo Gerente.
--  * Quem recebe:
--      - o responsável pela atividade (funcionário com usuário ativo no ERP e na equipe do projeto);
--      - os Gerentes do projeto (inclusive quem criou), com tudo que vence ou atrasou,
--        também o que está só com equipes.
--  * Cada pessoa recebe UM aviso por atividade quando ela entra no prazo de aviso ("vence") e
--    UM quando atrasa ("atrasada"). Se o prazo mudar, o aviso vale de novo para a nova data.
--  * O envio é feito pela função agendada da Netlify "project-alerts" (todo dia às 8h15).
--  * A função project_deadline_alerts_due() só pode ser chamada pelo servidor (service_role).
-- Rode DEPOIS da 20261201000058. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000059_desfazer_project_deadline_alerts.sql

-- 1. Limite de aviso por projeto
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS warn_days SMALLINT NOT NULL DEFAULT 3;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_projects_warn_days') THEN
        ALTER TABLE public.projects ADD CONSTRAINT chk_projects_warn_days CHECK (warn_days BETWEEN 0 AND 60);
    END IF;
END $$;

-- 2. Avisos já enviados (evita repetir)
CREATE TABLE IF NOT EXISTS public.project_alerts_sent (
    task_id UUID NOT NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('vence', 'atrasada')),
    due_date DATE NOT NULL,
    sent_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    PRIMARY KEY (task_id, user_id, kind, due_date)
);
-- Só o servidor usa esta tabela (RLS ligado e sem regras para o navegador)
ALTER TABLE public.project_alerts_sent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_alerts_sent FROM anon, authenticated;

-- 3. Avisos devidos hoje (ainda não enviados)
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
        -- Quem é responsável e Gerente recebe uma vez só (como responsável)
        SELECT g.* FROM managers g
         WHERE NOT EXISTS (SELECT 1 FROM owners o WHERE o.user_id = g.user_id AND o.task_id = g.task_id)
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
