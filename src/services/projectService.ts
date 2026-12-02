import { supabase } from '../lib/supabase';
import { NotificationService } from './notificationService';
import {
  MyWorkItem, Project, ProjectInput, ProjectLevel, ProjectMember, ProjectPerson, ProjectPhase, ProjectSummary, ProjectTask,
  ProjectTeam, ProjectUser, TaskInput, TaskLink, WeeklyInput, WeeklyItem,
} from '../types/project';

function fail(error: { message: string; code?: string } | null): never {
  const msg = error?.message || '';
  // Tabela do módulo inexistente: a migration base não rodou
  if (error?.code === '42P01' && /project/i.test(msg)) {
    throw new Error('As tabelas de Projetos ainda não existem no Supabase. Rode a migration 20261130000055_projects.sql no SQL Editor.');
  }
  // Função ou coluna nova que ainda não está no banco: falta rodar uma migration mais recente
  if (error?.code === 'PGRST202' || error?.code === '42883' || error?.code === '42703' || /does not exist|schema cache|Could not find the function|has no field/i.test(msg)) {
    throw new Error(`Falta atualizar o banco do módulo de Projetos (rode as migrations pendentes em supabase/migrations). Detalhe: ${msg}`);
  }
  if (error?.code === '23505') throw new Error('Já existe um item com esse nome neste projeto.');
  if (error?.code === '42501' || /row-level security/i.test(msg)) throw new Error('Você não tem permissão para fazer isso neste projeto.');
  throw new Error(msg || 'Erro desconhecido.');
}

const orNull = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
const CHUNK = 200;

const mapTask = (row: any): ProjectTask => ({
  id: row.id,
  project_id: row.project_id,
  parent_id: row.parent_id,
  sort_order: Number(row.sort_order) || 0,
  name: row.name,
  phase_id: row.phase_id,
  start_date: row.start_date,
  end_date: row.end_date,
  is_milestone: !!row.is_milestone,
  progress: Number(row.progress) || 0,
  priority: row.priority,
  notes: row.notes,
  assignee_ids: (row.project_task_assignees || []).map((a: any) => a.employee_id),
  team_ids: (row.project_task_teams || []).map((t: any) => t.team_id),
  updated_at: row.updated_at,
});

const mapWeekly = (row: any): WeeklyItem => ({
  id: row.id,
  project_id: row.project_id,
  task_id: row.task_id,
  title: row.title,
  area: row.area,
  priority: row.priority,
  start_date: row.start_date,
  end_date: row.end_date,
  progress: Number(row.progress) || 0,
  notes: row.notes,
  created_by: row.created_by,
  assignee_ids: (row.project_weekly_assignees || []).map((a: any) => a.employee_id),
});

const TASK_SELECT = '*, project_task_assignees(employee_id), project_task_teams(team_id)';
const WEEKLY_SELECT = '*, project_weekly_assignees(employee_id)';

/** Troca os vínculos (responsáveis/equipes) de um registro pelo conjunto novo */
async function syncLinks(table: string, key: string, id: string, field: string, next: string[], prev: string[] = []) {
  const toRemove = prev.filter((x) => !next.includes(x));
  const toAdd = next.filter((x) => !prev.includes(x));
  if (toRemove.length) {
    const { error } = await supabase.from(table).delete().eq(key, id).in(field, toRemove);
    if (error) fail(error);
  }
  if (toAdd.length) {
    const { error } = await supabase.from(table).insert(toAdd.map((x) => ({ [key]: id, [field]: x })));
    if (error) fail(error);
  }
}

async function insertChunks(table: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from(table).insert(rows.slice(i, i + CHUNK));
    if (error) fail(error);
  }
}

/** Tabelas publicadas no tempo real (migration 074): só as de chave própria, com filtro pelo projeto.
 *  As que ligam pessoas a projetos ficam de fora por segurança (a exclusão revelaria quem saiu de onde). */
const LIVE_WITH_PROJECT = ['project_tasks', 'project_phases', 'project_teams', 'project_task_links', 'project_weekly_items'];

export const ProjectService = {
  /**
   * Escuta as mudanças do projeto em tempo real. Chama onChange (agrupado em ~1 s) quando alguém altera algo,
   * e onStatus quando a conexão abre ou cai. Devolve a função para parar de escutar.
   */
  subscribe(projectId: string, onChange: () => void, onStatus?: (live: boolean) => void): () => void {
    // O id vem da URL: só aceita UUID antes de montar o filtro do tempo real
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
      onStatus?.(false);
      return () => {};
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(onChange, 1000);
    };
    let channel = supabase.channel(`projeto-${projectId}`);
    channel = channel.on('postgres_changes', { event: '*', schema: 'public', table: 'projects', filter: `id=eq.${projectId}` }, bump);
    for (const table of LIVE_WITH_PROJECT) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `project_id=eq.${projectId}` }, bump);
    }
    channel.subscribe((status) => onStatus?.(status === 'SUBSCRIBED'));
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  },

  // ---------- Projetos ----------
  async list(): Promise<ProjectSummary[]> {
    const { data, error } = await supabase.rpc('project_my_projects');
    if (error) fail(error);
    return (data || []).map((r: any) => ({
      ...r,
      level: Number(r.level) as ProjectLevel,
      task_count: Number(r.task_count) || 0,
      late_count: Number(r.late_count) || 0,
      progress: Number(r.progress) || 0,
      planned: Number(r.planned) || 0,
      member_count: Number(r.member_count) || 0,
    }));
  },

  /** Tarefas e atividades semanais da pessoa, em todos os projetos que ela vê */
  async myWork(employeeId: string): Promise<MyWorkItem[]> {
    const [t, w] = await Promise.all([
      supabase.from('project_task_assignees')
        .select('task_id, project_tasks!inner(id, project_id, name, start_date, end_date, progress, is_milestone, projects!inner(name, color))')
        .eq('employee_id', employeeId),
      supabase.from('project_weekly_assignees')
        .select('item_id, project_weekly_items!inner(id, project_id, title, start_date, end_date, progress, projects!inner(name, color))')
        .eq('employee_id', employeeId),
    ]);
    if (t.error) fail(t.error);
    if (w.error) fail(w.error);
    const taskRows = (t.data || []).map((r: any) => r.project_tasks).filter(Boolean);
    // Tarefas-resumo (com subtarefas) não são atualizadas direto
    const parents = new Set<string>();
    if (taskRows.length) {
      const { data, error } = await supabase.from('project_tasks').select('parent_id').in('parent_id', taskRows.map((x: any) => x.id));
      if (error) fail(error);
      (data || []).forEach((r: any) => parents.add(r.parent_id));
    }
    const tasks: MyWorkItem[] = taskRows.map((x: any) => ({
      kind: 'tarefa', id: x.id, project_id: x.project_id, project_name: x.projects?.name || '', project_color: x.projects?.color || 'azul',
      title: x.name, start_date: x.start_date, end_date: x.end_date, progress: Number(x.progress) || 0,
      is_milestone: !!x.is_milestone, is_summary: parents.has(x.id),
    }));
    const weekly: MyWorkItem[] = (w.data || []).map((r: any) => r.project_weekly_items).filter(Boolean).map((x: any) => ({
      kind: 'semanal', id: x.id, project_id: x.project_id, project_name: x.projects?.name || '', project_color: x.projects?.color || 'azul',
      title: x.title, start_date: x.start_date, end_date: x.end_date, progress: Number(x.progress) || 0,
      is_milestone: false, is_summary: false,
    }));
    return [...tasks, ...weekly];
  },

  async get(id: string): Promise<{ project: Project; level: ProjectLevel }> {
    const [{ data, error }, lvl] = await Promise.all([
      supabase.from('projects').select('*').eq('id', id).maybeSingle(),
      supabase.rpc('project_level', { p_project: id }),
    ]);
    if (error) fail(error);
    if (lvl.error) fail(lvl.error);
    if (!data) throw new Error('Projeto não encontrado ou sem acesso.');
    return { project: { ...data, work_areas: data.work_areas || [] }, level: Number(lvl.data) as ProjectLevel };
  },

  async create(input: ProjectInput): Promise<string> {
    const { data, error } = await supabase.rpc('project_create', {
      p_name: input.name.trim(),
      p_code: orNull(input.code),
      p_description: orNull(input.description),
      p_color: input.color,
      p_status: input.status,
      p_start: input.start_date || null,
      p_end: input.end_date || null,
    });
    if (error) fail(error);
    return data as string;
  },

  async update(input: ProjectInput): Promise<void> {
    const { error } = await supabase.from('projects').update({
      name: input.name.trim(),
      code: orNull(input.code),
      description: orNull(input.description),
      color: input.color,
      status: input.status,
      start_date: input.start_date || null,
      end_date: input.end_date || null,
    }).eq('id', input.id!);
    if (error) fail(error);
  },

  async setWarnDays(id: string, days: number): Promise<void> {
    const v = Math.max(0, Math.min(60, Math.round(days)));
    const { error } = await supabase.from('projects').update({ warn_days: v }).eq('id', id);
    if (error) fail(error);
  },

  async setWorkAreas(id: string, areas: string[]): Promise<void> {
    const { error } = await supabase.from('projects').update({ work_areas: areas }).eq('id', id);
    if (error) fail(error);
  },

  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('projects').delete().eq('id', id);
    if (error) fail(error);
  },

  // ---------- Pessoas e equipe ----------
  async people(): Promise<ProjectPerson[]> {
    const { data, error } = await supabase.rpc('project_people');
    if (error) fail(error);
    return data || [];
  },

  async users(): Promise<ProjectUser[]> {
    const { data, error } = await supabase.rpc('project_users');
    if (error) fail(error);
    return data || [];
  },

  async members(projectId: string): Promise<ProjectMember[]> {
    const { data, error } = await supabase.rpc('project_members_list', { p_project: projectId });
    if (error) fail(error);
    return (data || []).map((m: any) => ({ ...m, level: Number(m.level) }));
  },

  async setMember(projectId: string, userId: string, level: number): Promise<void> {
    const { error } = await supabase.from('project_members')
      .upsert({ project_id: projectId, user_id: userId, level }, { onConflict: 'project_id,user_id' });
    if (error) fail(error);
    // O banco cria o aviso (sino); aqui só pede o envio do e-mail
    NotificationService.flushEmails();
  },

  /** Troca o papel de quem já está na equipe (UPDATE, para valer a regra de promoção do externo) */
  async updateMemberLevel(projectId: string, userId: string, level: number): Promise<void> {
    const { data, error } = await supabase.from('project_members')
      .update({ level }).eq('project_id', projectId).eq('user_id', userId).select('level');
    if (error) fail(error);
    if (!data?.length) throw new Error('Não foi possível alterar o papel (sem permissão ou a pessoa saiu da equipe).');

    NotificationService.flushEmails();
  },

  async removeMember(projectId: string, userId: string): Promise<void> {
    const { error } = await supabase.from('project_members').delete().eq('project_id', projectId).eq('user_id', userId);
    if (error) fail(error);
  },

  // ---------- Fases e equipes ----------
  async phases(projectId: string): Promise<ProjectPhase[]> {
    const { data, error } = await supabase.from('project_phases').select('*').eq('project_id', projectId).order('position');
    if (error) fail(error);
    return data || [];
  },

  async savePhase(p: Partial<ProjectPhase> & { project_id: string; name: string }): Promise<ProjectPhase> {
    const payload = { project_id: p.project_id, name: p.name.trim(), color: p.color || 'azul', position: p.position ?? 0 };
    const q = p.id ? supabase.from('project_phases').update(payload).eq('id', p.id) : supabase.from('project_phases').insert(payload);
    const { data, error } = await q.select().single();
    if (error) fail(error);
    return data;
  },

  async removePhase(id: string): Promise<void> {
    const { error } = await supabase.from('project_phases').delete().eq('id', id);
    if (error) fail(error);
  },

  async teams(projectId: string): Promise<ProjectTeam[]> {
    const map = (rows: any[]): ProjectTeam[] => rows.map(({ project_team_members, ...t }) => ({
      ...t, member_ids: (project_team_members || []).map((m: any) => m.employee_id),
    }));
    const withMembers = await supabase.from('project_teams').select('*, project_team_members(employee_id)').eq('project_id', projectId).order('position');
    if (!withMembers.error) return map(withMembers.data || []);
    // Antes da migration 071 a tabela de integrantes não existe: carrega as equipes sem eles
    const { data, error } = await supabase.from('project_teams').select('*').eq('project_id', projectId).order('position');
    if (error) fail(error);
    return map(data || []);
  },

  /** Troca os integrantes da equipe (só o Gerente; o banco confere) */
  async setTeamMembers(teamId: string, next: string[], prev: string[]): Promise<void> {
    await syncLinks('project_team_members', 'team_id', teamId, 'employee_id', next, prev);
  },

  async saveTeam(t: Partial<ProjectTeam> & { project_id: string; name: string }): Promise<ProjectTeam> {
    const payload = {
      project_id: t.project_id, name: t.name.trim(), position: t.position ?? 0,
      // Só envia o responsável quando ele vem junto (antes da migration 063 a coluna não existe)
      ...('leader_employee_id' in t ? { leader_employee_id: t.leader_employee_id || null } : {}),
    };
    const q = t.id ? supabase.from('project_teams').update(payload).eq('id', t.id) : supabase.from('project_teams').insert(payload);
    const { data, error } = await q.select().single();
    if (error) fail(error);
    return { ...data, member_ids: t.member_ids || [] };
  },

  async removeTeam(id: string): Promise<void> {
    const { error } = await supabase.from('project_teams').delete().eq('id', id);
    if (error) fail(error);
  },

  // ---------- Cronograma ----------
  async tasks(projectId: string): Promise<ProjectTask[]> {
    const { data, error } = await supabase.from('project_tasks').select(TASK_SELECT).eq('project_id', projectId).order('sort_order');
    if (error) fail(error);
    return (data || []).map(mapTask);
  },

  async saveTask(input: TaskInput, previous?: ProjectTask): Promise<ProjectTask> {
    const payload = {
      project_id: input.project_id,
      parent_id: input.parent_id,
      sort_order: input.sort_order,
      name: input.name.trim(),
      phase_id: input.phase_id,
      start_date: input.start_date,
      end_date: input.is_milestone ? input.start_date : input.end_date,
      is_milestone: input.is_milestone,
      progress: Math.max(0, Math.min(100, Math.round(input.progress))),
      priority: input.priority,
      notes: orNull(input.notes),
    };
    const q = input.id
      ? supabase.from('project_tasks').update(payload).eq('id', input.id)
      : supabase.from('project_tasks').insert(payload);
    const { data, error } = await q.select('id').single();
    if (error) fail(error);
    const id = data.id as string;
    await syncLinks('project_task_assignees', 'task_id', id, 'employee_id', input.assignee_ids, previous?.assignee_ids);
    await syncLinks('project_task_teams', 'task_id', id, 'team_id', input.team_ids, previous?.team_ids);
    const { data: full, error: e2 } = await supabase.from('project_tasks').select(TASK_SELECT).eq('id', id).single();
    if (e2) fail(e2);
    return mapTask(full);
  },

  /** Alteração rápida (arrastar no Gantt, recuar/avançar, mudar ordem) */
  async patchTask(id: string, fields: Partial<Pick<ProjectTask, 'start_date' | 'end_date' | 'parent_id' | 'sort_order' | 'progress' | 'name'>>): Promise<void> {
    const { error } = await supabase.from('project_tasks').update(fields).eq('id', id);
    if (error) fail(error);
  },

  /** Responsável muda o % da própria tarefa */
  async setTaskProgress(id: string, progress: number): Promise<void> {
    const { error } = await supabase.rpc('project_task_set_progress', { p_task: id, p_progress: Math.round(progress) });
    if (error) fail(error);
  },

  async removeTask(id: string): Promise<void> {
    const { error } = await supabase.from('project_tasks').delete().eq('id', id);
    if (error) fail(error);
  },

  async links(projectId: string): Promise<TaskLink[]> {
    const { data, error } = await supabase.from('project_task_links').select('*').eq('project_id', projectId);
    if (error) fail(error);
    return data || [];
  },

  async addLink(projectId: string, predecessorId: string, successorId: string, lag = 0): Promise<void> {
    const { error } = await supabase.from('project_task_links')
      .insert({ project_id: projectId, predecessor_id: predecessorId, successor_id: successorId, lag_days: lag });
    if (error) fail(error);
  },

  async removeLink(id: string): Promise<void> {
    const { error } = await supabase.from('project_task_links').delete().eq('id', id);
    if (error) fail(error);
  },

  // ---------- Atividades semanais ----------
  async weekly(projectId: string): Promise<WeeklyItem[]> {
    const { data, error } = await supabase.from('project_weekly_items').select(WEEKLY_SELECT)
      .eq('project_id', projectId).order('start_date', { ascending: false }).order('created_at');
    if (error) fail(error);
    return (data || []).map(mapWeekly);
  },

  async saveWeekly(input: WeeklyInput, previous?: WeeklyItem): Promise<WeeklyItem> {
    const payload = {
      project_id: input.project_id,
      task_id: input.task_id,
      title: input.title.trim(),
      area: orNull(input.area),
      priority: input.priority,
      start_date: input.start_date,
      end_date: input.end_date,
      progress: Math.max(0, Math.min(100, Math.round(input.progress))),
      notes: orNull(input.notes),
    };
    let id = input.id;
    if (id) {
      const { error } = await supabase.from('project_weekly_items').update(payload).eq('id', id);
      if (error) fail(error);
    } else {
      // Id gerado aqui para gravar os responsáveis logo em seguida
      id = crypto.randomUUID();
      const { error } = await supabase.from('project_weekly_items').insert({ id, ...payload });
      if (error) fail(error);
    }
    await syncLinks('project_weekly_assignees', 'item_id', id, 'employee_id', input.assignee_ids, previous?.assignee_ids);
    const { data, error } = await supabase.from('project_weekly_items').select(WEEKLY_SELECT).eq('id', id).single();
    if (error) fail(error);
    return mapWeekly(data);
  },

  async patchWeekly(id: string, fields: Partial<Pick<WeeklyItem, 'progress' | 'start_date' | 'end_date'>>): Promise<void> {
    const { error } = await supabase.from('project_weekly_items').update(fields).eq('id', id);
    if (error) fail(error);
  },

  async removeWeekly(id: string): Promise<void> {
    const { error } = await supabase.from('project_weekly_items').delete().eq('id', id);
    if (error) fail(error);
  },

  // ---------- Importação ----------
  /** Grava tarefas e atividades já preparadas (ids gerados no navegador) */
  async importBundle(projectId: string, bundle: {
    phases: ProjectPhase[];
    teams: ProjectTeam[];
    tasks: Omit<ProjectTask, 'updated_at'>[];
    weekly: Omit<WeeklyItem, 'created_by'>[];
    workAreas?: string[];
    /** Usuários que entram na equipe como Membro (responsáveis citados na planilha) */
    newMemberUserIds: string[];
  }): Promise<void> {
    if (bundle.workAreas) await ProjectService.setWorkAreas(projectId, bundle.workAreas);
    // Primeiro a equipe: só quem é da equipe pode ser responsável
    for (const userId of bundle.newMemberUserIds) await ProjectService.setMember(projectId, userId, 2);
    await insertChunks('project_phases', bundle.phases.map(({ id, project_id, name, color, position }) => ({ id, project_id, name, color, position })));
    await insertChunks('project_teams', bundle.teams.map(({ id, project_id, name, position }) => ({ id, project_id, name, position })));
    // Pais antes dos filhos
    const sorted = [...bundle.tasks].sort((a, b) => (a.parent_id ? 1 : 0) - (b.parent_id ? 1 : 0));
    await insertChunks('project_tasks', sorted.map((t) => ({
      id: t.id, project_id: t.project_id, parent_id: t.parent_id, sort_order: t.sort_order, name: t.name, phase_id: t.phase_id,
      start_date: t.start_date, end_date: t.end_date, is_milestone: t.is_milestone, progress: t.progress, priority: t.priority, notes: t.notes,
    })));
    await insertChunks('project_task_assignees', bundle.tasks.flatMap((t) => t.assignee_ids.map((e) => ({ task_id: t.id, employee_id: e }))));
    await insertChunks('project_task_teams', bundle.tasks.flatMap((t) => t.team_ids.map((tm) => ({ task_id: t.id, team_id: tm }))));
    await insertChunks('project_weekly_items', bundle.weekly.map((w) => ({
      id: w.id, project_id: w.project_id, task_id: w.task_id, title: w.title, area: w.area, priority: w.priority,
      start_date: w.start_date, end_date: w.end_date, progress: w.progress, notes: w.notes,
    })));
    await insertChunks('project_weekly_assignees', bundle.weekly.flatMap((w) => w.assignee_ids.map((e) => ({ item_id: w.id, employee_id: e }))));
  },
};
