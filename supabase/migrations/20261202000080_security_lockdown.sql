-- Revisão de segurança de 02/12/2026 — parte que TRANCA os acessos antigos.
-- Rode SÓ DEPOIS que a versão nova do ERP estiver publicada na Netlify
-- (a versão antiga ainda usa estes acessos). Pode ser rodada mais de uma vez.
-- Rode depois da 20261202000077 (e das demais 078–079 desta revisão, se existirem).

-- 1. Agenda não lê mais a tabela de funcionários inteira (agora usa agenda_people(), da 077)
DROP POLICY IF EXISTS "Agenda: leitura de funcionários" ON public.employees;

-- 2. Tabelas de referência: quem é do ERP lê; o perfil externo (terceiros) não
--    (unidades, departamentos, padrões de permissão e regras do ponto).
DROP POLICY IF EXISTS "Leitura de unidades por autenticados" ON public.units;
CREATE POLICY "Leitura de unidades por autenticados" ON public.units FOR SELECT TO authenticated
    USING (COALESCE(public.current_user_role()::text, '') <> 'externo');
DROP POLICY IF EXISTS "Leitura de departamentos por autenticados" ON public.departments;
CREATE POLICY "Leitura de departamentos por autenticados" ON public.departments FOR SELECT TO authenticated
    USING (COALESCE(public.current_user_role()::text, '') <> 'externo');
DROP POLICY IF EXISTS "Padrões: leitura" ON public.role_module_defaults;
CREATE POLICY "Padrões: leitura" ON public.role_module_defaults FOR SELECT TO authenticated
    USING (COALESCE(public.current_user_role()::text, '') <> 'externo');
DROP POLICY IF EXISTS "Ponto: leitura" ON public.time_settings;
CREATE POLICY "Ponto: leitura" ON public.time_settings FOR SELECT TO authenticated
    USING (COALESCE(public.current_user_role()::text, '') <> 'externo');
DROP POLICY IF EXISTS "Ponto: leitura" ON public.time_holidays;
CREATE POLICY "Ponto: leitura" ON public.time_holidays FOR SELECT TO authenticated
    USING (COALESCE(public.current_user_role()::text, '') <> 'externo');

-- 3. project_is_assignable: só responde sobre projetos que a pessoa vê
--    (antes qualquer usuário descobria quem está na equipe de qualquer projeto).
--    Os gatilhos que usam a função continuam iguais: quem edita o projeto já o vê.
CREATE OR REPLACE FUNCTION public.project_is_assignable(p_project UUID, p_employee UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    -- auth.uid() nulo = rotina do sistema (chave de serviço), que não passa pelo nível do projeto
    SELECT (auth.uid() IS NULL OR public.project_level(p_project) >= 1) AND EXISTS (
        SELECT 1 FROM public.project_members m
          JOIN public.profiles p ON p.id = m.user_id
         WHERE m.project_id = p_project AND p.employee_id = p_employee AND m.level >= 2
    );
$$;
REVOKE ALL ON FUNCTION public.project_is_assignable(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_is_assignable(UUID, UUID) TO authenticated;
