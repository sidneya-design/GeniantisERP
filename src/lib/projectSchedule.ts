// Cálculos do cronograma: datas, EAP (1, 1.1, 1.2…), tarefas-resumo e situação.
import { ProjectTask, WorkStatus } from '../types/project';

const DAY = 86400000;

/** 'YYYY-MM-DD' → Date ao meio-dia local (evita pulo de fuso) */
export const toDate = (iso: string): Date => new Date(`${iso.slice(0, 10)}T12:00:00`);

export const toISO = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
};

export const todayISO = (): string => toISO(new Date());

export const addDays = (iso: string, n: number): string => {
  const d = toDate(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
};

/** Dias entre as datas (b − a) */
export const diffDays = (a: string, b: string): number => Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY);

/** Duração em dias corridos, contando o primeiro e o último */
export const durationDays = (start: string, end: string): number => diffDays(start, end) + 1;

/** Segunda-feira da semana da data */
export const weekStart = (iso: string): string => {
  const d = toDate(iso);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return toISO(d);
};

export const formatBR = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

export const formatShort = (iso: string): string => {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
};

/** Situação como na planilha: concluído, atrasado, em andamento ou não iniciado */
export function workStatus(start: string, end: string, progress: number, today = todayISO()): WorkStatus {
  if (progress >= 100) return 'concluido';
  if (end < today) return 'atrasado';
  if (progress > 0 || (start <= today && end >= today)) return 'andamento';
  return 'nao_iniciado';
}

/** Dias que faltam para o término (0 se já passou ou está concluída) */
export function daysLeft(end: string, progress: number, today = todayISO()): number {
  if (progress >= 100) return 0;
  return Math.max(0, diffDays(today, end));
}

/** Média de % pesada pela duração */
export function weightedProgress(items: { start_date: string; end_date: string; progress: number }[]): number {
  let w = 0;
  let sum = 0;
  for (const t of items) {
    const d = Math.max(1, durationDays(t.start_date, t.end_date));
    w += d;
    sum += t.progress * d;
  }
  return w ? Math.round((sum / w) * 10) / 10 : 0;
}

export interface TaskRow {
  task: ProjectTask;
  depth: number;
  wbs: string;
  hasChildren: boolean;
  /** Datas e % calculados (para tarefa-resumo vêm das filhas) */
  start: string;
  end: string;
  progress: number;
  /** Ids das tarefas acima (para esconder ao recolher) */
  ancestors: string[];
}

/**
 * Monta a lista na ordem do cronograma, com EAP e as tarefas-resumo calculadas.
 * Tarefas cujo pai sumiu ficam na raiz.
 */
export function buildRows(tasks: ProjectTask[]): TaskRow[] {
  const ids = new Set(tasks.map((t) => t.id));
  const children = new Map<string | null, ProjectTask[]>();
  for (const t of tasks) {
    const key = t.parent_id && ids.has(t.parent_id) ? t.parent_id : null;
    children.set(key, [...(children.get(key) || []), t]);
  }
  for (const list of children.values()) list.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

  const rows: TaskRow[] = [];
  const rollup = new Map<string, { start: string; end: string; progress: number }>();

  const calc = (t: ProjectTask): { start: string; end: string; progress: number } => {
    const kids = children.get(t.id) || [];
    if (!kids.length) {
      const r = { start: t.start_date, end: t.is_milestone ? t.start_date : t.end_date, progress: t.progress };
      rollup.set(t.id, r);
      return r;
    }
    const parts = kids.map(calc);
    const r = {
      start: parts.reduce((m, p) => (p.start < m ? p.start : m), parts[0].start),
      end: parts.reduce((m, p) => (p.end > m ? p.end : m), parts[0].end),
      progress: weightedProgress(parts.map((p) => ({ start_date: p.start, end_date: p.end, progress: p.progress }))),
    };
    rollup.set(t.id, r);
    return r;
  };
  (children.get(null) || []).forEach(calc);

  const walk = (parent: string | null, depth: number, prefix: string, ancestors: string[]) => {
    (children.get(parent) || []).forEach((t, i) => {
      const wbs = prefix ? `${prefix}.${i + 1}` : String(i + 1);
      const r = rollup.get(t.id)!;
      const hasChildren = (children.get(t.id) || []).length > 0;
      rows.push({ task: t, depth, wbs, hasChildren, start: r.start, end: r.end, progress: r.progress, ancestors });
      walk(t.id, depth + 1, wbs, [...ancestors, t.id]);
    });
  };
  walk(null, 0, '', []);
  return rows;
}

/** Ordem para colocar uma tarefa logo depois de outra entre as irmãs */
export function orderAfter(siblings: ProjectTask[], afterId: string | null): number {
  const list = [...siblings].sort((a, b) => a.sort_order - b.sort_order);
  if (!list.length) return 1000;
  if (!afterId) return list[0].sort_order - 1000;
  const i = list.findIndex((t) => t.id === afterId);
  if (i < 0 || i === list.length - 1) return list[list.length - 1].sort_order + 1000;
  return (list[i].sort_order + list[i + 1].sort_order) / 2;
}

/** Tira acentos e caixa, para comparar nomes */
export const normalize = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9@.\s]/g, ' ').replace(/\s+/g, ' ').trim();
