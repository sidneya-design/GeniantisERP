-- Fornecedores & Contratos e Assinaturas & Licenças separados por departamento.
--  * Cada fornecedor e cada assinatura tem um departamento dono (TI, RH, Financeiro, Pedagogia, GHESTA,
--    Serviços Gerais, Administrativo). Os que já existem ficam como TI.
--  * Quem vê o quê (além do nível do módulo):
--      - Admin: todos os departamentos.
--      - Os demais: só o que o Admin marcar em Usuários › Módulos (tabela user_department_access;
--        "*" = todos). Nada é liberado sozinho: mudar o departamento no cadastro do funcionário ou
--        trocar o perfil NÃO muda o que a pessoa vê (evita acesso por engano ou autoalteração).
--      - Na primeira vez que a migration roda, grava o estado de hoje para ninguém perder acesso:
--        perfil TI e ADM = todos; os demais = departamento do funcionário vinculado.
--        (Só uma vez: rodar de novo não regrava nada; a marca fica em app_migration_flags.)
--  * Vale para fornecedores, contratos, PDFs dos contratos, senhas de acesso, assinaturas e licenças.
--    Ninguém inclui nem move um item para um departamento que não vê.
--  * O nome do fornecedor passa a ser único dentro de cada departamento.
--  * O Financeiro continua somando todos os contratos e assinaturas (visão de custos da empresa).
-- Rode depois da 20261202000081_backup_restore.sql e ANTES de publicar o sistema novo.
-- Pode ser rodada mais de uma vez.

-- 0. Colunas primeiro: as funções em SQL abaixo já conferem que elas existem
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS department_name VARCHAR(100);
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS department_name VARCHAR(100);

-- 1. Departamentos que cada pessoa vê (só o Admin altera)
CREATE TABLE IF NOT EXISTS public.user_department_access (
    -- id: usado nos Logs
    id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    -- Nome do departamento, ou '*' = todos
    department_name VARCHAR(100) NOT NULL CHECK (length(trim(department_name)) > 0),
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    PRIMARY KEY (user_id, department_name)
);

ALTER TABLE public.user_department_access ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Departamentos: leitura própria ou Admin" ON public.user_department_access;
CREATE POLICY "Departamentos: leitura própria ou Admin" ON public.user_department_access FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS "Departamentos: Admin altera" ON public.user_department_access;
CREATE POLICY "Departamentos: Admin altera" ON public.user_department_access FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP TRIGGER IF EXISTS trg_audit_user_department_access ON public.user_department_access;
CREATE TRIGGER trg_audit_user_department_access AFTER INSERT OR UPDATE OR DELETE ON public.user_department_access
    FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

-- 2. Regras de visão
-- A pessoa logada vê todos os departamentos?
CREATE OR REPLACE FUNCTION public.dept_sees_all()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN false;
    END IF;
    IF public.is_admin() THEN
        RETURN true;
    END IF;
    RETURN EXISTS (SELECT 1 FROM public.user_department_access WHERE user_id = auth.uid() AND department_name = '*');
END;
$$;

-- Departamentos marcados pelo Admin para a pessoa logada
CREATE OR REPLACE FUNCTION public.my_departments()
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT ARRAY(
        SELECT department_name::TEXT FROM public.user_department_access
         WHERE user_id = auth.uid() AND department_name <> '*'
         ORDER BY department_name);
$$;

-- A pessoa logada vê itens deste departamento? (sem departamento = só quem vê todos)
CREATE OR REPLACE FUNCTION public.dept_visible(p_department TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.dept_sees_all() OR (p_department IS NOT NULL AND p_department = ANY (public.my_departments()));
$$;

CREATE OR REPLACE FUNCTION public.can_see_supplier(p_supplier UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = p_supplier AND public.dept_visible(s.department_name));
$$;

CREATE OR REPLACE FUNCTION public.can_see_subscription(p_subscription UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.id = p_subscription AND public.dept_visible(s.department_name));
$$;

-- Para a tela: o que a pessoa logada vê e o departamento do funcionário dela
CREATE OR REPLACE FUNCTION public.my_department_access()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT jsonb_build_object(
        'all', public.dept_sees_all(),
        'departments', to_jsonb(public.my_departments()),
        'own', (SELECT NULLIF(trim(e.department_name), '')
                  FROM public.profiles p JOIN public.employees e ON e.id = p.employee_id
                 WHERE p.id = auth.uid())
    );
$$;

REVOKE ALL ON FUNCTION public.dept_sees_all() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_departments() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dept_visible(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_see_supplier(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_see_subscription(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_department_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dept_sees_all() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_departments() TO authenticated;
GRANT EXECUTE ON FUNCTION public.dept_visible(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_see_supplier(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_see_subscription(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_department_access() TO authenticated;

-- Estado inicial (uma única vez, marcada em app_migration_flags: depois, quem manda é o Admin)
CREATE TABLE IF NOT EXISTS public.app_migration_flags (
    key VARCHAR(100) PRIMARY KEY,
    done_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);
ALTER TABLE public.app_migration_flags ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.app_migration_flags WHERE key = 'department_access_seed')
       AND NOT EXISTS (SELECT 1 FROM public.user_department_access) THEN
        INSERT INTO public.user_department_access (user_id, department_name, created_by)
        SELECT p.id, '*', NULL
          FROM public.profiles p
         WHERE p.role::TEXT IN ('ti', 'adm')
        ON CONFLICT DO NOTHING;
        INSERT INTO public.user_department_access (user_id, department_name, created_by)
        SELECT p.id, trim(e.department_name), NULL
          FROM public.profiles p
          JOIN public.employees e ON e.id = p.employee_id
         WHERE p.role::TEXT NOT IN ('admin', 'ti', 'adm', 'externo')
           AND NULLIF(trim(e.department_name), '') IS NOT NULL
        ON CONFLICT DO NOTHING;
    END IF;
    INSERT INTO public.app_migration_flags (key) VALUES ('department_access_seed') ON CONFLICT (key) DO NOTHING;
END $$;

-- 3. Departamento dono (os que já existem viram TI)
UPDATE public.suppliers SET department_name = 'TI' WHERE department_name IS NULL;
UPDATE public.subscriptions SET department_name = 'TI' WHERE department_name IS NULL;
CREATE INDEX IF NOT EXISTS idx_suppliers_department ON public.suppliers (department_name);
CREATE INDEX IF NOT EXISTS idx_subscriptions_department ON public.subscriptions (department_name);

-- Nome único dentro do departamento (antes: único no sistema todo)
DROP INDEX IF EXISTS public.uq_suppliers_name;
CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_department_name
    ON public.suppliers (COALESCE(department_name, ''), lower(trim(name)));

-- Sem departamento informado: usa o da pessoa (o primeiro que ela vê) ou TI
CREATE OR REPLACE FUNCTION public.default_row_department()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    NEW.department_name := NULLIF(trim(COALESCE(NEW.department_name, '')), '');
    IF NEW.department_name IS NULL THEN
        NEW.department_name := COALESCE((public.my_departments())[1], 'TI');
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.default_row_department() FROM PUBLIC, anon, authenticated;

-- O nome do gatilho vem antes de trg_subscriptions_supplier (ordem alfabética): o departamento já
-- está preenchido quando o fornecedor é ligado.
DROP TRIGGER IF EXISTS trg_suppliers_department ON public.suppliers;
CREATE TRIGGER trg_suppliers_department BEFORE INSERT OR UPDATE OF department_name ON public.suppliers
    FOR EACH ROW EXECUTE FUNCTION public.default_row_department();
DROP TRIGGER IF EXISTS trg_subscriptions_department ON public.subscriptions;
CREATE TRIGGER trg_subscriptions_department BEFORE INSERT OR UPDATE OF department_name ON public.subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.default_row_department();

-- 4. Ligação automática pelo nome, agora dentro do departamento
--    Assinatura: procura (ou cria) o fornecedor no mesmo departamento da assinatura.
--    Manutenção (equipamentos do TI): só fornecedores do TI (cria no TI se não existir).
CREATE OR REPLACE FUNCTION public.resolve_supplier_id(p_name TEXT, p_category TEXT, p_department TEXT, p_any_department BOOLEAN DEFAULT false)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_name TEXT := NULLIF(trim(COALESCE(p_name, '')), '');
    v_dept TEXT := COALESCE(NULLIF(trim(COALESCE(p_department, '')), ''), 'TI');
    v_id UUID;
BEGIN
    IF v_name IS NULL THEN
        RETURN NULL;
    END IF;
    IF p_any_department THEN
        SELECT id INTO v_id FROM public.suppliers
         WHERE lower(trim(name)) = lower(v_name)
         ORDER BY (department_name = v_dept) DESC NULLS LAST, created_at
         LIMIT 1;
    ELSE
        SELECT id INTO v_id FROM public.suppliers
         WHERE lower(trim(name)) = lower(v_name) AND department_name = v_dept;
    END IF;
    IF v_id IS NULL THEN
        INSERT INTO public.suppliers (name, category, department_name)
        VALUES (v_name, COALESCE(p_category, 'outros'), v_dept)
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_id;
        IF v_id IS NULL THEN
            SELECT id INTO v_id FROM public.suppliers
             WHERE lower(trim(name)) = lower(v_name) AND department_name = v_dept;
        END IF;
    END IF;
    RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_supplier_id(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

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

DROP FUNCTION IF EXISTS public.resolve_supplier_id(TEXT, TEXT);

-- Trocar o departamento da assinatura também religa o fornecedor
DROP TRIGGER IF EXISTS trg_subscriptions_supplier ON public.subscriptions;
CREATE TRIGGER trg_subscriptions_supplier BEFORE INSERT OR UPDATE OF provider, department_name ON public.subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.link_row_supplier();

-- 5. Regras das tabelas
DROP POLICY IF EXISTS "Módulo: leitura" ON public.suppliers;
DROP POLICY IF EXISTS "Módulo: inclusão" ON public.suppliers;
DROP POLICY IF EXISTS "Módulo: alteração" ON public.suppliers;
DROP POLICY IF EXISTS "Módulo: exclusão" ON public.suppliers;
CREATE POLICY "Módulo: leitura" ON public.suppliers FOR SELECT TO authenticated
    USING ((public.has_module('suppliers', 1) OR public.has_module('subscriptions', 1) OR public.has_module('maintenance', 1))
           AND public.dept_visible(department_name));
CREATE POLICY "Módulo: inclusão" ON public.suppliers FOR INSERT TO authenticated
    WITH CHECK (public.has_module('suppliers', 2) AND public.dept_visible(department_name));
CREATE POLICY "Módulo: alteração" ON public.suppliers FOR UPDATE TO authenticated
    USING (public.has_module('suppliers', 2) AND public.dept_visible(department_name))
    WITH CHECK (public.has_module('suppliers', 2) AND public.dept_visible(department_name));
CREATE POLICY "Módulo: exclusão" ON public.suppliers FOR DELETE TO authenticated
    USING (public.has_module('suppliers', 3) AND public.dept_visible(department_name));

DROP POLICY IF EXISTS "Módulo: leitura" ON public.supplier_contracts;
DROP POLICY IF EXISTS "Módulo: inclusão" ON public.supplier_contracts;
DROP POLICY IF EXISTS "Módulo: alteração" ON public.supplier_contracts;
DROP POLICY IF EXISTS "Módulo: exclusão" ON public.supplier_contracts;
CREATE POLICY "Módulo: leitura" ON public.supplier_contracts FOR SELECT TO authenticated
    USING (public.has_module('suppliers', 1) AND public.can_see_supplier(supplier_id));
CREATE POLICY "Módulo: inclusão" ON public.supplier_contracts FOR INSERT TO authenticated
    WITH CHECK (public.has_module('suppliers', 2) AND public.can_see_supplier(supplier_id));
CREATE POLICY "Módulo: alteração" ON public.supplier_contracts FOR UPDATE TO authenticated
    USING (public.has_module('suppliers', 2) AND public.can_see_supplier(supplier_id))
    WITH CHECK (public.has_module('suppliers', 2) AND public.can_see_supplier(supplier_id));
CREATE POLICY "Módulo: exclusão" ON public.supplier_contracts FOR DELETE TO authenticated
    USING (public.has_module('suppliers', 3) AND public.can_see_supplier(supplier_id));

DROP POLICY IF EXISTS "Módulo: leitura" ON public.subscriptions;
DROP POLICY IF EXISTS "Módulo: inclusão" ON public.subscriptions;
DROP POLICY IF EXISTS "Módulo: alteração" ON public.subscriptions;
DROP POLICY IF EXISTS "Módulo: exclusão" ON public.subscriptions;
CREATE POLICY "Módulo: leitura" ON public.subscriptions FOR SELECT TO authenticated
    USING (public.has_module('subscriptions', 1) AND public.dept_visible(department_name));
CREATE POLICY "Módulo: inclusão" ON public.subscriptions FOR INSERT TO authenticated
    WITH CHECK (public.has_module('subscriptions', 2) AND public.dept_visible(department_name));
CREATE POLICY "Módulo: alteração" ON public.subscriptions FOR UPDATE TO authenticated
    USING (public.has_module('subscriptions', 2) AND public.dept_visible(department_name))
    WITH CHECK (public.has_module('subscriptions', 2) AND public.dept_visible(department_name));
CREATE POLICY "Módulo: exclusão" ON public.subscriptions FOR DELETE TO authenticated
    USING (public.has_module('subscriptions', 3) AND public.dept_visible(department_name));

DROP POLICY IF EXISTS "Módulo: leitura" ON public.subscription_assignments;
DROP POLICY IF EXISTS "Módulo: inclusão" ON public.subscription_assignments;
DROP POLICY IF EXISTS "Módulo: alteração" ON public.subscription_assignments;
DROP POLICY IF EXISTS "Módulo: exclusão" ON public.subscription_assignments;
CREATE POLICY "Módulo: leitura" ON public.subscription_assignments FOR SELECT TO authenticated
    USING (public.has_module('subscriptions', 1) AND public.can_see_subscription(subscription_id));
CREATE POLICY "Módulo: inclusão" ON public.subscription_assignments FOR INSERT TO authenticated
    WITH CHECK (public.has_module('subscriptions', 2) AND public.can_see_subscription(subscription_id));
CREATE POLICY "Módulo: alteração" ON public.subscription_assignments FOR UPDATE TO authenticated
    USING (public.has_module('subscriptions', 2) AND public.can_see_subscription(subscription_id))
    WITH CHECK (public.has_module('subscriptions', 2) AND public.can_see_subscription(subscription_id));
CREATE POLICY "Módulo: exclusão" ON public.subscription_assignments FOR DELETE TO authenticated
    USING (public.has_module('subscriptions', 2) AND public.can_see_subscription(subscription_id));

DROP POLICY IF EXISTS "Acessos: leitura" ON public.supplier_accesses;
CREATE POLICY "Acessos: leitura" ON public.supplier_accesses FOR SELECT TO authenticated
    USING (public.has_module('supplier_passwords', 1) AND public.can_see_supplier(supplier_id));

-- 6. PDFs dos contratos
--    Ler: arquivo de um contrato que a pessoa vê; arquivo ainda sem contrato, pela pasta do fornecedor.
--    Enviar: só na pasta de um fornecedor que a pessoa vê (o caminho é <fornecedor>/<arquivo>).
CREATE OR REPLACE FUNCTION public.can_see_supplier_file(p_name TEXT, p_upload BOOLEAN DEFAULT false)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_folder TEXT := split_part(COALESCE(p_name, ''), '/', 1);
    v_by_folder BOOLEAN := false;
BEGIN
    IF public.dept_sees_all() THEN
        RETURN true;
    END IF;
    -- IF separado: o AND do SQL não garante a ordem, e o cast falharia com uma pasta que não é UUID
    IF v_folder ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_by_folder := public.can_see_supplier(v_folder::UUID);
    END IF;
    IF p_upload THEN
        RETURN COALESCE(v_by_folder, false);
    END IF;
    IF EXISTS (SELECT 1 FROM public.supplier_contracts c WHERE c.file_path = p_name) THEN
        RETURN EXISTS (SELECT 1 FROM public.supplier_contracts c
                        WHERE c.file_path = p_name AND public.can_see_supplier(c.supplier_id));
    END IF;
    RETURN COALESCE(v_by_folder, false);
END;
$$;
REVOKE ALL ON FUNCTION public.can_see_supplier_file(TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_supplier_file(TEXT, BOOLEAN) TO authenticated;

DROP POLICY IF EXISTS "Leitura de contratos de fornecedores" ON storage.objects;
CREATE POLICY "Leitura de contratos de fornecedores" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'supplier-contracts' AND public.has_module('suppliers', 1) AND public.can_see_supplier_file(name, false));
DROP POLICY IF EXISTS "Envio de contratos de fornecedores" ON storage.objects;
CREATE POLICY "Envio de contratos de fornecedores" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'supplier-contracts' AND public.has_module('suppliers', 2) AND public.can_see_supplier_file(name, true));

-- 7. Senhas de acesso: as funções do cofre também conferem o departamento do fornecedor
CREATE OR REPLACE FUNCTION public.supplier_access_save(
    p_id UUID, p_supplier UUID, p_name TEXT, p_url TEXT, p_login TEXT, p_password TEXT, p_sms_phone TEXT, p_notes TEXT
)
RETURNS UUID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_id UUID := p_id;
    v_secret UUID;
    v_supplier UUID;
    v_new_pw BOOLEAN := p_password IS NOT NULL AND p_password <> '';
BEGIN
    IF NOT public.has_module('supplier_passwords', 2) THEN
        RAISE EXCEPTION 'Você não tem permissão para cadastrar acessos de fornecedores.' USING ERRCODE = '42501';
    END IF;
    IF length(COALESCE(p_password, '')) > 500 THEN
        RAISE EXCEPTION 'Senha muito longa.';
    END IF;

    IF v_id IS NULL THEN
        IF NOT public.can_see_supplier(p_supplier) THEN
            RAISE EXCEPTION 'Fornecedor não encontrado.';
        END IF;
        INSERT INTO public.supplier_accesses (supplier_id, name, url, login, sms_phone, notes)
        VALUES (p_supplier, trim(p_name), NULLIF(trim(p_url), ''), trim(p_login), NULLIF(trim(p_sms_phone), ''), NULLIF(trim(p_notes), ''))
        RETURNING id INTO v_id;
    ELSE
        SELECT supplier_id INTO v_supplier FROM public.supplier_accesses WHERE id = v_id;
        IF NOT FOUND OR NOT public.can_see_supplier(v_supplier) THEN
            RAISE EXCEPTION 'Acesso não encontrado.';
        END IF;
        UPDATE public.supplier_accesses
           SET name = trim(p_name), url = NULLIF(trim(p_url), ''), login = trim(p_login),
               sms_phone = NULLIF(trim(p_sms_phone), ''), notes = NULLIF(trim(p_notes), ''),
               updated_by = auth.uid(), updated_at = TIMEZONE('utc', NOW())
         WHERE id = v_id
        RETURNING secret_id INTO v_secret;
    END IF;

    IF v_new_pw THEN
        IF v_secret IS NULL THEN
            v_secret := vault.create_secret(p_password, NULL, 'Fornecedores › acesso ' || v_id::TEXT);
        ELSE
            PERFORM vault.update_secret(v_secret, p_password);
        END IF;
        UPDATE public.supplier_accesses
           SET secret_id = v_secret, password_updated_at = TIMEZONE('utc', NOW()),
               updated_by = auth.uid(), updated_at = TIMEZONE('utc', NOW())
         WHERE id = v_id;
    END IF;
    RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.supplier_access_save(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_access_save(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.supplier_access_reveal(p_id UUID, p_action TEXT DEFAULT 'ver')
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    a public.supplier_accesses;
    v_supplier TEXT;
    v_password TEXT;
    v_email TEXT;
    v_name TEXT;
BEGIN
    IF NOT public.has_module('supplier_passwords', 1) THEN
        RAISE EXCEPTION 'Você não tem permissão para ver senhas de fornecedores.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO a FROM public.supplier_accesses WHERE id = p_id;
    IF NOT FOUND OR NOT public.can_see_supplier(a.supplier_id) THEN
        RAISE EXCEPTION 'Acesso não encontrado.';
    END IF;
    IF a.secret_id IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT decrypted_secret INTO v_password FROM vault.decrypted_secrets WHERE id = a.secret_id;
    SELECT name INTO v_supplier FROM public.suppliers WHERE id = a.supplier_id;
    SELECT email, full_name INTO v_email, v_name FROM public.profiles WHERE id = auth.uid();

    INSERT INTO public.audit_logs (user_id, user_email, user_name, action, entity, entity_id, summary, details)
    VALUES (
        auth.uid(), v_email, v_name,
        CASE WHEN p_action = 'copiar' THEN 'copy_secret' ELSE 'view_secret' END,
        'supplier_accesses', a.id::TEXT,
        LEFT(COALESCE(v_supplier, '') || ' · ' || a.name, 200),
        jsonb_build_object('fornecedor', v_supplier, 'acesso', a.name, 'login', a.login)
    );
    RETURN v_password;
END;
$$;
REVOKE ALL ON FUNCTION public.supplier_access_reveal(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_access_reveal(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.supplier_access_delete(p_id UUID)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_supplier UUID;
BEGIN
    IF NOT public.has_module('supplier_passwords', 3) THEN
        RAISE EXCEPTION 'Você não tem permissão para excluir acessos de fornecedores.' USING ERRCODE = '42501';
    END IF;
    SELECT supplier_id INTO v_supplier FROM public.supplier_accesses WHERE id = p_id;
    IF NOT FOUND OR NOT public.can_see_supplier(v_supplier) THEN
        RAISE EXCEPTION 'Acesso não encontrado.';
    END IF;
    DELETE FROM public.supplier_accesses WHERE id = p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.supplier_access_delete(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_access_delete(UUID) TO authenticated;
