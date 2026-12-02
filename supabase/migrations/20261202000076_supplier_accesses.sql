-- Fornecedores › Acessos: logins dos portais (Claro, Vivo, TIM, fibra...) com a senha criptografada.
--  * A senha fica no Supabase Vault (criptografada; a chave não fica nas tabelas nem nos backups do banco).
--    A tabela supplier_accesses guarda só o id do segredo, nunca a senha.
--  * Permissão própria "Senhas de fornecedores" (supplier_passwords):
--      1 Ver senhas: vê os acessos, mostra e copia a senha · 2 Cadastrar: inclui e altera · 3 Excluir.
--    Padrão: Admin (tudo) e RH (Cadastrar). Os demais perfis não veem; o Admin pode liberar por pessoa.
--  * Cada vez que alguém mostra ou copia uma senha fica registrado nos Logs (sem a senha).
--  * O RH passa a ver Fornecedores (nível Ver) para chegar até os acessos.
-- Rode depois da 20261202000075_project_member_notify.sql. Pode ser rodada mais de uma vez.

-- 1. Vault (já vem ligado nos projetos do Supabase; aqui só garante)
CREATE EXTENSION IF NOT EXISTS supabase_vault;

-- 2. Acessos
CREATE TABLE IF NOT EXISTS public.supplier_accesses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
    -- Ex.: "Portal Empresas", "Minha Claro", "Área do cliente"
    name VARCHAR(80) NOT NULL CHECK (length(trim(name)) > 0),
    url VARCHAR(255),
    login VARCHAR(255) NOT NULL CHECK (length(trim(login)) > 0),
    -- Segredo no Vault (NULL = sem senha cadastrada)
    secret_id UUID,
    password_updated_at TIMESTAMPTZ,
    -- Número que recebe o código de confirmação por SMS
    sms_phone VARCHAR(40),
    notes TEXT,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_supplier_accesses_supplier ON public.supplier_accesses (supplier_id);

ALTER TABLE public.supplier_accesses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Acessos: leitura" ON public.supplier_accesses;
CREATE POLICY "Acessos: leitura" ON public.supplier_accesses FOR SELECT TO authenticated
    USING (public.has_module('supplier_passwords', 1));
-- Inclusão, alteração e exclusão só pelas funções abaixo (sem regra de escrita para o navegador)

-- Histórico de alterações (a linha não tem a senha, só o id do segredo)
DROP TRIGGER IF EXISTS trg_audit_supplier_accesses ON public.supplier_accesses;
CREATE TRIGGER trg_audit_supplier_accesses AFTER INSERT OR UPDATE OR DELETE ON public.supplier_accesses
    FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

-- Apagou o acesso (ou o fornecedor): apaga a senha do Vault
CREATE OR REPLACE FUNCTION public.supplier_access_drop_secret()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF OLD.secret_id IS NOT NULL THEN
        DELETE FROM vault.secrets WHERE id = OLD.secret_id;
    END IF;
    RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.supplier_access_drop_secret() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_supplier_access_drop_secret ON public.supplier_accesses;
CREATE TRIGGER trg_supplier_access_drop_secret AFTER DELETE ON public.supplier_accesses
    FOR EACH ROW EXECUTE FUNCTION public.supplier_access_drop_secret();

-- 3. Salvar (p_password NULL ou vazio = mantém a senha atual)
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
    v_new_pw BOOLEAN := p_password IS NOT NULL AND p_password <> '';
BEGIN
    IF NOT public.has_module('supplier_passwords', 2) THEN
        RAISE EXCEPTION 'Você não tem permissão para cadastrar acessos de fornecedores.' USING ERRCODE = '42501';
    END IF;
    IF length(COALESCE(p_password, '')) > 500 THEN
        RAISE EXCEPTION 'Senha muito longa.';
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.supplier_accesses (supplier_id, name, url, login, sms_phone, notes)
        VALUES (p_supplier, trim(p_name), NULLIF(trim(p_url), ''), trim(p_login), NULLIF(trim(p_sms_phone), ''), NULLIF(trim(p_notes), ''))
        RETURNING id INTO v_id;
    ELSE
        UPDATE public.supplier_accesses
           SET name = trim(p_name), url = NULLIF(trim(p_url), ''), login = trim(p_login),
               sms_phone = NULLIF(trim(p_sms_phone), ''), notes = NULLIF(trim(p_notes), ''),
               updated_by = auth.uid(), updated_at = TIMEZONE('utc', NOW())
         WHERE id = v_id
        RETURNING secret_id INTO v_secret;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Acesso não encontrado.';
        END IF;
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

-- 4. Mostrar ou copiar a senha (registra nos Logs quem fez e quando, sem a senha)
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
    IF NOT FOUND THEN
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

-- 5. Excluir
CREATE OR REPLACE FUNCTION public.supplier_access_delete(p_id UUID)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.has_module('supplier_passwords', 3) THEN
        RAISE EXCEPTION 'Você não tem permissão para excluir acessos de fornecedores.' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.supplier_accesses WHERE id = p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.supplier_access_delete(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_access_delete(UUID) TO authenticated;

-- 6. Padrão por perfil
INSERT INTO public.role_module_defaults (role, module, level) VALUES
    ('admin', 'supplier_passwords', 3),
    ('adm', 'supplier_passwords', 0),
    ('ti', 'supplier_passwords', 0),
    ('rh', 'supplier_passwords', 2),
    ('financeiro', 'supplier_passwords', 0),
    ('consulta', 'supplier_passwords', 0),
    ('funcionario', 'supplier_passwords', 0)
ON CONFLICT (role, module) DO NOTHING;

-- O RH precisa abrir Fornecedores para chegar aos acessos (só se ainda estiver sem acesso)
UPDATE public.role_module_defaults SET level = 1 WHERE role = 'rh' AND module = 'suppliers' AND level = 0;
