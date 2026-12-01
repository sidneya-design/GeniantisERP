-- Agenda: por padrão, cada pessoa vê só a própria agenda e as compartilhadas com ela
-- (como no Google Agenda). Vale para todos os perfis.
--  * As agendas que eram abertas passam a ser compartilhadas (quem criou eventos nelas mantém o acesso).
--  * Agenda aberta continua possível, como exceção: só quem tem Agenda › Excluir abre uma agenda,
--    e quem não recebeu compartilhamento só VÊ os eventos dela (para editar, precisa ser compartilhada).
--  * NENHUM dado é apagado: agendas, eventos, convidados, responsáveis e compartilhamentos continuam.
--    As agendas que eram abertas ficam guardadas em agenda_public_backup (para voltar, se precisar).
--  * Quem continua vendo cada evento: o dono da agenda, quem recebeu o compartilhamento, os convidados
--    do evento e o responsável pela atividade.
--  * O Administrador continua vendo as agendas compartilhadas (não as pessoais), para nenhuma ficar
--    sem dono — por exemplo a "Geral", criada pelo sistema. As pessoais seguem privadas até para o Admin.
-- Rode DEPOIS da 20261201000067. Pode ser rodada mais de uma vez.
-- Para desfazer: supabase/rollback/20261201000068_desfazer_agenda_private_by_default.sql

-- 1. Cópia de segurança de quais agendas eram abertas (só o servidor lê) e marca de "já convertido"
CREATE TABLE IF NOT EXISTS public.agenda_public_backup (
    calendar_id UUID PRIMARY KEY REFERENCES public.agenda_calendars(id) ON DELETE CASCADE,
    saved_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);
ALTER TABLE public.agenda_public_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agenda_public_backup FROM anon, authenticated;
CREATE TABLE IF NOT EXISTS public.app_migration_marks (
    name TEXT PRIMARY KEY,
    done_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL
);
ALTER TABLE public.app_migration_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_migration_marks FROM anon, authenticated;

-- 2. Dono e pessoal travados; abrir/fechar a agenda só com Agenda › Excluir (pela tela).
--    Sem usuário logado (esta migration, rotinas do servidor) a mudança é permitida.
CREATE OR REPLACE FUNCTION public.agenda_calendars_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.owner_id := OLD.owner_id;
    NEW.is_personal := OLD.is_personal;
    IF auth.uid() IS NOT NULL AND NOT public.has_module('agenda', 3) THEN
        NEW.is_public := OLD.is_public;
    END IF;
    IF OLD.is_personal THEN
        NEW.is_public := false;
    END IF;
    NEW.updated_at := TIMEZONE('utc', NOW());
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_agenda_calendars_no_public ON public.agenda_calendars;
DROP FUNCTION IF EXISTS public.agenda_calendars_no_public();

-- Conversão das agendas abertas: roda UMA vez só (rodar de novo não fecha agendas abertas depois)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.app_migration_marks WHERE name = 'agenda_private_by_default') THEN
        RETURN;
    END IF;
    INSERT INTO public.agenda_public_backup (calendar_id)
    SELECT id FROM public.agenda_calendars WHERE is_public
    ON CONFLICT (calendar_id) DO NOTHING;
    -- Quem já criou eventos numa agenda aberta não perde o acesso: ela é compartilhada com essa pessoa,
    -- no nível que ela tinha (Editar). Quem só "via" a agenda aberta deixa de ver (é o objetivo).
    -- O aviso automático de compartilhamento precisa de um usuário logado (aqui não há): fica desligado
    -- só durante esta inclusão, e o aviso é gravado logo abaixo com texto próprio.
    ALTER TABLE public.agenda_calendar_members DISABLE TRIGGER trg_agenda_notify_member;
    CREATE TEMP TABLE tmp_agenda_shared ON COMMIT DROP AS
    SELECT DISTINCT c.id AS calendar_id, c.name::TEXT AS calendar_name, e.created_by AS user_id
      FROM public.agenda_calendars c
      JOIN public.agenda_events e ON e.calendar_id = c.id
      JOIN public.profiles p ON p.id = e.created_by AND p.is_active
     WHERE c.is_public AND NOT c.is_personal
       AND e.created_by IS NOT NULL AND e.created_by IS DISTINCT FROM c.owner_id
       AND NOT EXISTS (SELECT 1 FROM public.agenda_calendar_members m WHERE m.calendar_id = c.id AND m.user_id = e.created_by);
    INSERT INTO public.agenda_calendar_members (calendar_id, user_id, level, added_by)
    SELECT calendar_id, user_id, 2::SMALLINT, NULL::UUID FROM tmp_agenda_shared
    ON CONFLICT (calendar_id, user_id) DO NOTHING;
    ALTER TABLE public.agenda_calendar_members ENABLE TRIGGER trg_agenda_notify_member;
    -- Aviso no sino (sem e-mail) para quem passou a ter a agenda compartilhada
    INSERT INTO public.notifications (user_id, actor_id, kind, title, body, link, email_status)
    SELECT user_id, NULL, 'agenda_share',
           LEFT('A agenda "' || calendar_name || '" agora é compartilhada com você', 300),
           'Ela deixou de ser aberta para todos. Você continua podendo editar os eventos.',
           '/agenda', 'nao_envia'
      FROM tmp_agenda_shared;
    UPDATE public.agenda_calendars SET is_public = false WHERE is_public;
    INSERT INTO public.app_migration_marks (name) VALUES ('agenda_private_by_default');
END $$;

-- 3. Nível de acesso: agenda aberta dá só VER para quem não recebeu compartilhamento
CREATE OR REPLACE FUNCTION public.agenda_calendar_level(p_calendar UUID)
RETURNS SMALLINT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    c public.agenda_calendars;
    v_member SMALLINT;
    v_module SMALLINT := public.module_level('agenda');
BEGIN
    IF auth.uid() IS NULL OR v_module < 1 THEN
        RETURN 0;
    END IF;
    SELECT * INTO c FROM public.agenda_calendars WHERE id = p_calendar;
    IF NOT FOUND THEN
        RETURN 0;
    END IF;
    IF c.owner_id = auth.uid() THEN
        RETURN 3;
    END IF;
    SELECT level INTO v_member FROM public.agenda_calendar_members WHERE calendar_id = p_calendar AND user_id = auth.uid();
    -- Agenda pessoal de outra pessoa: só com compartilhamento (nem o Admin vê)
    IF c.is_personal THEN
        RETURN COALESCE(v_member, 0);
    END IF;
    -- Agenda compartilhada: o Admin administra (evita agenda sem dono)
    IF public.is_admin() THEN
        RETURN 3;
    END IF;
    -- Agenda aberta (exceção, marcada como "Aberta para todos"): os demais só veem
    IF c.is_public THEN
        RETURN GREATEST(COALESCE(v_member, 0), 1)::SMALLINT;
    END IF;
    RETURN COALESCE(v_member, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_calendar_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agenda_calendar_level(UUID) TO authenticated;
