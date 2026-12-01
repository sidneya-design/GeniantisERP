-- Projetos: correções das travas.
--  1. project_immutable_guard (058) lia NEW.created_by em tabelas que não têm essa coluna
--     (fases, equipes, dependências): o PL/pgSQL avalia os dois lados do AND e dava erro ao alterar.
--     Agora cada tabela confere só os campos que tem.
--  2. project_is_assignable (057) é recriada aqui, para quem não chegou a rodar a 057
--     (é usada pela trava do responsável de equipe e dos responsáveis de atividade).
-- Rode DEPOIS da 20261201000064. Pode ser rodada mais de uma vez.

CREATE OR REPLACE FUNCTION public.project_immutable_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_TABLE_NAME = 'projects' THEN
        IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
            RAISE EXCEPTION 'Não é permitido alterar quem criou o projeto.';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
        RAISE EXCEPTION 'Não é permitido mover o registro para outro projeto.';
    END IF;
    IF TG_TABLE_NAME = 'project_weekly_items' THEN
        IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
            RAISE EXCEPTION 'Não é permitido alterar quem criou a atividade.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_immutable_guard() FROM PUBLIC, anon, authenticated;

-- Quem pode ser responsável: está na equipe do projeto como Membro ou acima (pelo usuário ligado ao funcionário)
CREATE OR REPLACE FUNCTION public.project_is_assignable(p_project UUID, p_employee UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.project_members m
          JOIN public.profiles p ON p.id = m.user_id
         WHERE m.project_id = p_project AND p.employee_id = p_employee AND m.level >= 2
    );
$$;
REVOKE ALL ON FUNCTION public.project_is_assignable(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_is_assignable(UUID, UUID) TO authenticated;
