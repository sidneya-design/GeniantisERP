-- Terceiros: responsável interno e data de término do acesso (prática de mercado para acessos externos).
--  * sponsor_employee_id: funcionário da organização que responde pelo terceiro.
--  * access_until: último dia de acesso ao ERP. Depois dele:
--      - o banco já trata a pessoa como sem acesso aos projetos (project_level = 0), na hora;
--      - a rotina diária (Netlify "third-party-access", 7h30) desativa o usuário do ERP.
--  * 7 dias antes do fim, o responsável interno recebe aviso no sino e por e-mail.
--  * Só funções do servidor (service_role) desativam usuários e listam os avisos.
-- Rode DEPOIS da 20261201000061. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000062_desfazer_third_party_access.sql

ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS sponsor_employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS access_until DATE;
CREATE INDEX IF NOT EXISTS idx_employees_access_until ON public.employees (access_until) WHERE is_third_party AND access_until IS NOT NULL;

-- Responsável precisa ser funcionário da organização (não terceiro) e não pode ser a própria pessoa;
-- só terceiros têm responsável e data de término.
CREATE OR REPLACE FUNCTION public.employees_third_party_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NOT NEW.is_third_party THEN
        NEW.sponsor_employee_id := NULL;
        NEW.access_until := NULL;
        NEW.third_party_company := NULL;
        RETURN NEW;
    END IF;
    IF NEW.sponsor_employee_id IS NOT NULL THEN
        IF NEW.sponsor_employee_id = NEW.id THEN
            RAISE EXCEPTION 'O responsável interno não pode ser a própria pessoa.';
        END IF;
        IF EXISTS (SELECT 1 FROM public.employees WHERE id = NEW.sponsor_employee_id AND is_third_party) THEN
            RAISE EXCEPTION 'O responsável interno precisa ser funcionário da organização, não terceiro.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_employees_third_party_guard ON public.employees;
CREATE TRIGGER trg_employees_third_party_guard BEFORE INSERT OR UPDATE ON public.employees
    FOR EACH ROW EXECUTE FUNCTION public.employees_third_party_guard();

-- Acesso de terceiro vencido? (para a pessoa logada)
CREATE OR REPLACE FUNCTION public.my_third_party_expired()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles p JOIN public.employees e ON e.id = p.employee_id
         WHERE p.id = auth.uid() AND e.is_third_party AND e.access_until IS NOT NULL
           AND e.access_until < (NOW() AT TIME ZONE 'America/Sao_Paulo')::DATE
    );
$$;
REVOKE ALL ON FUNCTION public.my_third_party_expired() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_third_party_expired() TO authenticated;

-- Nível no projeto: igual à 060, e zero para terceiro com acesso vencido
CREATE OR REPLACE FUNCTION public.project_level(p_project UUID)
RETURNS SMALLINT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_member SMALLINT;
BEGIN
    IF auth.uid() IS NULL OR p_project IS NULL OR public.module_level('projects') < 1 THEN
        RETURN 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project) THEN
        RETURN 0;
    END IF;
    IF public.is_admin() THEN
        RETURN 4;
    END IF;
    IF public.my_third_party_expired() THEN
        RETURN 0;
    END IF;
    SELECT level INTO v_member FROM public.project_members WHERE project_id = p_project AND user_id = auth.uid();
    IF COALESCE(public.current_user_role()::text, '') = 'externo' THEN
        RETURN LEAST(COALESCE(v_member, 0), 1)::SMALLINT;
    END IF;
    IF EXISTS (SELECT 1 FROM public.projects WHERE id = p_project AND created_by = auth.uid()) THEN
        RETURN 4;
    END IF;
    RETURN COALESCE(v_member, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.project_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_level(UUID) TO authenticated;

-- Avisos já enviados ao responsável (evita repetir)
CREATE TABLE IF NOT EXISTS public.third_party_alerts_sent (
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('expira', 'expirou')),
    access_until DATE NOT NULL,
    sent_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    PRIMARY KEY (employee_id, kind, access_until)
);
ALTER TABLE public.third_party_alerts_sent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.third_party_alerts_sent FROM anon, authenticated;

-- Rotina diária (só o servidor): desativa os usuários com acesso vencido e devolve os avisos devidos
CREATE OR REPLACE FUNCTION public.third_party_access_run(p_today DATE DEFAULT NULL)
RETURNS TABLE (
    employee_id UUID, full_name TEXT, company TEXT, access_until DATE, kind TEXT,
    sponsor_user_id UUID, deactivated_user_id UUID
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_today DATE := COALESCE(p_today, (NOW() AT TIME ZONE 'America/Sao_Paulo')::DATE);
BEGIN
    RETURN QUERY
    WITH expired AS (
        UPDATE public.profiles p SET is_active = false
          FROM public.employees e
         WHERE e.id = p.employee_id AND e.is_third_party AND e.access_until IS NOT NULL
           AND e.access_until < v_today AND p.is_active AND p.role::text <> 'admin'
        RETURNING e.id AS emp_id, p.id AS user_id
    ),
    candidates AS (
        SELECT e.id, e.full_name::TEXT AS full_name, e.third_party_company::TEXT AS company, e.access_until,
               CASE WHEN e.access_until < v_today THEN 'expirou' ELSE 'expira' END AS kind,
               (SELECT sp.id FROM public.profiles sp WHERE sp.employee_id = e.sponsor_employee_id AND sp.is_active LIMIT 1) AS sponsor_user_id
          FROM public.employees e
         WHERE e.is_third_party AND e.access_until IS NOT NULL
           AND e.access_until BETWEEN v_today - 1 AND v_today + 7
    )
    SELECT c.id, c.full_name, c.company, c.access_until, c.kind, c.sponsor_user_id,
           (SELECT x.user_id FROM expired x WHERE x.emp_id = c.id LIMIT 1)
      FROM candidates c
     WHERE NOT EXISTS (SELECT 1 FROM public.third_party_alerts_sent s
                        WHERE s.employee_id = c.id AND s.kind = c.kind AND s.access_until = c.access_until)
    UNION ALL
    -- Vencidos há mais tempo que só agora foram desativados (sem aviso novo ao responsável)
    SELECT x.emp_id, NULL, NULL, NULL, 'desativado', NULL, x.user_id
      FROM expired x
     WHERE NOT EXISTS (SELECT 1 FROM candidates c WHERE c.id = x.emp_id);
END;
$$;
REVOKE ALL ON FUNCTION public.third_party_access_run(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.third_party_access_run(DATE) TO service_role;
