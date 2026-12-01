-- Desfaz a migration 20261201000071 (apaga a lista de integrantes das equipes).
-- Antes, rode de novo a 20261201000070 (alertas sem os integrantes), senão a função de alertas quebra.
DROP TABLE IF EXISTS public.project_team_members;
DROP FUNCTION IF EXISTS public.project_team_member_guard();
DROP FUNCTION IF EXISTS public.project_team_level(UUID);
