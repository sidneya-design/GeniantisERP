-- Projetos: cada pessoa só vê os projetos em que foi liberada (equipe do projeto).
-- Antes, ser responsável por uma tarefa/atividade dava acesso de Participante, e o nível
-- "Administrar" do módulo via todos os projetos. Agora o acesso vem só de:
--   * ser Admin do ERP (vê e gerencia todos, para poder administrar);
--   * ter criado o projeto (Gerenciar);
--   * estar na equipe do projeto, com o nível escolhido ali (Ver, Participante, Editar, Gerenciar).
-- O módulo Projetos (Usuários › Módulos) só abre a tela; Editar/Excluir no módulo = pode criar projetos.
-- Rode DEPOIS da 20261130000055_projects.sql. Pode ser rodada mais de uma vez.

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
    IF EXISTS (SELECT 1 FROM public.projects WHERE id = p_project AND created_by = auth.uid()) THEN
        RETURN 4;
    END IF;
    SELECT level INTO v_member FROM public.project_members WHERE project_id = p_project AND user_id = auth.uid();
    RETURN COALESCE(v_member, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.project_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_level(UUID) TO authenticated;
