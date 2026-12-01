-- Desfaz a migration 20261201000060 (perfil externo).
-- O valor 'externo' continua no enum (o Postgres não remove valores de enum), mas sem uso.
-- Antes, troque o perfil de quem estiver como externo, senão essas pessoas ficam sem regras de módulo.
DELETE FROM public.role_module_defaults WHERE role = 'externo';

DROP POLICY IF EXISTS "E-mail: leitura" ON public.email_settings;
CREATE POLICY "E-mail: leitura" ON public.email_settings FOR SELECT TO authenticated USING (true);

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_externo_employee_check;
DROP TRIGGER IF EXISTS trg_time_punches_block_externo ON public.time_punches;
DROP TRIGGER IF EXISTS trg_time_requests_block_externo ON public.time_requests;
DROP FUNCTION IF EXISTS public.time_block_externo();

DROP TRIGGER IF EXISTS trg_project_members_externo ON public.project_members;
DROP FUNCTION IF EXISTS public.project_members_externo_guard();
DROP TRIGGER IF EXISTS trg_user_module_permissions_externo ON public.user_module_permissions;
DROP FUNCTION IF EXISTS public.user_module_permissions_externo_guard();
DROP TRIGGER IF EXISTS trg_profiles_externo_cleanup ON public.profiles;
DROP FUNCTION IF EXISTS public.profiles_externo_cleanup();
-- project_level: para voltar à versão anterior, rode de novo a 20261130000056_projects_explicit_access.sql
