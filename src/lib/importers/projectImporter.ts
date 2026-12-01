// Importa um cronograma em Excel (modelo da planilha "Controle GHESTA"):
//  * aba de cronograma: colunas Atividade, Responsável, Início, Término, % Conclusão, Fase, Prioridade
//  * aba de atividades semanais: as mesmas colunas, com "Área de Trabalho" no lugar de Fase
// As abas são reconhecidas pelo cabeçalho, não pelo nome. Linhas sem atividade ou sem datas são ignoradas.
// No cronograma, o Responsável vira equipe (ex.: "Equipe Matemática") quando não é um funcionário.
// Nas semanais, os nomes são ligados aos funcionários cadastrados (dá para corrigir na prévia).
import { PRESET_COLORS } from '../../services/agendaService';
import { Priority, ProjectPerson, ProjectPhase, ProjectTask, ProjectTeam, WeeklyItem } from '../../types/project';
import { normalize } from '../projectSchedule';

export interface ParsedRow {
  sheet: string;
  line: number;
  title: string;
  responsible: string;
  start: string;
  end: string;
  progress: number;
  group: string;
  priority: Priority | null;
  /** O status da planilha dizia Concluído com % menor que 100 */
  forcedDone: boolean;
}

export interface ParsedWorkbook {
  schedule: ParsedRow[];
  weekly: ParsedRow[];
  scheduleSheet: string | null;
  weeklySheet: string | null;
  skipped: number;
}

type Cell = unknown;

function plain(v: Cell): unknown {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const o = v as any;
    if ('result' in o) return plain(o.result);
    if ('richText' in o) return (o.richText as { text: string }[]).map((t) => t.text).join('');
    if ('text' in o) return o.text;
    if ('error' in o) return null;
  }
  return v;
}

const text = (v: Cell): string => {
  const p = plain(v);
  if (p === null || p === undefined) return '';
  if (p instanceof Date) return p.toISOString();
  return String(p).replace(/[⁠​]/g, '').replace(/\s+/g, ' ').trim();
};

/** Data do Excel (Date em UTC, número serial ou dd/mm/aaaa) para 'YYYY-MM-DD' */
function isoDate(v: Cell): string | null {
  const p = plain(v);
  if (p instanceof Date && !isNaN(p.getTime())) {
    return `${p.getUTCFullYear()}-${String(p.getUTCMonth() + 1).padStart(2, '0')}-${String(p.getUTCDate()).padStart(2, '0')}`;
  }
  if (typeof p === 'number' && p > 20000 && p < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + p * 86400000);
    return isoDate(d);
  }
  if (typeof p === 'string') {
    const m = p.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const iso = p.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  return null;
}

function percent(v: Cell): number {
  const p = plain(v);
  let n = typeof p === 'number' ? p : parseFloat(String(p ?? '').replace('%', '').replace(',', '.'));
  if (!isFinite(n)) return 0;
  if (n <= 1) n *= 100;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function priority(v: Cell): Priority | null {
  const s = normalize(text(v));
  if (s.startsWith('alt')) return 'alta';
  if (s.startsWith('med')) return 'media';
  if (s.startsWith('bai')) return 'baixa';
  return null;
}

const HEADERS = {
  title: ['atividade', 'tarefa', 'nome da tarefa'],
  responsible: ['responsavel', 'responsaveis'],
  start: ['inicio', 'data inicio'],
  end: ['termino', 'fim', 'data termino'],
  progress: ['% conclusao', 'conclusao', '% concluido', 'progresso'],
  status: ['status', 'situacao'],
  phase: ['fase', 'etapa'],
  area: ['area de trabalho', 'area'],
  priority: ['prioridade'],
};

type HeaderKey = keyof typeof HEADERS;

function findHeader(ws: any): { row: number; cols: Partial<Record<HeaderKey, number>> } | null {
  for (let r = 1; r <= Math.min(15, ws.rowCount); r += 1) {
    const cols: Partial<Record<HeaderKey, number>> = {};
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell: any, col: number) => {
      const h = normalize(text(cell.value)).replace(/\s*\(.*\)$/, '');
      for (const key of Object.keys(HEADERS) as HeaderKey[]) {
        if (cols[key] === undefined && HEADERS[key].includes(h)) cols[key] = col;
      }
    });
    if (cols.title && cols.start && cols.end) return { row: r, cols };
  }
  return null;
}

export async function parseProjectWorkbook(file: File): Promise<ParsedWorkbook> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());

  const result: ParsedWorkbook = { schedule: [], weekly: [], scheduleSheet: null, weeklySheet: null, skipped: 0 };

  wb.eachSheet((ws) => {
    const header = findHeader(ws);
    if (!header) return;
    const isWeekly = header.cols.area !== undefined && header.cols.phase === undefined;
    const target = isWeekly ? result.weekly : result.schedule;
    if (isWeekly ? result.weeklySheet : result.scheduleSheet) return; // só a primeira de cada tipo
    if (isWeekly) result.weeklySheet = ws.name.trim();
    else result.scheduleSheet = ws.name.trim();

    const c = header.cols;
    for (let r = header.row + 1; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      const get = (k: HeaderKey) => (c[k] ? row.getCell(c[k]!).value : null);
      const title = text(get('title'));
      if (!title || /^total$/i.test(title)) continue;
      // Título de bloco mesclado na linha toda (ex.: "SEMANA - 16/11 a 19/11")
      if (title === text(get('start')) || /^semana\b/i.test(title)) continue;
      const start = isoDate(get('start'));
      const endRaw = isoDate(get('end'));
      if (!start) {
        result.skipped += 1;
        continue;
      }
      const end = endRaw && endRaw >= start ? endRaw : start;
      let progress = percent(get('progress'));
      const statusText = normalize(text(get('status')));
      const forcedDone = statusText.startsWith('conclu') && progress < 100;
      if (forcedDone) progress = 100;
      target.push({
        sheet: ws.name.trim(),
        line: r,
        title,
        responsible: text(get('responsible')),
        start,
        end,
        progress,
        group: text(get(isWeekly ? 'area' : 'phase')),
        priority: priority(get('priority')),
        forcedDone,
      });
    }
  });

  return result;
}

// ---------- Nomes → funcionários ----------

interface Variant { id: string; key: string }

/** Formas de achar cada pessoa no texto: nome completo, primeiro + segundo, primeiro + último, nome preferido */
function variants(people: ProjectPerson[]): Variant[] {
  const all: Variant[] = [];
  for (const p of people) {
    const tokens = normalize(p.full_name).split(' ').filter((t) => t.length > 1 && !['de', 'da', 'do', 'dos', 'das', 'e'].includes(t));
    const keys = new Set<string>([normalize(p.full_name)]);
    if (tokens.length >= 2) {
      keys.add(`${tokens[0]} ${tokens[1]}`);
      keys.add(`${tokens[0]} ${tokens[tokens.length - 1]}`);
    }
    if (tokens.length >= 3) keys.add(tokens.slice(0, 3).join(' '));
    if (p.preferential_name && normalize(p.preferential_name).includes(' ')) keys.add(normalize(p.preferential_name));
    for (const key of keys) all.push({ id: p.id, key });
  }
  // Forma que serve para mais de uma pessoa não é usada
  const owners = new Map<string, Set<string>>();
  for (const v of all) owners.set(v.key, new Set([...(owners.get(v.key) || []), v.id]));
  return all.filter((v) => owners.get(v.key)!.size === 1).sort((a, b) => b.key.length - a.key.length);
}

export interface NameMatch { ids: string[]; leftover: string }

export function matchPeople(raw: string, people: ProjectPerson[], cache?: Variant[]): NameMatch {
  const vs = cache || variants(people);
  let hay = ` ${normalize(raw)} `;
  const ids: string[] = [];
  for (const v of vs) {
    const needle = ` ${v.key} `;
    if (hay.includes(needle)) {
      if (!ids.includes(v.id)) ids.push(v.id);
      hay = hay.split(needle).join(' ');
    }
  }
  // Apelidos de e-mail (julia.j) e palavras soltas não contam como sobra
  const leftover = hay.split(' ').filter((w) => w.length > 2 && !w.includes('.') && !['de', 'da', 'do', 'dos', 'das', 'com', 'equipe'].includes(w)).join(' ');
  return { ids, leftover };
}

export function makeMatcher(people: ProjectPerson[]) {
  const cache = variants(people);
  return (raw: string) => matchPeople(raw, people, cache);
}

// ---------- Montagem do que será gravado ----------

export interface ImportPlan {
  /** Funcionários que serão responsáveis (precisam estar na equipe) */
  assigneeIds: string[];
  phases: ProjectPhase[];
  teams: ProjectTeam[];
  tasks: Omit<ProjectTask, 'updated_at'>[];
  weekly: Omit<WeeklyItem, 'created_by'>[];
  workAreas: string[];
}

const uid = () => crypto.randomUUID();

export function buildImportPlan(
  parsed: ParsedWorkbook,
  projectId: string,
  people: ProjectPerson[],
  /** Responsável da planilha → funcionários (já revisado na prévia) */
  peopleByRaw: Record<string, string[]>,
  options: { schedule: boolean; weekly: boolean; existingAreas: string[]; existingPhases?: ProjectPhase[]; existingTeams?: ProjectTeam[] },
): ImportPlan {
  const match = makeMatcher(people);
  // Só pode ser responsável quem tem usuário no ERP (entra na equipe como Membro)
  const byId = new Map(people.map((p) => [p.id, p]));
  const canAssign = (id: string) => !!byId.get(id)?.user_id;
  const nameOf = (id: string) => byId.get(id)?.full_name || '';
  const plan: ImportPlan = { assigneeIds: [], phases: [], teams: [], tasks: [], weekly: [], workAreas: [...options.existingAreas] };

  if (options.schedule) {
    // Fases e equipes que o projeto já tem são reaproveitadas pelo nome
    const phaseIds = new Map<string, string>((options.existingPhases || []).map((p) => [normalize(p.name), p.id]));
    const teamIds = new Map<string, string>((options.existingTeams || []).map((t) => [normalize(t.name), t.id]));
    const phaseBase = (options.existingPhases || []).length;
    const teamBase = (options.existingTeams || []).length;
    parsed.schedule.forEach((r, i) => {
      let phaseId: string | null = null;
      if (r.group) {
        const k = normalize(r.group);
        if (!phaseIds.has(k)) {
          const id = uid();
          phaseIds.set(k, id);
          plan.phases.push({ id, project_id: projectId, name: r.group.slice(0, 80), color: PRESET_COLORS[(phaseBase + plan.phases.length) % PRESET_COLORS.length].key, position: phaseBase + plan.phases.length });
        }
        phaseId = phaseIds.get(k)!;
      }
      const assignees: string[] = [];
      const teams: string[] = [];
      const noLogin: string[] = [];
      for (const part of r.responsible.split(/[,;\n]/).map((s) => s.trim()).filter((s) => s && s !== '-')) {
        const m = match(part);
        if (m.ids.length && !m.leftover) {
          m.ids.forEach((id) => {
            if (!canAssign(id)) { if (!noLogin.includes(nameOf(id))) noLogin.push(nameOf(id)); return; }
            if (!assignees.includes(id)) assignees.push(id);
          });
          continue;
        }
        const k = normalize(part);
        if (!teamIds.has(k)) {
          const id = uid();
          teamIds.set(k, id);
          plan.teams.push({ id, project_id: projectId, name: part.slice(0, 120), position: teamBase + plan.teams.length });
        }
        if (!teams.includes(teamIds.get(k)!)) teams.push(teamIds.get(k)!);
      }
      plan.tasks.push({
        id: uid(),
        project_id: projectId,
        parent_id: null,
        sort_order: (i + 1) * 1000,
        name: r.title.slice(0, 300),
        phase_id: phaseId,
        start_date: r.start,
        end_date: r.end,
        is_milestone: false,
        progress: r.progress,
        priority: r.priority,
        notes: noLogin.length ? `Responsável sem usuário no ERP: ${noLogin.join(', ')}` : null,
        assignee_ids: assignees,
        team_ids: teams,
      });
    });
  }

  if (options.weekly) {
    const areaKeys = new Set(plan.workAreas.map(normalize));
    for (const r of parsed.weekly) {
      const found = peopleByRaw[r.responsible] ?? match(r.responsible).ids;
      const ids = found.filter(canAssign);
      if (r.group && !areaKeys.has(normalize(r.group))) {
        areaKeys.add(normalize(r.group));
        plan.workAreas.push(r.group);
      }
      const area = r.group ? plan.workAreas.find((a) => normalize(a) === normalize(r.group)) || r.group : null;
      plan.weekly.push({
        id: uid(),
        project_id: projectId,
        task_id: null,
        title: r.title.slice(0, 300),
        area,
        priority: r.priority,
        start_date: r.start,
        end_date: r.end,
        progress: r.progress,
        notes: ids.length === found.length && ids.length ? null : (r.responsible ? `Responsável na planilha: ${r.responsible}` : null),
        assignee_ids: ids,
      });
    }
  }
  if (!plan.workAreas.some((a) => normalize(a) === 'outro')) plan.workAreas.push('Outro');
  plan.assigneeIds = [...new Set([...plan.tasks.flatMap((t) => t.assignee_ids), ...plan.weekly.flatMap((w) => w.assignee_ids)])];
  return plan;
}
