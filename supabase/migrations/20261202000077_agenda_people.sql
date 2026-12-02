-- Agenda: lista de funcionários para escolher o responsável, só com id e nome.
--  * Antes a Agenda lia a tabela employees inteira (telefone, e-mail, nascimento, admissão...)
--    pela regra "Agenda: leitura de funcionários", liberada para quem tem Agenda › Editar.
--  * Esta migration só CRIA a função nova (não quebra a versão que está no ar).
--    A regra antiga é removida na 20261202000080_security_lockdown.sql, que roda junto com o envio.
-- Rode depois da 20261202000076_supplier_accesses.sql. Pode ser rodada mais de uma vez.

CREATE OR REPLACE FUNCTION public.agenda_people()
RETURNS TABLE (id UUID, full_name TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT e.id, e.full_name::TEXT
      FROM public.employees e
     WHERE e.status <> 'desligado'
       AND public.has_module('agenda', 2)
     ORDER BY e.full_name;
$$;
REVOKE ALL ON FUNCTION public.agenda_people() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agenda_people() TO authenticated;
