-- Projetos: só o Gerente do projeto define o responsável pela equipe.
--  * O responsável pela equipe decide quem recebe os alertas de prazo: é decisão de gestão.
--  * Editor (interno ou terceiro) continua criando e editando atividades, mas não troca o responsável.
--  * Rotinas do servidor (sem usuário logado) não são afetadas.
-- Rode DEPOIS da 20261201000066. Pode ser rodada mais de uma vez.
-- Para desfazer: rode de novo a 20261201000063 (volta a trava anterior, em que Editor também troca).

CREATE OR REPLACE FUNCTION public.project_team_leader_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_changed BOOLEAN;
BEGIN
    v_changed := CASE WHEN TG_OP = 'INSERT' THEN NEW.leader_employee_id IS NOT NULL
                      ELSE NEW.leader_employee_id IS DISTINCT FROM OLD.leader_employee_id END;
    IF NOT v_changed THEN
        RETURN NEW;
    END IF;
    IF auth.uid() IS NOT NULL AND public.project_level(NEW.project_id) < 4 THEN
        RAISE EXCEPTION 'Só o Gerente do projeto define o responsável pela equipe.';
    END IF;
    IF NEW.leader_employee_id IS NOT NULL AND NOT public.project_is_assignable(NEW.project_id, NEW.leader_employee_id) THEN
        RAISE EXCEPTION 'O responsável pela equipe precisa estar na equipe do projeto (Membro ou acima).';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.project_team_leader_guard() FROM PUBLIC, anon, authenticated;
