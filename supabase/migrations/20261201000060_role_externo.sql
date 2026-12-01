-- Perfil "externo" (terceiros): entra no ERP só para acompanhar os projetos em que for incluído.
--  * Módulo Projetos em "Abrir"; todos os outros módulos sem acesso.
--  * Não precisa de cadastro de funcionário e não tem ponto.
--  * O acesso a cada projeto continua sendo dado na equipe do projeto (Leitor, Membro...).
--  * Configurações de e-mail (destinatários dos alertas etc.) deixam de ser lidas por externos.
-- O valor novo do enum não é usado como enum aqui (só como texto), então pode ficar no mesmo arquivo.
-- Rode DEPOIS da 20261201000059. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000060_desfazer_role_externo.sql

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'externo';

-- Padrão do perfil: tudo sem acesso, menos Projetos (Abrir)
INSERT INTO public.role_module_defaults (role, module, level)
SELECT 'externo', m.module, CASE WHEN m.module = 'projects' THEN 1 ELSE 0 END
  FROM (SELECT DISTINCT module FROM public.role_module_defaults) m
ON CONFLICT (role, module) DO UPDATE SET level = EXCLUDED.level;

-- Configurações de e-mail: só para quem é da equipe interna
DROP POLICY IF EXISTS "E-mail: leitura" ON public.email_settings;
CREATE POLICY "E-mail: leitura" ON public.email_settings FOR SELECT TO authenticated
    USING (COALESCE(public.current_user_role()::text, '') <> 'externo');

-- Externo precisa estar ligado a um cadastro de funcionário (é por ele que vira responsável de atividade)
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_externo_employee_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_externo_employee_check
    CHECK (role::text <> 'externo' OR employee_id IS NOT NULL);

-- Externo não usa o ponto: recusa marcações e pedidos feitos por ele (inclusive pelas funções do ponto)
CREATE OR REPLACE FUNCTION public.time_block_externo()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NOT NULL AND COALESCE(public.current_user_role()::text, '') = 'externo' THEN
        RAISE EXCEPTION 'O perfil externo não usa o controle de ponto.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.time_block_externo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_time_punches_block_externo ON public.time_punches;
CREATE TRIGGER trg_time_punches_block_externo BEFORE INSERT OR UPDATE ON public.time_punches
    FOR EACH ROW EXECUTE FUNCTION public.time_block_externo();
DROP TRIGGER IF EXISTS trg_time_requests_block_externo ON public.time_requests;
CREATE TRIGGER trg_time_requests_block_externo BEFORE INSERT OR UPDATE ON public.time_requests
    FOR EACH ROW EXECUTE FUNCTION public.time_block_externo();

-- Externo SÓ VISUALIZA -------------------------------------------------------------------------
-- (a) Nível no projeto limitado a Leitor (1), qualquer que seja o nível gravado na equipe
CREATE OR REPLACE FUNCTION public.project_level(p_project UUID)
RETURNS SMALLINT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_member SMALLINT;
BEGIN
    IF auth.uid() IS NULL OR p_project IS NULL OR public.module_level('projects') < 1 THEN
        RETURN 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project) THEN
        RETURN 0;
    END IF;
    IF public.is_admin() THEN
        RETURN 4;
    END IF;
    SELECT level INTO v_member FROM public.project_members WHERE project_id = p_project AND user_id = auth.uid();
    IF COALESCE(public.current_user_role()::text, '') = 'externo' THEN
        RETURN LEAST(COALESCE(v_member, 0), 1)::SMALLINT;
    END IF;
    IF EXISTS (SELECT 1 FROM public.projects WHERE id = p_project AND created_by = auth.uid()) THEN
        RETURN 4;
    END IF;
    RETURN COALESCE(v_member, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.project_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_level(UUID) TO authenticated;

-- (b) Na equipe do projeto, pessoa externa só entra como Leitor
CREATE OR REPLACE FUNCTION public.project_members_externo_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.level > 1 AND EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.user_id AND role::text = 'externo') THEN
        RAISE EXCEPTION 'Pessoa com perfil externo só pode ser Leitor no projeto.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_members_externo_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_project_members_externo ON public.project_members;
CREATE TRIGGER trg_project_members_externo BEFORE INSERT OR UPDATE ON public.project_members
    FOR EACH ROW EXECUTE FUNCTION public.project_members_externo_guard();
-- Quem já estiver acima de Leitor e for externo volta para Leitor
UPDATE public.project_members m SET level = 1
  FROM public.profiles p
 WHERE p.id = m.user_id AND p.role::text = 'externo' AND m.level > 1;

-- (c) Ajuste de módulo: externo fica no máximo em "Abrir" (1) em Projetos e sem acesso aos demais
CREATE OR REPLACE FUNCTION public.user_module_permissions_externo_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    -- Maior nível permitido ao externo: Projetos = Abrir (1); demais módulos = sem acesso (0)
    v_max SMALLINT := CASE WHEN NEW.module = 'projects' THEN 1 ELSE 0 END;
BEGIN
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.user_id AND role::text = 'externo')
       AND NEW.level > v_max THEN
        RAISE EXCEPTION 'O perfil externo só visualiza os projetos; não pode receber outros acessos.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.user_module_permissions_externo_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_user_module_permissions_externo ON public.user_module_permissions;
CREATE TRIGGER trg_user_module_permissions_externo BEFORE INSERT OR UPDATE ON public.user_module_permissions
    FOR EACH ROW EXECUTE FUNCTION public.user_module_permissions_externo_guard();

-- (d) Trocar alguém para externo apaga os ajustes de módulo e baixa o nível nos projetos
CREATE OR REPLACE FUNCTION public.profiles_externo_cleanup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.role::text = 'externo' AND OLD.role IS DISTINCT FROM NEW.role THEN
        DELETE FROM public.user_module_permissions WHERE user_id = NEW.id;
        UPDATE public.project_members SET level = 1 WHERE user_id = NEW.id AND level > 1;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.profiles_externo_cleanup() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_profiles_externo_cleanup ON public.profiles;
CREATE TRIGGER trg_profiles_externo_cleanup AFTER UPDATE OF role ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.profiles_externo_cleanup();
