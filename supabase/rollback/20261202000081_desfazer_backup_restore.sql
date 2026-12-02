-- Desfaz a 20261202000081_backup_restore.sql (tira a cópia de segurança do ERP).
-- Os arquivos já baixados continuam valendo, mas o ERP deixa de criar e restaurar.
DROP FUNCTION IF EXISTS public.backup_restore_finish(UUID, BOOLEAN, JSONB);
DROP FUNCTION IF EXISTS public.backup_restore_vault(UUID, JSONB);
DROP FUNCTION IF EXISTS public.backup_restore_table(UUID, TEXT, JSONB, BOOLEAN, BOOLEAN);
DROP FUNCTION IF EXISTS public.backup_restore_start(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.backup_register(JSONB);
DROP FUNCTION IF EXISTS public.backup_storage_list();
DROP FUNCTION IF EXISTS public.backup_export_vault();
DROP FUNCTION IF EXISTS public.backup_export_table(TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.backup_check_table(TEXT);
DROP FUNCTION IF EXISTS public.backup_tables();
DROP FUNCTION IF EXISTS public.backup_audit(TEXT, TEXT, JSONB);
DROP TABLE IF EXISTS public.backup_runs;
