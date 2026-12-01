-- Meu Ponto vira um módulo próprio, DESLIGADO por padrão: só aparece para quem o Admin liberar
-- em Usuários › Módulos (o ponto só começa a ser usado no meio do ano que vem).
--  * my_timesheet: 0 = não bate ponto (padrão de todos os perfis); 1 = bate ponto, vê espelho e banco
--    de horas e pede ajustes, folgas e férias.
--  * O banco recusa a própria marcação e o próprio pedido de ponto de quem não tem o módulo liberado.
--    O RH continua lançando e ajustando o ponto dos outros pelo Controle de Ponto, como hoje.
--  * Externos continuam sem ponto (a trava da 060 segue valendo).
-- Rode DEPOIS da 20261201000068. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000069_desfazer_my_timesheet_module.sql

INSERT INTO public.role_module_defaults (role, module, level)
SELECT r.role, 'my_timesheet', 0
  FROM (SELECT DISTINCT role FROM public.role_module_defaults) r
ON CONFLICT (role, module) DO UPDATE SET level = 0;

CREATE OR REPLACE FUNCTION public.time_block_externo()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;
    IF COALESCE(public.current_user_role()::text, '') = 'externo' THEN
        RAISE EXCEPTION 'O perfil externo não usa o controle de ponto.';
    END IF;
    -- O próprio ponto só com o módulo Meu Ponto liberado (o Admin sempre pode)
    IF NEW.employee_id = public.my_employee_id() AND public.module_level('my_timesheet') < 1 THEN
        RAISE EXCEPTION 'O Meu Ponto ainda não foi liberado para você.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.time_block_externo() FROM PUBLIC, anon, authenticated;
