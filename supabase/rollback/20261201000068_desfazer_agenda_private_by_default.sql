-- Desfaz a migration 20261201000068: volta as agendas abertas (pela cópia de segurança) e a regra antiga.
-- Os compartilhamentos criados para quem tinha eventos nas agendas abertas continuam (não atrapalham).
DELETE FROM public.app_migration_marks WHERE name = 'agenda_private_by_default';
DROP TRIGGER IF EXISTS trg_agenda_calendars_no_public ON public.agenda_calendars;
DROP FUNCTION IF EXISTS public.agenda_calendars_no_public();

-- Guarda da 043 (dono e pessoal travados; aberta só muda com Agenda › Excluir)
CREATE OR REPLACE FUNCTION public.agenda_calendars_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.owner_id := OLD.owner_id;
    NEW.is_personal := OLD.is_personal;
    IF OLD.is_personal OR (auth.uid() IS NOT NULL AND NOT public.has_module('agenda', 3)) THEN
        NEW.is_public := OLD.is_public;
    END IF;
    IF OLD.is_personal THEN
        NEW.is_public := false;
    END IF;
    NEW.updated_at := TIMEZONE('utc', NOW());
    RETURN NEW;
END;
$$;

UPDATE public.agenda_calendars c SET is_public = true
  FROM public.agenda_public_backup b WHERE b.calendar_id = c.id AND NOT c.is_personal;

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
    IF c.is_personal THEN
        RETURN COALESCE(v_member, 0);
    END IF;
    IF public.is_admin() THEN
        RETURN 3;
    END IF;
    IF c.is_public THEN
        RETURN GREATEST(COALESCE(v_member, 0), LEAST(v_module, 2));
    END IF;
    RETURN COALESCE(v_member, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_calendar_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agenda_calendar_level(UUID) TO authenticated;
