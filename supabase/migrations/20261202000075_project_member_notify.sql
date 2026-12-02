-- Projetos: avisa a pessoa quando ela entra na equipe de um projeto ou muda de nível.
--  * Aviso no sino e por e-mail (o e-mail segue a preferência "Avisos por e-mail" do perfil).
--  * Ninguém recebe aviso da própria ação (ex.: quem cria o projeto e vira Gerente).
--  * Mudança para o mesmo nível (ex.: importação que regrava quem já é Membro) não avisa.
--  * Sair da equipe não avisa.
-- Rode depois da 20261201000074_projects_realtime.sql. Pode ser rodada mais de uma vez.

CREATE OR REPLACE FUNCTION public.project_notify_member()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_project TEXT;
    v_level TEXT := CASE NEW.level WHEN 1 THEN 'Leitor' WHEN 2 THEN 'Membro' WHEN 3 THEN 'Editor' ELSE 'Gerente' END;
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.level = NEW.level THEN
        RETURN NEW;
    END IF;
    SELECT name INTO v_project FROM public.projects WHERE id = NEW.project_id;
    PERFORM public.notify_user(
        NEW.user_id, 'project_member',
        CASE WHEN TG_OP = 'INSERT'
             THEN public.actor_name() || ' adicionou você à equipe do projeto "' || COALESCE(v_project, '') || '"'
             ELSE public.actor_name() || ' mudou seu nível no projeto "' || COALESCE(v_project, '') || '"' END,
        'Seu nível: ' || v_level || '.',
        '/projetos/' || NEW.project_id::TEXT
    );
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_notify_member() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_project_notify_member ON public.project_members;
CREATE TRIGGER trg_project_notify_member AFTER INSERT OR UPDATE OF level ON public.project_members
    FOR EACH ROW EXECUTE FUNCTION public.project_notify_member();
