-- Desfaz a migration 20261201000069 (Meu Ponto volta a aparecer para quem tem cadastro de funcionário).
DELETE FROM public.user_module_permissions WHERE module = 'my_timesheet';
DELETE FROM public.role_module_defaults WHERE module = 'my_timesheet';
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
