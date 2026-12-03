-- Correções da revisão de segurança da separação por departamento (03/12/2026).
--  1. Estado inicial dos departamentos gravado uma única vez (marca em app_migration_flags):
--     rodar a 082 de novo nunca mais devolve "Todos" a TI/ADM por conta própria.
--  2. Departamento só aceita nomes da lista oficial (fornecedores, assinaturas e liberações).
--     Para criar um departamento novo: inclua o nome em public.is_valid_department() e em src/lib/departments.ts.
--  3. Manutenção só se liga a fornecedores do TI; renomear fornecedor de outro departamento não
--     altera manutenções.
--  4. PDF do contrato: o caminho do arquivo tem que estar na pasta do fornecedor do contrato e existir
--     no Storage (impede apontar o contrato para o PDF de outro departamento).
--  5. Gravação dos departamentos de uma pessoa numa só transação (função do Admin).
--  6. Configurações de e-mail (com a lista de quem recebe os alertas): leitura só do Admin.
--     As telas que só precisam de 3 campos usam email_public_settings().
-- Rode depois da 20261203000083_department_inovacao.sql. Pode ser rodada mais de uma vez.

-- 1. Marca de "já feito" (sem acesso pelo navegador: RLS ligada e nenhuma regra)
CREATE TABLE IF NOT EXISTS public.app_migration_flags (
    key VARCHAR(100) PRIMARY KEY,
    done_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);
ALTER TABLE public.app_migration_flags ENABLE ROW LEVEL SECURITY;
-- A 082 já rodou e gravou o estado inicial
INSERT INTO public.app_migration_flags (key) VALUES ('department_access_seed') ON CONFLICT (key) DO NOTHING;

-- 2. Lista oficial de departamentos
CREATE OR REPLACE FUNCTION public.is_valid_department(p_department TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_department = ANY (ARRAY['TI', 'RH', 'Financeiro', 'Pedagogia', 'GHESTA', 'Serviços Gerais', 'Administrativo', 'Inovação']);
$$;

ALTER TABLE public.suppliers DROP CONSTRAINT IF EXISTS suppliers_department_check;
ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_department_check
    CHECK (department_name IS NULL OR public.is_valid_department(department_name)) NOT VALID;
ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_department_check;
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_department_check
    CHECK (department_name IS NULL OR public.is_valid_department(department_name)) NOT VALID;
ALTER TABLE public.user_department_access DROP CONSTRAINT IF EXISTS user_department_access_department_check;
ALTER TABLE public.user_department_access ADD CONSTRAINT user_department_access_department_check
    CHECK (department_name = '*' OR public.is_valid_department(department_name)) NOT VALID;

-- Confere o que já existe (se algum valor estiver fora da lista, avisa e segue: a regra já vale para o que entrar)
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['suppliers.suppliers_department_check', 'subscriptions.subscriptions_department_check',
                             'user_department_access.user_department_access_department_check'] LOOP
        BEGIN
            EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', split_part(t, '.', 1), split_part(t, '.', 2));
        EXCEPTION WHEN check_violation THEN
            RAISE NOTICE 'Há departamento fora da lista em %. Corrija pela tela; a regra já vale para novos registros.', split_part(t, '.', 1);
        END;
    END LOOP;
END $$;

-- 3. Manutenção: só fornecedores do TI
CREATE OR REPLACE FUNCTION public.link_row_supplier()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_TABLE_NAME = 'subscriptions' THEN
        NEW.supplier_id := public.resolve_supplier_id(NEW.provider, 'software', NEW.department_name, false);
    ELSE
        NEW.supplier_id := public.resolve_supplier_id(NEW.provider, 'manutencao', 'TI', false);
    END IF;
    RETURN NEW;
END;
$$;

-- Renomear: assinaturas ligadas são sempre do mesmo departamento; manutenções, só se o fornecedor for do TI
CREATE OR REPLACE FUNCTION public.propagate_supplier_name()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.name IS DISTINCT FROM OLD.name THEN
        UPDATE public.subscriptions SET provider = NEW.name
         WHERE supplier_id = NEW.id AND department_name IS NOT DISTINCT FROM NEW.department_name;
        IF NEW.department_name = 'TI' THEN
            UPDATE public.maintenance_orders SET provider = NEW.name WHERE supplier_id = NEW.id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- 4. Caminho do PDF do contrato
CREATE OR REPLACE FUNCTION public.check_contract_file_path()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.file_path IS NULL THEN
        RETURN NEW;
    END IF;
    -- Mesmo arquivo de antes (ex.: só mudou o valor do contrato): mantém
    IF TG_OP = 'UPDATE' AND NEW.file_path IS NOT DISTINCT FROM OLD.file_path THEN
        RETURN NEW;
    END IF;
    IF NEW.file_path NOT LIKE NEW.supplier_id::TEXT || '/%' OR position('..' IN NEW.file_path) > 0 THEN
        RAISE EXCEPTION 'O PDF precisa ser enviado para este fornecedor.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'supplier-contracts' AND o.name = NEW.file_path) THEN
        RAISE EXCEPTION 'PDF do contrato não encontrado. Envie o arquivo de novo.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_contract_file_path() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_supplier_contracts_file_path ON public.supplier_contracts;
CREATE TRIGGER trg_supplier_contracts_file_path BEFORE INSERT OR UPDATE OF file_path, supplier_id ON public.supplier_contracts
    FOR EACH ROW EXECUTE FUNCTION public.check_contract_file_path();

-- 5. Admin grava os departamentos de uma pessoa (tudo ou nada)
--    p_departments vazio/NULL = nenhum; ARRAY['*'] = todos.
CREATE OR REPLACE FUNCTION public.admin_set_user_departments(p_user UUID, p_departments TEXT[])
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_list TEXT[] := ARRAY(SELECT DISTINCT trim(d) FROM unnest(COALESCE(p_departments, '{}')) d WHERE NULLIF(trim(d), '') IS NOT NULL);
    v_bad TEXT;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin libera departamentos.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user) THEN
        RAISE EXCEPTION 'Usuário não encontrado.';
    END IF;
    SELECT d INTO v_bad FROM unnest(v_list) d WHERE d <> '*' AND NOT public.is_valid_department(d) LIMIT 1;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Departamento desconhecido: %', v_bad;
    END IF;
    IF '*' = ANY (v_list) THEN
        v_list := ARRAY['*'];
    END IF;
    DELETE FROM public.user_department_access WHERE user_id = p_user AND department_name <> ALL (v_list);
    INSERT INTO public.user_department_access (user_id, department_name)
    SELECT p_user, d FROM unnest(v_list) d
    ON CONFLICT (user_id, department_name) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_user_departments(UUID, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_departments(UUID, TEXT[]) TO authenticated;

-- 6. Configurações de e-mail: tabela completa só para o Admin
DROP POLICY IF EXISTS "E-mail: leitura" ON public.email_settings;
CREATE POLICY "E-mail: leitura" ON public.email_settings FOR SELECT TO authenticated
    USING (public.is_admin());

-- O que as outras telas usam (termo por e-mail, remetente e assinatura dos comunicados)
CREATE OR REPLACE FUNCTION public.email_public_settings()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT jsonb_build_object(
        'term_email_enabled', s.term_email_enabled,
        'comm_sender_name', s.comm_sender_name,
        'comm_signature', s.comm_signature)
      FROM public.email_settings s
     WHERE s.id = 1 AND COALESCE(public.current_user_role()::TEXT, '') NOT IN ('', 'externo');
$$;
REVOKE ALL ON FUNCTION public.email_public_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.email_public_settings() TO authenticated;
