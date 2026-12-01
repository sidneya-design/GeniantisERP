export type ProjectStatus = 'planejamento' | 'ativo' | 'pausado' | 'concluido' | 'cancelado';
export type Priority = 'alta' | 'media' | 'baixa';
/** Papel na equipe: 1 Leitor · 2 Membro · 3 Editor · 4 Gerente */
export type ProjectLevel = 0 | 1 | 2 | 3 | 4;

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planejamento: 'Planejamento',
  ativo: 'Ativo',
  pausado: 'Pausado',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

export const PRIORITY_LABEL: Record<Priority, string> = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };

export const PROJECT_LEVEL_LABEL: Record<Exclude<ProjectLevel, 0>, string> = {
  1: 'Leitor',
  2: 'Membro',
  3: 'Editor',
  4: 'Gerente',
};

export const PROJECT_LEVEL_HINT: Record<Exclude<ProjectLevel, 0>, string> = {
  1: 'Só acompanha o projeto',
  2: 'Pode ser responsável; atualiza as próprias tarefas e lança as próprias atividades semanais',
  3: 'Monta e altera o cronograma inteiro e todas as atividades',
  4: 'Tudo, inclusive equipe, fases, configurações e exclusão do projeto',
};

export interface Project {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  color: string;
  status: ProjectStatus;
  start_date: string | null;
  end_date: string | null;
  work_areas: string[];
  /** Dias corridos de antecedência do aviso de vencimento (padrão 3) */
  warn_days?: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectSummary extends Pick<Project, 'id' | 'name' | 'code' | 'description' | 'color' | 'status' | 'start_date' | 'end_date'> {
  level: ProjectLevel;
  task_count: number;
  late_count: number;
  progress: number;
  /** % que já deveria estar feito hoje, pelas datas */
  planned: number;
  first_date: string | null;
  last_date: string | null;
  member_count: number;
}

export type Health = 'concluido' | 'no_prazo' | 'em_risco' | 'atrasado' | 'sem_tarefas';

export const HEALTH_LABEL: Record<Health, string> = {
  concluido: 'Concluído',
  no_prazo: 'No prazo',
  em_risco: 'Em risco',
  atrasado: 'Atrasado',
  sem_tarefas: 'Sem cronograma',
};

export const HEALTH_STYLE: Record<Health, string> = {
  concluido: 'bg-blue-50 text-blue-700 border-blue-200',
  no_prazo: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  em_risco: 'bg-amber-50 text-amber-700 border-amber-200',
  atrasado: 'bg-rose-50 text-rose-700 border-rose-200',
  sem_tarefas: 'bg-slate-100 text-slate-500 border-slate-200',
};

/** Saúde pelo realizado × previsto: até 5 pontos atrás = no prazo; até 15 = em risco; mais = atrasado */
export function projectHealth(progress: number, planned: number, taskCount: number): Health {
  if (!taskCount) return 'sem_tarefas';
  if (progress >= 100) return 'concluido';
  const gap = planned - progress;
  if (gap <= 5) return 'no_prazo';
  if (gap <= 15) return 'em_risco';
  return 'atrasado';
}

/** Item de "Meu trabalho": tarefa do cronograma ou atividade semanal, de qualquer projeto */
export interface MyWorkItem {
  kind: 'tarefa' | 'semanal';
  id: string;
  project_id: string;
  project_name: string;
  project_color: string;
  title: string;
  start_date: string;
  end_date: string;
  progress: number;
  is_milestone: boolean;
  is_summary: boolean;
}

export interface ProjectInput {
  id?: string;
  name: string;
  code: string;
  description: string;
  color: string;
  status: ProjectStatus;
  start_date: string;
  end_date: string;
}

export interface ProjectMember {
  user_id: string;
  full_name: string;
  email: string;
  employee_id: string | null;
  level: Exclude<ProjectLevel, 0>;
  /** Perfil externo (terceiro): entra como Leitor e vai no máximo até Editor */
  is_external?: boolean;
}

export interface ProjectUser {
  id: string;
  full_name: string;
  email: string;
  employee_id: string | null;
}

/** Funcionário que pode ser responsável por tarefas */
export interface ProjectPerson {
  id: string;
  full_name: string;
  preferential_name: string | null;
  department_name: string | null;
  user_id: string | null;
}

export interface ProjectPhase {
  id: string;
  project_id: string;
  name: string;
  color: string;
  position: number;
}

export interface ProjectTeam {
  id: string;
  project_id: string;
  name: string;
  position: number;
  /** Funcionário responsável pela equipe (recebe os alertas de prazo das atividades dela) */
  leader_employee_id?: string | null;
  /** Integrantes da equipe (funcionários); recebem os alertas de prazo das atividades dela */
  member_ids?: string[];
}

export interface ProjectTask {
  id: string;
  project_id: string;
  parent_id: string | null;
  sort_order: number;
  name: string;
  phase_id: string | null;
  start_date: string;
  end_date: string;
  is_milestone: boolean;
  progress: number;
  priority: Priority | null;
  notes: string | null;
  assignee_ids: string[];
  team_ids: string[];
  updated_at: string;
}

export type TaskInput = Omit<ProjectTask, 'id' | 'updated_at'> & { id?: string };

export interface TaskLink {
  id: string;
  project_id: string;
  predecessor_id: string;
  successor_id: string;
  lag_days: number;
}

export interface WeeklyItem {
  id: string;
  project_id: string;
  task_id: string | null;
  title: string;
  area: string | null;
  priority: Priority | null;
  start_date: string;
  end_date: string;
  progress: number;
  notes: string | null;
  created_by: string | null;
  assignee_ids: string[];
}

export type WeeklyInput = Omit<WeeklyItem, 'id' | 'created_by'> & { id?: string };

export type WorkStatus = 'concluido' | 'atrasado' | 'andamento' | 'nao_iniciado';

export const WORK_STATUS_LABEL: Record<WorkStatus, string> = {
  concluido: 'Concluído',
  atrasado: 'Atrasado',
  andamento: 'Em andamento',
  nao_iniciado: 'Não iniciado',
};

export const WORK_STATUS_STYLE: Record<WorkStatus, string> = {
  concluido: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  atrasado: 'bg-rose-50 text-rose-700 border-rose-200',
  andamento: 'bg-blue-50 text-blue-700 border-blue-200',
  nao_iniciado: 'bg-slate-100 text-slate-600 border-slate-200',
};
