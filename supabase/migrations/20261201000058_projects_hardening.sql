-- Projetos: correções da revisão de segurança (RLS, IDOR e tratamento de entrada).
--  1. Colunas que não podem mudar depois de criadas:
--     * projects.created_by (quem criou é sempre Gerente; trocar daria acesso permanente);
--     * project_id de fases, equipes, tarefas, dependências e atividades semanais
--       (impede "mover" um registro para outro projeto);
--     * created_by das atividades semanais (define quem pode editá-las).
--  2. project_users(): nome e e-mail dos usuários só para quem pode montar equipe
--     (Admin, quem pode criar projetos ou quem é Gerente de algum projeto).
--  3. project_people(): lista completa de funcionários só para quem edita cronograma em algum projeto;
--     os demais recebem apenas as pessoas que aparecem nos projetos que já podem ver.
--  4. Limites de tamanho no banco (iguais aos da tela).
-- Rode DEPOIS da 20261130000057. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000058_desfazer_projects_hardening.sql

-- 1. Colunas imutáveis -------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.project_immutable_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_TABLE_NAME = 'projects' THEN
        IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
            RAISE EXCEPTION 'Não é permitido alterar quem criou o projeto.';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
        RAISE EXCEPTION 'Não é permitido mover o registro para outro projeto.';
    END IF;
    IF TG_TABLE_NAME = 'project_weekly_items' AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
        RAISE EXCEPTION 'Não é permitido alterar quem criou a atividade.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_immutable_guard() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['projects', 'project_phases', 'project_teams', 'project_tasks', 'project_task_links', 'project_weekly_items'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_immutable ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER trg_%s_immutable BEFORE UPDATE ON public.%I
                        FOR EACH ROW EXECUTE FUNCTION public.project_immutable_guard()', t, t);
    END LOOP;
END $$;

-- 2. Quem pode montar equipe (vê a lista de usuários) --------------------------------------------

CREATE OR REPLACE FUNCTION public.project_can_manage_any()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT auth.uid() IS NOT NULL
       AND public.module_level('projects') >= 1
       AND (
            public.is_admin()
            OR public.module_level('projects') >= 2
            OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.user_id = auth.uid() AND m.level = 4)
       );
$$;
REVOKE ALL ON FUNCTION public.project_can_manage_any() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_can_manage_any() TO authenticated;

CREATE OR REPLACE FUNCTION public.project_users()
RETURNS TABLE (id UUID, full_name TEXT, email TEXT, employee_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT p.id, p.full_name::TEXT, p.email::TEXT, p.employee_id
      FROM public.profiles p
     WHERE p.is_active = true
       AND public.project_can_manage_any()
     ORDER BY p.full_name;
$$;
REVOKE ALL ON FUNCTION public.project_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_users() TO authenticated;

-- 3. Funcionários: lista completa só para quem edita; os demais, só quem aparece nos seus projetos ---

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
    v_full := public.is_admin()
        OR public.module_level('projects') >= 2
        OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.user_id = auth.uid() AND m.level >= 3)
        OR EXISTS (SELECT 1 FROM public.projects pr WHERE pr.created_by = auth.uid());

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

-- 4. Limites de tamanho (NOT VALID: vale para o que for gravado daqui em diante) ------------------

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_projects_description_len') THEN
        ALTER TABLE public.projects ADD CONSTRAINT chk_projects_description_len
            CHECK (description IS NULL OR length(description) <= 2000) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_projects_work_areas_len') THEN
        ALTER TABLE public.projects ADD CONSTRAINT chk_projects_work_areas_len
            CHECK (cardinality(work_areas) <= 50 AND length(array_to_string(work_areas, '')) <= 3000) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_project_tasks_notes_len') THEN
        ALTER TABLE public.project_tasks ADD CONSTRAINT chk_project_tasks_notes_len
            CHECK (notes IS NULL OR length(notes) <= 2000) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_project_weekly_notes_len') THEN
        ALTER TABLE public.project_weekly_items ADD CONSTRAINT chk_project_weekly_notes_len
            CHECK (notes IS NULL OR length(notes) <= 2000) NOT VALID;
    END IF;
END $$;
