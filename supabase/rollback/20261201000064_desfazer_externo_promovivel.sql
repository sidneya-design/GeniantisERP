-- Desfaz a migration 20261201000064 (externo volta a ser só Leitor em todos os projetos).
-- Rode de novo, nesta ordem: a 20261201000060 (trava de Leitor), a 20261201000062 (nível com término do
-- acesso, mas ela volta o limite para 1 só se a 060 for rodada depois) e a 20261201000058 (project_people).
-- Forma direta: baixa todos os externos para Leitor e reaplica a trava da 060.
UPDATE public.project_members m SET level = 1
  FROM public.profiles p WHERE p.id = m.user_id AND p.role::text = 'externo' AND m.level > 1;
DROP FUNCTION IF EXISTS public.project_members_list(UUID);
CREATE FUNCTION public.project_members_list(p_project UUID)
RETURNS TABLE (user_id UUID, full_name TEXT, email TEXT, employee_id UUID, level SMALLINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT m.user_id, p.full_name::TEXT, p.email::TEXT, p.employee_id, m.level
      FROM public.project_members m JOIN public.profiles p ON p.id = m.user_id
     WHERE m.project_id = p_project AND public.project_level(p_project) >= 1
     ORDER BY m.level DESC, p.full_name;
$$;
REVOKE ALL ON FUNCTION public.project_members_list(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_members_list(UUID) TO authenticated;
-- Depois rode a 20261201000062 e, em seguida, a parte (a)/(b) da 20261201000060.
