-- Logs sem dados pessoais sensíveis (LGPD: minimização).
--  * O histórico de alterações (audit_row_change) passa a gravar "(oculto)" no lugar de:
--    CPF, endereço, contato de emergência (nome, parentesco, telefone) e observações restritas.
--    Continua registrando QUEM mudou, QUANDO e QUAIS campos mudaram — só não guarda o conteúdo.
--  * Vale para os registros novos. Os logs antigos são limpos à parte (scripts/limpar_logs_pessoais.sql),
--    porque essa limpeza não tem volta.
--  * Não muda nada para a tela; é seguro rodar a qualquer momento.
-- Rode depois da 20261202000077_agenda_people.sql. Pode ser rodada mais de uma vez.

-- Troca o valor dos campos sensíveis por "(oculto)" (mantém null como null)
CREATE OR REPLACE FUNCTION public.audit_mask(p_row JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
    SELECT CASE WHEN p_row IS NULL OR jsonb_typeof(p_row) <> 'object' THEN p_row ELSE
        p_row || COALESCE((
            SELECT jsonb_object_agg(k, to_jsonb('(oculto)'::TEXT))
              FROM jsonb_each(p_row) AS e(k, v)
             WHERE k = ANY (ARRAY['cpf', 'address', 'emergency_contact_name', 'emergency_contact_relationship',
                                  'emergency_contact_phone', 'restricted_notes'])
               AND v <> 'null'::jsonb
        ), '{}'::jsonb)
    END;
$$;
REVOKE ALL ON FUNCTION public.audit_mask(JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.audit_row_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_email TEXT;
    v_name TEXT;
    v_old JSONB;
    v_new JSONB;
    v_row JSONB;
    v_changes JSONB := '{}'::jsonb;
    v_key TEXT;
    v_ignored TEXT[] := ARRAY['created_at', 'updated_at'];
    v_action TEXT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        v_new := to_jsonb(NEW); v_row := v_new; v_action := 'create';
    ELSIF TG_OP = 'UPDATE' THEN
        v_old := to_jsonb(OLD); v_new := to_jsonb(NEW); v_row := v_new; v_action := 'update';
        FOR v_key IN SELECT jsonb_object_keys(v_new) LOOP
            IF NOT (v_key = ANY (v_ignored)) AND (v_old -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
                v_changes := v_changes || jsonb_build_object(
                    v_key, jsonb_build_object('de', v_old -> v_key, 'para', v_new -> v_key));
            END IF;
        END LOOP;
        -- Alteração sem mudança real (só updated_at): não registra
        IF v_changes = '{}'::jsonb THEN
            RETURN NEW;
        END IF;
        -- Campo sensível alterado: registra que mudou, sem o conteúdo
        FOR v_key IN SELECT jsonb_object_keys(v_changes) LOOP
            IF v_key = ANY (ARRAY['cpf', 'address', 'emergency_contact_name', 'emergency_contact_relationship',
                                  'emergency_contact_phone', 'restricted_notes']) THEN
                v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object(
                    'de', CASE WHEN v_old -> v_key = 'null'::jsonb THEN 'null'::jsonb ELSE to_jsonb('(oculto)'::TEXT) END,
                    'para', CASE WHEN v_new -> v_key = 'null'::jsonb THEN 'null'::jsonb ELSE to_jsonb('(oculto)'::TEXT) END));
            END IF;
        END LOOP;
    ELSE
        v_old := to_jsonb(OLD); v_row := v_old; v_action := 'delete';
    END IF;

    IF v_uid IS NOT NULL THEN
        SELECT p.email, p.full_name INTO v_email, v_name FROM public.profiles p WHERE p.id = v_uid;
    END IF;

    INSERT INTO public.audit_logs (user_id, user_email, user_name, action, entity, entity_id, summary, details)
    VALUES (
        v_uid,
        COALESCE(v_email, CASE WHEN v_uid IS NULL THEN 'sistema' END),
        v_name,
        v_action,
        TG_TABLE_NAME,
        v_row ->> 'id',
        LEFT(COALESCE(
            v_row ->> 'service_name',
            v_row ->> 'domain',
            v_row ->> 'full_name',
            v_row ->> 'patrimony',
            v_row ->> 'name',
            v_row ->> 'email',
            v_row ->> 'issue',
            v_row ->> 'id'
        ), 200),
        CASE v_action
            WHEN 'update' THEN jsonb_build_object('alteracoes', v_changes)
            WHEN 'create' THEN jsonb_build_object('registro', public.audit_mask(v_new - v_ignored))
            ELSE jsonb_build_object('registro', public.audit_mask(v_old - v_ignored))
        END
    );

    RETURN COALESCE(NEW, OLD);
END;
$$;
