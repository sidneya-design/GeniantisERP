-- Desfaz a migration 20261201000066 (não devolve o perfil antigo de quem foi trocado para externo).
DROP TRIGGER IF EXISTS trg_profiles_third_party_role_guard ON public.profiles;
DROP FUNCTION IF EXISTS public.profiles_third_party_role_guard();
DROP TRIGGER IF EXISTS trg_employees_third_party_profile_sync ON public.employees;
DROP FUNCTION IF EXISTS public.employees_third_party_profile_sync();
