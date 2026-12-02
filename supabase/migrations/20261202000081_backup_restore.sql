-- Cópia de segurança pelo ERP (Configurações › Cópia de segurança), só para o Admin.
--  * Criar: o navegador do Admin lê as tabelas por estas funções, junta com os arquivos do Storage,
--    criptografa com a senha que o Admin escolhe e baixa o arquivo. Nada fica guardado no servidor.
--  * Restaurar: o Admin envia o arquivo, digita a senha do backup, a palavra RESTAURAR e a própria
--    senha de login. O ERP baixa antes uma cópia do estado atual e só então troca os dados.
--    "Testar" faz a restauração inteira e desfaz no fim (confere se o arquivo serve, sem mudar nada).
--  * Não restaura: os logs (audit_logs ficam como estão) e os usuários de login (auth).
--    Perfis (profiles) são atualizados, sem apagar quem foi criado depois do backup.
--  * Tudo fica nos Logs: quem criou, testou ou restaurou, e quando.
-- Rode depois da 20261202000080_security_lockdown.sql. Pode ser rodada mais de uma vez.

-- 1. Histórico de cópias e restaurações
CREATE TABLE IF NOT EXISTS public.backup_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('backup', 'restore')),
    status VARCHAR(12) NOT NULL DEFAULT 'concluido' CHECK (status IN ('em_andamento', 'concluido', 'falhou')),
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    expires_at TIMESTAMPTZ,
    details JSONB
);
ALTER TABLE public.backup_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Backup: leitura Admin" ON public.backup_runs;
CREATE POLICY "Backup: leitura Admin" ON public.backup_runs FOR SELECT TO authenticated USING (public.is_admin());

-- Registro nos Logs (sem dados do backup)
CREATE OR REPLACE FUNCTION public.backup_audit(p_action TEXT, p_summary TEXT, p_details JSONB)
RETURNS VOID
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
    INSERT INTO public.audit_logs (user_id, user_email, user_name, action, entity, entity_id, summary, details)
    SELECT auth.uid(), p.email, p.full_name, p_action, 'backup', NULL, LEFT(p_summary, 200), p_details
      FROM public.profiles p WHERE p.id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.backup_audit(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- Tabelas que entram na cópia (todas do schema public, menos o próprio histórico)
CREATE OR REPLACE FUNCTION public.backup_tables()
RETURNS TABLE (name TEXT, row_estimate BIGINT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin faz cópia de segurança.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
        SELECT c.relname::TEXT, GREATEST(c.reltuples::BIGINT, 0)
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'backup_runs'
         ORDER BY c.relname;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_tables() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_tables() TO authenticated;

-- Confere se o nome é uma tabela do public que entra na cópia
CREATE OR REPLACE FUNCTION public.backup_check_table(p_table TEXT)
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_table IS NULL OR p_table = 'backup_runs' OR NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = p_table
    ) THEN
        RAISE EXCEPTION 'Tabela fora da cópia de segurança: %', p_table;
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_check_table(TEXT) FROM PUBLIC, anon, authenticated;

-- 2. Exportação (página por página)
CREATE OR REPLACE FUNCTION public.backup_export_table(p_table TEXT, p_offset INTEGER, p_limit INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rows JSONB;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin faz cópia de segurança.' USING ERRCODE = '42501';
    END IF;
    PERFORM public.backup_check_table(p_table);
    EXECUTE format('SELECT COALESCE(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM (SELECT * FROM public.%I ORDER BY ctid OFFSET %s LIMIT %s) t',
                   p_table, GREATEST(p_offset, 0), LEAST(GREATEST(p_limit, 1), 2000))
      INTO v_rows;
    RETURN v_rows;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_export_table(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_export_table(TEXT, INTEGER, INTEGER) TO authenticated;

-- Senhas dos fornecedores (o Vault guarda criptografado; a cópia leva o texto, dentro do arquivo criptografado)
CREATE OR REPLACE FUNCTION public.backup_export_vault()
RETURNS TABLE (id UUID, senha TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin faz cópia de segurança.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
        SELECT a.id, d.decrypted_secret::TEXT
          FROM public.supplier_accesses a
          JOIN vault.decrypted_secrets d ON d.id = a.secret_id;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_export_vault() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_export_vault() TO authenticated;

-- Lista de arquivos do Storage (inclui o bucket de fotos, que é público e não tem regra de listagem)
CREATE OR REPLACE FUNCTION public.backup_storage_list()
RETURNS TABLE (bucket TEXT, path TEXT, mimetype TEXT, size BIGINT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin faz cópia de segurança.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
        SELECT o.bucket_id::TEXT, o.name::TEXT, (o.metadata ->> 'mimetype')::TEXT, COALESCE((o.metadata ->> 'size')::BIGINT, 0)
          FROM storage.objects o
         WHERE o.name IS NOT NULL AND o.name NOT LIKE '%.emptyFolderPlaceholder'
         ORDER BY o.bucket_id, o.name;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_storage_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_storage_list() TO authenticated;

-- Registra que uma cópia foi criada (para mostrar "último backup" e nos Logs)
CREATE OR REPLACE FUNCTION public.backup_register(p_details JSONB)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin faz cópia de segurança.' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.backup_runs (kind, details) VALUES ('backup', p_details);
    PERFORM public.backup_audit('backup_create', 'Criou e baixou uma cópia de segurança', p_details);
END;
$$;
REVOKE ALL ON FUNCTION public.backup_register(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_register(JSONB) TO authenticated;

-- 3. Restauração

-- Abre uma sessão de restauração (vale 30 minutos, só para quem abriu)
CREATE OR REPLACE FUNCTION public.backup_restore_start(p_confirm TEXT, p_details JSONB)
RETURNS UUID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_id UUID;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin restaura cópia de segurança.' USING ERRCODE = '42501';
    END IF;
    IF p_confirm IS DISTINCT FROM 'RESTAURAR' THEN
        RAISE EXCEPTION 'Digite RESTAURAR para confirmar.';
    END IF;
    INSERT INTO public.backup_runs (kind, status, expires_at, details)
    VALUES ('restore', 'em_andamento', TIMEZONE('utc', NOW()) + INTERVAL '30 minutes', p_details)
    RETURNING id INTO v_id;
    PERFORM public.backup_audit('backup_restore', 'Começou a restaurar uma cópia de segurança', p_details);
    RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_restore_start(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_restore_start(TEXT, JSONB) TO authenticated;

-- Troca o conteúdo de uma tabela pelo do backup (em partes: p_wipe = true só na primeira).
-- p_dry = true: faz tudo e desfaz no fim (ensaio), devolvendo o erro GNT01 com a contagem.
CREATE OR REPLACE FUNCTION public.backup_restore_table(p_session UUID, p_table TEXT, p_rows JSONB, p_wipe BOOLEAN, p_dry BOOLEAN DEFAULT false)
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_cols TEXT;
    v_updates TEXT;
    v_count INTEGER;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin restaura cópia de segurança.' USING ERRCODE = '42501';
    END IF;
    IF NOT p_dry AND NOT EXISTS (
        SELECT 1 FROM public.backup_runs
         WHERE id = p_session AND kind = 'restore' AND status = 'em_andamento'
           AND created_by = auth.uid() AND expires_at > TIMEZONE('utc', NOW())
    ) THEN
        RAISE EXCEPTION 'Sessão de restauração inválida ou expirada. Comece de novo.';
    END IF;
    PERFORM public.backup_check_table(p_table);
    IF p_table = 'audit_logs' THEN
        RETURN 0; -- os logs não são restaurados
    END IF;

    -- Sem gatilhos nem checagem de chaves durante a troca (como no restore do próprio Postgres)
    SET LOCAL session_replication_role = replica;

    -- Colunas que dá para gravar (sem as geradas automaticamente)
    SELECT string_agg(format('%I', a.attname), ', ' ORDER BY a.attnum),
           string_agg(format('%1$I = EXCLUDED.%1$I', a.attname), ', ' ORDER BY a.attnum) FILTER (WHERE a.attname <> 'id')
      INTO v_cols, v_updates
      FROM pg_attribute a
     WHERE a.attrelid = format('public.%I', p_table)::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '';

    IF p_table = 'profiles' THEN
        -- Atualiza quem está no backup, sem apagar quem entrou depois (e só quem ainda tem login)
        EXECUTE format('INSERT INTO public.profiles (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.profiles, $1) r
                         WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = r.id)
                         ON CONFLICT (id) DO UPDATE SET %s', v_cols, v_cols, v_updates)
          USING COALESCE(p_rows, '[]'::jsonb);
    ELSE
        IF p_wipe THEN
            -- "WHERE true": o Supabase recusa DELETE sem WHERE vindo da API (proteção contra acidente)
            EXECUTE format('DELETE FROM public.%I WHERE true', p_table);
        END IF;
        EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.%I, $1)',
                       p_table, v_cols, v_cols, p_table)
          USING COALESCE(p_rows, '[]'::jsonb);
    END IF;
    GET DIAGNOSTICS v_count = ROW_COUNT;

    IF p_dry THEN
        RAISE EXCEPTION 'ensaio:%', v_count USING ERRCODE = 'GNT01';
    END IF;
    RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_restore_table(UUID, TEXT, JSONB, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_restore_table(UUID, TEXT, JSONB, BOOLEAN, BOOLEAN) TO authenticated;

-- Devolve as senhas dos fornecedores ao Vault
CREATE OR REPLACE FUNCTION public.backup_restore_vault(p_session UUID, p_rows JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    r RECORD;
    v_secret UUID;
    v_count INTEGER := 0;
BEGIN
    IF NOT public.is_admin() OR NOT EXISTS (
        SELECT 1 FROM public.backup_runs
         WHERE id = p_session AND kind = 'restore' AND status = 'em_andamento'
           AND created_by = auth.uid() AND expires_at > TIMEZONE('utc', NOW())
    ) THEN
        RAISE EXCEPTION 'Sessão de restauração inválida ou expirada.' USING ERRCODE = '42501';
    END IF;
    SET LOCAL session_replication_role = replica;
    FOR r IN SELECT * FROM jsonb_to_recordset(COALESCE(p_rows, '[]'::jsonb)) AS x(id UUID, senha TEXT) LOOP
        SELECT secret_id INTO v_secret FROM public.supplier_accesses WHERE id = r.id;
        CONTINUE WHEN NOT FOUND OR r.senha IS NULL;
        IF v_secret IS NOT NULL AND EXISTS (SELECT 1 FROM vault.secrets WHERE id = v_secret) THEN
            PERFORM vault.update_secret(v_secret, r.senha);
        ELSE
            v_secret := vault.create_secret(r.senha, NULL, 'Fornecedores › acesso ' || r.id::TEXT);
            UPDATE public.supplier_accesses SET secret_id = v_secret WHERE id = r.id;
        END IF;
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.backup_restore_vault(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_restore_vault(UUID, JSONB) TO authenticated;

-- Fecha a sessão (concluída ou com falha)
CREATE OR REPLACE FUNCTION public.backup_restore_finish(p_session UUID, p_ok BOOLEAN, p_details JSONB)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Só o Admin restaura cópia de segurança.' USING ERRCODE = '42501';
    END IF;
    UPDATE public.backup_runs
       SET status = CASE WHEN p_ok THEN 'concluido' ELSE 'falhou' END,
           expires_at = TIMEZONE('utc', NOW()),
           details = COALESCE(details, '{}'::jsonb) || COALESCE(p_details, '{}'::jsonb)
     WHERE id = p_session AND kind = 'restore' AND created_by = auth.uid();
    PERFORM public.backup_audit(CASE WHEN p_ok THEN 'backup_restored' ELSE 'backup_restore_failed' END,
                                CASE WHEN p_ok THEN 'Restaurou uma cópia de segurança' ELSE 'Restauração de cópia de segurança falhou' END,
                                p_details);
END;
$$;
REVOKE ALL ON FUNCTION public.backup_restore_finish(UUID, BOOLEAN, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_restore_finish(UUID, BOOLEAN, JSONB) TO authenticated;
