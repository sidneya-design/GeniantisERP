-- Projetos: terceiros (perfil externo) começam como Leitor e o Gerente decide, projeto a projeto,
-- se podem alterar.
--  * Ao entrar na equipe de um projeto, o externo é sempre Leitor (o banco força isso).
--  * Depois, o Gerente pode promover a Membro ou Editor naquele projeto. Gerente, nunca.
--  * Continua valendo: não cria projetos, não tem outros módulos nem ponto, e perde o acesso
--    depois da data de término.
--  * A lista da equipe passa a dizer quem é externo (para a tela limitar as opções).
--  * Externo não recebe o quadro completo de funcionários, mesmo como Editor.
-- Rode DEPOIS da 20261201000063. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000064_desfazer_externo_promovivel.sql

-- 1. Nível no projeto: externo vai no máximo até Editor (3) — nunca Gerente; acesso vencido = 0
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
        RETURN LEAST(COALESCE(v_member, 0), 3)::SMALLINT;
    END IF;
    IF EXISTS (SELECT 1 FROM public.projects WHERE id = p_project AND created_by = auth.uid()) THEN
        RETURN 4;
    END IF;
    RETURN COALESCE(v_member, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.project_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_level(UUID) TO authenticated;

-- 2. Equipe: externo entra como Leitor; depois pode ir até Editor (3), nunca Gerente (4)
CREATE OR REPLACE FUNCTION public.project_members_externo_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.user_id AND role::text = 'externo') THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' THEN
        NEW.level := 1;
    ELSIF NEW.level > 3 THEN
        RAISE EXCEPTION 'Pessoa com perfil externo pode ser no máximo Editor no projeto.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_members_externo_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_project_members_externo ON public.project_members;
CREATE TRIGGER trg_project_members_externo BEFORE INSERT OR UPDATE ON public.project_members
    FOR EACH ROW EXECUTE FUNCTION public.project_members_externo_guard();

-- 3. Lista da equipe com a indicação de externo
DROP FUNCTION IF EXISTS public.project_members_list(UUID);
CREATE FUNCTION public.project_members_list(p_project UUID)
RETURNS TABLE (user_id UUID, full_name TEXT, email TEXT, employee_id UUID, level SMALLINT, is_external BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT m.user_id, p.full_name::TEXT, p.email::TEXT, p.employee_id, m.level, (p.role::text = 'externo')
      FROM public.project_members m
      JOIN public.profiles p ON p.id = m.user_id
     WHERE m.project_id = p_project
       AND public.project_level(p_project) >= 1
     ORDER BY m.level DESC, p.full_name;
$$;
REVOKE ALL ON FUNCTION public.project_members_list(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_members_list(UUID) TO authenticated;

-- 4. Quadro de funcionários: externo nunca recebe a lista completa
CREATE OR REPLACE FUNCTION public.project_people()
RETURNS TABLE (id UUID, full_name TEXT, preferential_name TEXT, department_name TEXT, user_id UUID)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_full BOOLEAN;
BEGIN
    IF auth.uid() IS NULL OR public.module_level('projects') < 1 THEN
        RETURN;
    END IF;
    -- Externo (mesmo como Editor) recebe só as pessoas dos projetos que vê, nunca o quadro inteiro
    v_full := public.is_admin()
        OR (COALESCE(public.current_user_role()::text, '') <> 'externo' AND (
           public.module_level('projects') >= 2
        OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.user_id = auth.uid() AND m.level >= 3)
        OR EXISTS (SELECT 1 FROM public.projects pr WHERE pr.created_by = auth.uid())));

    RETURN QUERY
    WITH visible AS (
        SELECT pr.id FROM public.projects pr WHERE public.project_level(pr.id) >= 1
    ),
    related AS (
        SELECT a.employee_id AS emp FROM public.project_task_assignees a
          JOIN public.project_tasks t ON t.id = a.task_id
         WHERE t.project_id IN (SELECT visible.id FROM visible)
        UNION
        SELECT a.employee_id FROM public.project_weekly_assignees a
          JOIN public.project_weekly_items w ON w.id = a.item_id
         WHERE w.project_id IN (SELECT visible.id FROM visible)
        UNION
        SELECT pf.employee_id FROM public.project_members m
          JOIN public.profiles pf ON pf.id = m.user_id
         WHERE m.project_id IN (SELECT visible.id FROM visible) AND pf.employee_id IS NOT NULL
    )
    SELECT e.id, e.full_name::TEXT, e.preferential_name::TEXT, e.department_name::TEXT, p.id
      FROM public.employees e
      LEFT JOIN public.profiles p ON p.employee_id = e.id AND p.is_active = true
     WHERE e.status <> 'desligado'
       AND (v_full OR e.id IN (SELECT related.emp FROM related))
     ORDER BY e.full_name;
END;
$$;
REVOKE ALL ON FUNCTION public.project_people() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_people() TO authenticated;
