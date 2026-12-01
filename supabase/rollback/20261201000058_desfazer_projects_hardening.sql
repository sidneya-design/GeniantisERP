-- Desfaz a migration 20261201000058 (volta project_users/project_people ao que eram na 055).
-- Não apaga dados.

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['projects', 'project_phases', 'project_teams', 'project_tasks', 'project_task_links', 'project_weekly_items'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_immutable ON public.%I', t, t);
    END LOOP;
END $$;
DROP FUNCTION IF EXISTS public.project_immutable_guard();

ALTER TABLE public.projects DROP CONSTRAINT IF EXISTS chk_projects_description_len;
ALTER TABLE public.projects DROP CONSTRAINT IF EXISTS chk_projects_work_areas_len;
ALTER TABLE public.project_tasks DROP CONSTRAINT IF EXISTS chk_project_tasks_notes_len;
ALTER TABLE public.project_weekly_items DROP CONSTRAINT IF EXISTS chk_project_weekly_notes_len;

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
       AND public.module_level('projects') >= 1
     ORDER BY p.full_name;
$$;

DROP FUNCTION IF EXISTS public.project_people();
CREATE FUNCTION public.project_people()
RETURNS TABLE (id UUID, full_name TEXT, preferential_name TEXT, department_name TEXT, user_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT e.id, e.full_name::TEXT, e.preferential_name::TEXT, e.department_name::TEXT, p.id
      FROM public.employees e
      LEFT JOIN public.profiles p ON p.employee_id = e.id AND p.is_active = true
     WHERE e.status <> 'desligado'
       AND public.module_level('projects') >= 1
     ORDER BY e.full_name;
$$;
REVOKE ALL ON FUNCTION public.project_people() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_people() TO authenticated;

DROP FUNCTION IF EXISTS public.project_can_manage_any();
