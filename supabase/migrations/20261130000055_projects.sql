-- Projetos (como no MS Project): cronograma com tarefas em níveis (EAP), marcos, dependências,
-- fases e equipes; e as atividades semanais de cada pessoa, que podem ser ligadas a uma tarefa.
--
-- Acesso em dois níveis:
--  * Módulo "projects" (Usuários › Módulos): Ver = entra nos projetos de que participa;
--    Editar = também cria projetos; Excluir = administra todos os projetos.
--  * Dentro de cada projeto (aba Equipe):
--      1 Ver          — só consulta
--      2 Participante — lança e atualiza as próprias atividades semanais e o % das tarefas em que é responsável
--      3 Editar       — mexe no cronograma inteiro e em todas as atividades
--      4 Gerenciar    — também equipe, fases, equipes, configurações e exclusão do projeto
--    (A 20261130000056 tira os acessos automáticos: só vê o projeto quem está na equipe dele.)
-- Pode ser rodada mais de uma vez.

-- 1. Projetos
CREATE TABLE IF NOT EXISTS public.projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL CHECK (length(trim(name)) > 0),
    code VARCHAR(30),
    description TEXT,
    color VARCHAR(20) NOT NULL DEFAULT 'azul',
    status VARCHAR(12) NOT NULL DEFAULT 'ativo'
        CHECK (status IN ('planejamento', 'ativo', 'pausado', 'concluido', 'cancelado')),
    start_date DATE,
    end_date DATE,
    -- Áreas de trabalho das atividades semanais (lista editável)
    work_areas TEXT[] NOT NULL DEFAULT ARRAY['Outro']::TEXT[],
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS public.project_members (
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 4),
    added_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON public.project_members (user_id);

-- Fases (Preparação, Planejamento, Formação...) — colorem as barras do Gantt
CREATE TABLE IF NOT EXISTS public.project_phases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL CHECK (length(trim(name)) > 0),
    color VARCHAR(20) NOT NULL DEFAULT 'azul',
    position INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_phases_name ON public.project_phases (project_id, lower(trim(name)));

-- Equipes responsáveis (Equipe Matemática, Equipe da SEDUC-SP...), que não são pessoas do ERP
CREATE TABLE IF NOT EXISTS public.project_teams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_teams_name ON public.project_teams (project_id, lower(trim(name)));

-- 2. Cronograma
CREATE TABLE IF NOT EXISTS public.project_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    -- Tarefa-resumo (pai); a ordem entre irmãs é sort_order
    parent_id UUID REFERENCES public.project_tasks(id) ON DELETE CASCADE,
    sort_order DOUBLE PRECISION NOT NULL DEFAULT 0,
    name VARCHAR(300) NOT NULL CHECK (length(trim(name)) > 0),
    phase_id UUID REFERENCES public.project_phases(id) ON DELETE SET NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    is_milestone BOOLEAN NOT NULL DEFAULT false,
    progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    priority VARCHAR(5) CHECK (priority IN ('alta', 'media', 'baixa')),
    notes TEXT,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    CHECK (end_date >= start_date),
    CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_project_tasks_project ON public.project_tasks (project_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_project_tasks_parent ON public.project_tasks (parent_id);

CREATE TABLE IF NOT EXISTS public.project_task_assignees (
    task_id UUID NOT NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, employee_id)
);
CREATE INDEX IF NOT EXISTS idx_project_task_assignees_employee ON public.project_task_assignees (employee_id);

CREATE TABLE IF NOT EXISTS public.project_task_teams (
    task_id UUID NOT NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.project_teams(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, team_id)
);

-- Dependências término-início (a sucessora começa depois que a predecessora termina + folga)
CREATE TABLE IF NOT EXISTS public.project_task_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    predecessor_id UUID NOT NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
    successor_id UUID NOT NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
    lag_days INTEGER NOT NULL DEFAULT 0,
    UNIQUE (predecessor_id, successor_id),
    CHECK (predecessor_id <> successor_id)
);
CREATE INDEX IF NOT EXISTS idx_project_task_links_project ON public.project_task_links (project_id);

-- 3. Atividades semanais
CREATE TABLE IF NOT EXISTS public.project_weekly_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    task_id UUID REFERENCES public.project_tasks(id) ON DELETE SET NULL,
    title VARCHAR(300) NOT NULL CHECK (length(trim(title)) > 0),
    area VARCHAR(80),
    priority VARCHAR(5) CHECK (priority IN ('alta', 'media', 'baixa')),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    notes TEXT,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()) NOT NULL,
    CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_project_weekly_project ON public.project_weekly_items (project_id, start_date);

CREATE TABLE IF NOT EXISTS public.project_weekly_assignees (
    item_id UUID NOT NULL REFERENCES public.project_weekly_items(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    PRIMARY KEY (item_id, employee_id)
);
CREATE INDEX IF NOT EXISTS idx_project_weekly_assignees_employee ON public.project_weekly_assignees (employee_id);

-- 4. Datas de alteração e auditoria
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['projects', 'project_tasks', 'project_weekly_items'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I
                        FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()', t, t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['projects', 'project_members', 'project_tasks'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%s ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER trg_audit_%s AFTER INSERT OR UPDATE OR DELETE ON public.%I
                        FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()', t, t);
    END LOOP;
END $$;

-- A tarefa-pai, a fase e as dependências precisam ser do mesmo projeto
CREATE OR REPLACE FUNCTION public.project_tasks_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.parent_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.project_tasks WHERE id = NEW.parent_id AND project_id = NEW.project_id) THEN
            RAISE EXCEPTION 'A tarefa-resumo precisa ser do mesmo projeto.';
        END IF;
        -- Evita ciclo (a tarefa virar filha de uma descendente dela)
        IF TG_OP = 'UPDATE' AND EXISTS (
            WITH RECURSIVE up AS (
                SELECT id, parent_id FROM public.project_tasks WHERE id = NEW.parent_id
                UNION ALL
                SELECT t.id, t.parent_id FROM public.project_tasks t JOIN up ON t.id = up.parent_id
            )
            SELECT 1 FROM up WHERE id = NEW.id
        ) THEN
            RAISE EXCEPTION 'Uma tarefa não pode ficar dentro dela mesma.';
        END IF;
    END IF;
    IF NEW.phase_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.project_phases WHERE id = NEW.phase_id AND project_id = NEW.project_id) THEN
        RAISE EXCEPTION 'A fase precisa ser do mesmo projeto.';
    END IF;
    IF NEW.is_milestone THEN
        NEW.end_date := NEW.start_date;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_project_tasks_guard ON public.project_tasks;
CREATE TRIGGER trg_project_tasks_guard BEFORE INSERT OR UPDATE ON public.project_tasks
    FOR EACH ROW EXECUTE FUNCTION public.project_tasks_guard();

CREATE OR REPLACE FUNCTION public.project_links_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF (SELECT count(*) FROM public.project_tasks WHERE id IN (NEW.predecessor_id, NEW.successor_id) AND project_id = NEW.project_id) <> 2 THEN
        RAISE EXCEPTION 'As duas tarefas da dependência precisam ser do mesmo projeto.';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_project_links_guard ON public.project_task_links;
CREATE TRIGGER trg_project_links_guard BEFORE INSERT OR UPDATE ON public.project_task_links
    FOR EACH ROW EXECUTE FUNCTION public.project_links_guard();

CREATE OR REPLACE FUNCTION public.project_weekly_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.task_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.project_tasks WHERE id = NEW.task_id AND project_id = NEW.project_id) THEN
        RAISE EXCEPTION 'A tarefa do cronograma precisa ser do mesmo projeto.';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_project_weekly_guard ON public.project_weekly_items;
CREATE TRIGGER trg_project_weekly_guard BEFORE INSERT OR UPDATE ON public.project_weekly_items
    FOR EACH ROW EXECUTE FUNCTION public.project_weekly_guard();

-- 5. Padrão por perfil (o Funcionário entra nos projetos de que participa)
INSERT INTO public.role_module_defaults (role, module, level) VALUES
    ('admin', 'projects', 3),
    ('adm', 'projects', 2),
    ('ti', 'projects', 2),
    ('rh', 'projects', 2),
    ('financeiro', 'projects', 0),
    ('consulta', 'projects', 0),
    ('funcionario', 'projects', 1)
ON CONFLICT (role, module) DO NOTHING;

-- 6. Nível da pessoa logada num projeto (0 = sem acesso)
CREATE OR REPLACE FUNCTION public.project_level(p_project UUID)
RETURNS SMALLINT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_module SMALLINT := public.module_level('projects');
    v_member SMALLINT;
    v_emp UUID;
BEGIN
    IF auth.uid() IS NULL OR v_module < 1 OR p_project IS NULL THEN
        RETURN 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project) THEN
        RETURN 0;
    END IF;
    IF v_module >= 3 THEN
        RETURN 4;
    END IF;
    IF EXISTS (SELECT 1 FROM public.projects WHERE id = p_project AND created_by = auth.uid()) THEN
        RETURN 4;
    END IF;
    SELECT level INTO v_member FROM public.project_members WHERE project_id = p_project AND user_id = auth.uid();
    IF COALESCE(v_member, 0) >= 2 THEN
        RETURN v_member;
    END IF;
    v_emp := public.my_employee_id();
    IF v_emp IS NOT NULL AND (
        EXISTS (SELECT 1 FROM public.project_task_assignees a JOIN public.project_tasks t ON t.id = a.task_id
                 WHERE t.project_id = p_project AND a.employee_id = v_emp)
        OR EXISTS (SELECT 1 FROM public.project_weekly_assignees a JOIN public.project_weekly_items w ON w.id = a.item_id
                    WHERE w.project_id = p_project AND a.employee_id = v_emp)
    ) THEN
        RETURN 2;
    END IF;
    RETURN COALESCE(v_member, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.project_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_level(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.project_task_level(p_task UUID)
RETURNS SMALLINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT public.project_level(t.project_id) FROM public.project_tasks t WHERE t.id = p_task), 0)::SMALLINT;
$$;
REVOKE ALL ON FUNCTION public.project_task_level(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_task_level(UUID) TO authenticated;

-- Pode alterar a atividade semanal: Editar no projeto, ou Participante que a criou ou é responsável por ela
CREATE OR REPLACE FUNCTION public.project_weekly_can_edit(p_item UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    w public.project_weekly_items;
    v_level SMALLINT;
BEGIN
    SELECT * INTO w FROM public.project_weekly_items WHERE id = p_item;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    v_level := public.project_level(w.project_id);
    IF v_level >= 3 THEN
        RETURN true;
    END IF;
    IF v_level < 2 THEN
        RETURN false;
    END IF;
    RETURN w.created_by = auth.uid()
        OR EXISTS (SELECT 1 FROM public.project_weekly_assignees WHERE item_id = p_item AND employee_id = public.my_employee_id());
END;
$$;
REVOKE ALL ON FUNCTION public.project_weekly_can_edit(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_weekly_can_edit(UUID) TO authenticated;

-- 7. Regras de acesso
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_phases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_task_assignees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_task_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_task_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_weekly_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_weekly_assignees ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT tablename, policyname FROM pg_policies
        WHERE schemaname = 'public' AND tablename = ANY (ARRAY['projects', 'project_members', 'project_phases', 'project_teams',
            'project_tasks', 'project_task_assignees', 'project_task_teams', 'project_task_links',
            'project_weekly_items', 'project_weekly_assignees'])
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, r.tablename);
    END LOOP;
END $$;

-- Projetos: criação pela função project_create (que já coloca quem criou como Gerenciar)
CREATE POLICY "Projetos: leitura" ON public.projects FOR SELECT TO authenticated
    USING (public.project_level(id) >= 1);
CREATE POLICY "Projetos: alteração" ON public.projects FOR UPDATE TO authenticated
    USING (public.project_level(id) >= 4) WITH CHECK (public.project_level(id) >= 4);
CREATE POLICY "Projetos: exclusão" ON public.projects FOR DELETE TO authenticated
    USING (public.project_level(id) >= 4);

-- Equipe: lida pela função project_members_list; alterada por quem gerencia
CREATE POLICY "Equipe: leitura" ON public.project_members FOR SELECT TO authenticated
    USING (public.project_level(project_id) >= 1);
CREATE POLICY "Equipe: inclusão" ON public.project_members FOR INSERT TO authenticated
    WITH CHECK (public.project_level(project_id) >= 4);
CREATE POLICY "Equipe: alteração" ON public.project_members FOR UPDATE TO authenticated
    USING (public.project_level(project_id) >= 4) WITH CHECK (public.project_level(project_id) >= 4);
CREATE POLICY "Equipe: exclusão" ON public.project_members FOR DELETE TO authenticated
    USING (public.project_level(project_id) >= 4);

-- Fases, equipes, tarefas e dependências: leitura no projeto; alteração com Editar
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['project_phases', 'project_teams', 'project_tasks', 'project_task_links'] LOOP
        EXECUTE format('CREATE POLICY "Projeto: leitura" ON public.%I FOR SELECT TO authenticated
                        USING (public.project_level(project_id) >= 1)', t);
        EXECUTE format('CREATE POLICY "Projeto: inclusão" ON public.%I FOR INSERT TO authenticated
                        WITH CHECK (public.project_level(project_id) >= 3)', t);
        EXECUTE format('CREATE POLICY "Projeto: alteração" ON public.%I FOR UPDATE TO authenticated
                        USING (public.project_level(project_id) >= 3) WITH CHECK (public.project_level(project_id) >= 3)', t);
        EXECUTE format('CREATE POLICY "Projeto: exclusão" ON public.%I FOR DELETE TO authenticated
                        USING (public.project_level(project_id) >= 3)', t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['project_task_assignees', 'project_task_teams'] LOOP
        EXECUTE format('CREATE POLICY "Projeto: leitura" ON public.%I FOR SELECT TO authenticated
                        USING (public.project_task_level(task_id) >= 1)', t);
        EXECUTE format('CREATE POLICY "Projeto: inclusão" ON public.%I FOR INSERT TO authenticated
                        WITH CHECK (public.project_task_level(task_id) >= 3)', t);
        EXECUTE format('CREATE POLICY "Projeto: exclusão" ON public.%I FOR DELETE TO authenticated
                        USING (public.project_task_level(task_id) >= 3)', t);
    END LOOP;
END $$;

-- Atividades semanais: Participante lança as suas; altera as que criou ou de que é responsável
CREATE POLICY "Semanais: leitura" ON public.project_weekly_items FOR SELECT TO authenticated
    USING (public.project_level(project_id) >= 1);
CREATE POLICY "Semanais: inclusão" ON public.project_weekly_items FOR INSERT TO authenticated
    WITH CHECK (public.project_level(project_id) >= 2 AND created_by = auth.uid());
CREATE POLICY "Semanais: alteração" ON public.project_weekly_items FOR UPDATE TO authenticated
    USING (public.project_weekly_can_edit(id)) WITH CHECK (public.project_level(project_id) >= 2);
CREATE POLICY "Semanais: exclusão" ON public.project_weekly_items FOR DELETE TO authenticated
    USING (public.project_weekly_can_edit(id));

CREATE POLICY "Semanais: leitura" ON public.project_weekly_assignees FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.project_weekly_items w WHERE w.id = item_id AND public.project_level(w.project_id) >= 1));
CREATE POLICY "Semanais: inclusão" ON public.project_weekly_assignees FOR INSERT TO authenticated
    WITH CHECK (public.project_weekly_can_edit(item_id));
CREATE POLICY "Semanais: exclusão" ON public.project_weekly_assignees FOR DELETE TO authenticated
    USING (public.project_weekly_can_edit(item_id));

-- 8. Funções usadas pela tela

-- Cria o projeto e coloca quem criou como Gerenciar
CREATE OR REPLACE FUNCTION public.project_create(
    p_name TEXT, p_code TEXT DEFAULT NULL, p_description TEXT DEFAULT NULL, p_color TEXT DEFAULT 'azul',
    p_status TEXT DEFAULT 'ativo', p_start DATE DEFAULT NULL, p_end DATE DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_id UUID;
BEGIN
    IF auth.uid() IS NULL OR public.module_level('projects') < 2 THEN
        RAISE EXCEPTION 'Sem permissão para criar projetos.';
    END IF;
    INSERT INTO public.projects (name, code, description, color, status, start_date, end_date, created_by, work_areas)
    VALUES (trim(p_name), NULLIF(trim(COALESCE(p_code, '')), ''), NULLIF(trim(COALESCE(p_description, '')), ''),
            COALESCE(NULLIF(p_color, ''), 'azul'), COALESCE(NULLIF(p_status, ''), 'ativo'), p_start, p_end, auth.uid(),
            ARRAY['Outro']::TEXT[])
    RETURNING id INTO v_id;
    INSERT INTO public.project_members (project_id, user_id, level) VALUES (v_id, auth.uid(), 4)
    ON CONFLICT (project_id, user_id) DO UPDATE SET level = 4;
    RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.project_create(TEXT, TEXT, TEXT, TEXT, TEXT, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_create(TEXT, TEXT, TEXT, TEXT, TEXT, DATE, DATE) TO authenticated;

-- Projetos que a pessoa vê, com o nível dela e o andamento (média das tarefas sem filhas, pesada pela duração)
CREATE OR REPLACE FUNCTION public.project_my_projects()
RETURNS TABLE (
    id UUID, name VARCHAR, code VARCHAR, description TEXT, color VARCHAR, status VARCHAR,
    start_date DATE, end_date DATE, level SMALLINT, task_count BIGINT, late_count BIGINT, progress NUMERIC,
    first_date DATE, last_date DATE
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH visible AS (
        SELECT p.*, public.project_level(p.id) AS lvl FROM public.projects p
    ),
    leaves AS (
        SELECT t.* FROM public.project_tasks t
         WHERE NOT EXISTS (SELECT 1 FROM public.project_tasks c WHERE c.parent_id = t.id)
    )
    SELECT v.id, v.name, v.code, v.description, v.color, v.status, v.start_date, v.end_date, v.lvl,
           (SELECT count(*) FROM leaves l WHERE l.project_id = v.id),
           (SELECT count(*) FROM leaves l WHERE l.project_id = v.id AND l.progress < 100 AND l.end_date < CURRENT_DATE),
           (SELECT CASE WHEN sum(l.end_date - l.start_date + 1) > 0
                        THEN round(sum(l.progress::NUMERIC * (l.end_date - l.start_date + 1)) / sum(l.end_date - l.start_date + 1), 1)
                        ELSE 0 END
              FROM leaves l WHERE l.project_id = v.id),
           (SELECT min(t.start_date) FROM public.project_tasks t WHERE t.project_id = v.id),
           (SELECT max(t.end_date) FROM public.project_tasks t WHERE t.project_id = v.id)
      FROM visible v
     WHERE v.lvl >= 1
     ORDER BY (v.status IN ('concluido', 'cancelado')), v.name;
$$;
REVOKE ALL ON FUNCTION public.project_my_projects() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_my_projects() TO authenticated;

-- Funcionários ativos para escolher responsáveis (só nome e departamento) e se têm usuário no ERP
CREATE OR REPLACE FUNCTION public.project_people()
RETURNS TABLE (id UUID, full_name TEXT, preferential_name TEXT, department_name TEXT, user_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT e.id, e.full_name::TEXT, e.preferential_name::TEXT, e.department_name::TEXT, p.id
      FROM public.employees e
      LEFT JOIN public.profiles p ON p.employee_id = e.id AND p.is_active = true
     WHERE e.status <> 'desligado'
       AND public.module_level('projects') >= 1
     ORDER BY e.full_name;
$$;
REVOKE ALL ON FUNCTION public.project_people() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_people() TO authenticated;

-- Usuários ativos, para adicionar à equipe do projeto
CREATE OR REPLACE FUNCTION public.project_users()
RETURNS TABLE (id UUID, full_name TEXT, email TEXT, employee_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT p.id, p.full_name::TEXT, p.email::TEXT, p.employee_id
      FROM public.profiles p
     WHERE p.is_active = true
       AND public.module_level('projects') >= 1
     ORDER BY p.full_name;
$$;
REVOKE ALL ON FUNCTION public.project_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_users() TO authenticated;

-- Equipe do projeto com nomes
CREATE OR REPLACE FUNCTION public.project_members_list(p_project UUID)
RETURNS TABLE (user_id UUID, full_name TEXT, email TEXT, employee_id UUID, level SMALLINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT m.user_id, p.full_name::TEXT, p.email::TEXT, p.employee_id, m.level
      FROM public.project_members m
      JOIN public.profiles p ON p.id = m.user_id
     WHERE m.project_id = p_project
       AND public.project_level(p_project) >= 1
     ORDER BY m.level DESC, p.full_name;
$$;
REVOKE ALL ON FUNCTION public.project_members_list(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_members_list(UUID) TO authenticated;

-- Responsável atualiza o % da própria tarefa (quem tem Editar altera direto na tabela)
CREATE OR REPLACE FUNCTION public.project_task_set_progress(p_task UUID, p_progress INTEGER)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_level SMALLINT := public.project_task_level(p_task);
BEGIN
    IF p_progress IS NULL OR p_progress < 0 OR p_progress > 100 THEN
        RAISE EXCEPTION 'O percentual precisa ficar entre 0 e 100.';
    END IF;
    IF v_level < 3 AND NOT (
        v_level >= 2 AND EXISTS (SELECT 1 FROM public.project_task_assignees
                                  WHERE task_id = p_task AND employee_id = public.my_employee_id())
    ) THEN
        RAISE EXCEPTION 'Só o responsável pela tarefa ou quem edita o cronograma pode mudar o percentual.';
    END IF;
    UPDATE public.project_tasks SET progress = p_progress WHERE id = p_task;
END;
$$;
REVOKE ALL ON FUNCTION public.project_task_set_progress(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_task_set_progress(UUID, INTEGER) TO authenticated;
