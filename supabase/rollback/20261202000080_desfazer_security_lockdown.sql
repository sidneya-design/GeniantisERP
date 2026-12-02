-- Desfaz a 20261202000080_security_lockdown.sql (devolve os acessos antigos).
-- 1. Agenda volta a ler a tabela de funcionários
DROP POLICY IF EXISTS "Agenda: leitura de funcionários" ON public.employees;
CREATE POLICY "Agenda: leitura de funcionários" ON public.employees FOR SELECT TO authenticated
    USING (public.has_module('agenda', 2));

-- 2. Tabelas de referência voltam a ser lidas por qualquer usuário logado
DROP POLICY IF EXISTS "Leitura de unidades por autenticados" ON public.units;
CREATE POLICY "Leitura de unidades por autenticados" ON public.units FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Leitura de departamentos por autenticados" ON public.departments;
CREATE POLICY "Leitura de departamentos por autenticados" ON public.departments FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Padrões: leitura" ON public.role_module_defaults;
CREATE POLICY "Padrões: leitura" ON public.role_module_defaults FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Ponto: leitura" ON public.time_settings;
CREATE POLICY "Ponto: leitura" ON public.time_settings FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Ponto: leitura" ON public.time_holidays;
CREATE POLICY "Ponto: leitura" ON public.time_holidays FOR SELECT TO authenticated USING (true);

-- 3. project_is_assignable sem a checagem de acesso ao projeto
CREATE OR REPLACE FUNCTION public.project_is_assignable(p_project UUID, p_employee UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.project_members m JOIN public.profiles p ON p.id = m.user_id
                    WHERE m.project_id = p_project AND p.employee_id = p_employee AND m.level >= 2);
$$;
