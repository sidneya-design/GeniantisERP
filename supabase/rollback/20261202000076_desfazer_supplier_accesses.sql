-- Desfaz a 20261202000076_supplier_accesses.sql.
-- ATENÇÃO: apaga todos os acessos cadastrados e as senhas deles no Vault.
DELETE FROM public.supplier_accesses;  -- o gatilho apaga as senhas do Vault
DROP FUNCTION IF EXISTS public.supplier_access_delete(UUID);
DROP FUNCTION IF EXISTS public.supplier_access_reveal(UUID, TEXT);
DROP FUNCTION IF EXISTS public.supplier_access_save(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
DROP TABLE IF EXISTS public.supplier_accesses;
DROP FUNCTION IF EXISTS public.supplier_access_drop_secret();
DELETE FROM public.user_module_permissions WHERE module = 'supplier_passwords';
DELETE FROM public.role_module_defaults WHERE module = 'supplier_passwords';
UPDATE public.role_module_defaults SET level = 0 WHERE role = 'rh' AND module = 'suppliers' AND level = 1;
