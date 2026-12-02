-- Desfaz a 20261202000078_audit_mask_personal.sql: volta a gravar o conteúdo completo nos logs.
-- (Não devolve o que a limpeza dos logs antigos apagou.)
-- Para desfazer, rode de novo a definição de public.audit_row_change() da
-- 20261112000005_domains.sql (linhas 135–202) e depois:
DROP FUNCTION IF EXISTS public.audit_mask(JSONB);
