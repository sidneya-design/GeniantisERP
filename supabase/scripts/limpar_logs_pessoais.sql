-- Limpa CPF, endereço, contato de emergência e observações restritas dos logs ANTIGOS.
-- ATENÇÃO: não tem volta. O conteúdo some; continua registrado quem mudou, quando e quais campos.
-- Precisa da 20261202000078_audit_mask_personal.sql (usa a função audit_mask).

-- 1. Antes: quantos logs têm algum desses campos com conteúdo
SELECT count(*) AS logs_com_dados_pessoais
  FROM public.audit_logs a
 WHERE EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(a.details -> 'registro') = 'object' THEN a.details -> 'registro' ELSE '{}'::jsonb END) AS e(k, v)
                WHERE k IN ('cpf', 'address', 'emergency_contact_name', 'emergency_contact_relationship', 'emergency_contact_phone', 'restricted_notes')
                  AND v NOT IN ('null'::jsonb, '"(oculto)"'::jsonb))
    OR EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(a.details -> 'alteracoes') = 'object' THEN a.details -> 'alteracoes' ELSE '{}'::jsonb END) AS e(k, v)
                WHERE k IN ('cpf', 'address', 'emergency_contact_name', 'emergency_contact_relationship', 'emergency_contact_phone', 'restricted_notes')
                  AND (COALESCE(v -> 'de', 'null'::jsonb) NOT IN ('null'::jsonb, '"(oculto)"'::jsonb)
                    OR COALESCE(v -> 'para', 'null'::jsonb) NOT IN ('null'::jsonb, '"(oculto)"'::jsonb)));

-- 2. Limpeza (registros criados/excluídos e alterações)
UPDATE public.audit_logs
   SET details = jsonb_set(details, '{registro}', public.audit_mask(details -> 'registro'))
 WHERE details ? 'registro' AND jsonb_typeof(details -> 'registro') = 'object';

UPDATE public.audit_logs a
   SET details = jsonb_set(a.details, '{alteracoes}', a.details -> 'alteracoes' || (
         SELECT jsonb_object_agg(k, jsonb_build_object(
                  'de',   CASE WHEN v -> 'de'   IN ('null'::jsonb) OR v -> 'de'   IS NULL THEN 'null'::jsonb ELSE to_jsonb('(oculto)'::text) END,
                  'para', CASE WHEN v -> 'para' IN ('null'::jsonb) OR v -> 'para' IS NULL THEN 'null'::jsonb ELSE to_jsonb('(oculto)'::text) END))
           FROM jsonb_each(a.details -> 'alteracoes') AS e(k, v)
          WHERE k = ANY (ARRAY['cpf', 'address', 'emergency_contact_name', 'emergency_contact_relationship',
                               'emergency_contact_phone', 'restricted_notes'])))
 WHERE a.details ? 'alteracoes'
   AND jsonb_typeof(a.details -> 'alteracoes') = 'object'
   AND EXISTS (SELECT 1 FROM jsonb_object_keys(a.details -> 'alteracoes') k
                WHERE k = ANY (ARRAY['cpf', 'address', 'emergency_contact_name', 'emergency_contact_relationship',
                                     'emergency_contact_phone', 'restricted_notes']));

-- 3. Depois: deve dar 0
SELECT count(*) AS ainda_com_conteudo
  FROM public.audit_logs a
 WHERE EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(a.details -> 'registro') = 'object' THEN a.details -> 'registro' ELSE '{}'::jsonb END) AS e(k, v)
                WHERE k IN ('cpf', 'address', 'emergency_contact_name', 'emergency_contact_relationship', 'emergency_contact_phone', 'restricted_notes')
                  AND v NOT IN ('null'::jsonb, '"(oculto)"'::jsonb))
    OR EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(a.details -> 'alteracoes') = 'object' THEN a.details -> 'alteracoes' ELSE '{}'::jsonb END) AS e(k, v)
                WHERE k IN ('cpf', 'address', 'emergency_contact_name', 'emergency_contact_relationship', 'emergency_contact_phone', 'restricted_notes')
                  AND (COALESCE(v -> 'de', 'null'::jsonb) NOT IN ('null'::jsonb, '"(oculto)"'::jsonb)
                    OR COALESCE(v -> 'para', 'null'::jsonb) NOT IN ('null'::jsonb, '"(oculto)"'::jsonb)));
