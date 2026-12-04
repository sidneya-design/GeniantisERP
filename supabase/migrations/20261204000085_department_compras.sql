-- Novo departamento: Compras.
-- Entra no catálogo e na lista oficial (fornecedores, assinaturas e liberações em Usuários › Módulos).
-- Rode depois da 20261203000084_department_scope_hardening.sql. Pode ser rodada mais de uma vez.

INSERT INTO public.departments (name) VALUES ('Compras')
ON CONFLICT (name) DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_valid_department(p_department TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_department = ANY (ARRAY['TI', 'RH', 'Financeiro', 'Pedagogia', 'GHESTA', 'Serviços Gerais', 'Administrativo', 'Inovação', 'Compras']);
$$;
