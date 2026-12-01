-- Terceiros: o cadastro marcado como Terceiro só pode ter usuário com o perfil Projetos (externo).
--  * Criar ou alterar um usuário ligado a um terceiro com outro perfil é recusado pelo banco.
--  * Marcar um cadastro como Terceiro passa o usuário ligado para externo na hora
--    (reduz o acesso; os ajustes de módulo somem e o nível nos projetos volta a Leitor).
--  * Administrador fica de fora da troca automática (evita perder o último Admin); continua recusado
--    criar ou trocar um terceiro para Admin.
-- Rode DEPOIS da 20261201000065. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000066_desfazer_third_party_role_lock.sql

CREATE OR REPLACE FUNCTION public.profiles_third_party_role_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.employee_id IS NULL OR NEW.role::text = 'externo' THEN
        RETURN NEW;
    END IF;
    IF EXISTS (SELECT 1 FROM public.employees WHERE id = NEW.employee_id AND is_third_party) THEN
        RAISE EXCEPTION 'Este cadastro é de terceiro: o usuário só pode ter o perfil Projetos (externo).';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.profiles_third_party_role_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_profiles_third_party_role_guard ON public.profiles;
CREATE TRIGGER trg_profiles_third_party_role_guard BEFORE INSERT OR UPDATE OF role, employee_id ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.profiles_third_party_role_guard();

CREATE OR REPLACE FUNCTION public.employees_third_party_profile_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.is_third_party AND (TG_OP = 'INSERT' OR NOT OLD.is_third_party) THEN
        UPDATE public.profiles SET role = 'externo'
         WHERE employee_id = NEW.id AND role::text NOT IN ('externo', 'admin');
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.employees_third_party_profile_sync() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_employees_third_party_profile_sync ON public.employees;
CREATE TRIGGER trg_employees_third_party_profile_sync AFTER INSERT OR UPDATE OF is_third_party ON public.employees
    FOR EACH ROW EXECUTE FUNCTION public.employees_third_party_profile_sync();

-- Corrige quem já está errado hoje: usuário ligado a terceiro com outro perfil (exceto Admin) vira externo
UPDATE public.profiles p SET role = 'externo'
  FROM public.employees e
 WHERE e.id = p.employee_id AND e.is_third_party AND p.role::text NOT IN ('externo', 'admin');
