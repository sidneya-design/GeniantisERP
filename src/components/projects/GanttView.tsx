import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ChevronDown, ExternalLink, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns3, Crosshair, Diamond, IndentDecrease,
  IndentIncrease, Pencil, Plus, Search, Trash2, Undo2,
} from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { colorHex } from '../../services/agendaService';
import {
  addDays, buildRows, diffDays, durationDays, formatBR, orderAfter, TaskRow, todayISO, toDate, toISO, workStatus,
} from '../../lib/projectSchedule';
import { ProjectTask, WORK_STATUS_LABEL, WorkStatus } from '../../types/project';
import { useConfirm } from '../common/ConfirmDialog';
import type { ProjectData } from '../../pages/ProjectDetail';
import { PeopleChips, ProgressSelect, StatusBadge, btnIcon, btnSecondary, inputClass, selectClass } from './ProjectUi';
import { TaskModal, TaskDraft } from './TaskModal';

type Zoom = 'dias' | 'semanas' | 'meses' | 'anos';
const ZOOM_PX: Record<Zoom, number> = { dias: 28, semanas: 10, meses: 3.6, anos: 1.2 };
const ZOOM_LABEL: Record<Zoom, string> = { dias: 'Dias', semanas: 'Semanas', meses: 'Meses', anos: 'Anos' };
const ROW_H = 34;
const HEADER_H = 48;
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

type TaskFields = Partial<Pick<ProjectTask, 'start_date' | 'end_date' | 'parent_id' | 'sort_order' | 'progress'>>;
interface UndoEntry { label: string; changes: { id: string; before: TaskFields }[] }
interface DragState {
  id: string;
  mode: 'move' | 'start' | 'end';
  x0: number;
  start: string;
  end: string;
  delta: number;
  moved: boolean;
}

interface Segment { start: string; days: number; label: string; weekend?: boolean }

/** Divisões da régua de tempo */
function segments(from: string, to: string, unit: 'dia' | 'semana' | 'mes' | 'trimestre' | 'ano'): Segment[] {
  const out: Segment[] = [];
  let cur = from;
  let guard = 0;
  while (cur <= to && guard < 5000) {
    guard += 1;
    const d = toDate(cur);
    let next: Date;
    let label: string;
    let weekend: boolean | undefined;
    if (unit === 'dia') {
      next = new Date(d); next.setDate(d.getDate() + 1);
      label = String(d.getDate());
      weekend = d.getDay() === 0 || d.getDay() === 6;
    } else if (unit === 'semana') {
      next = new Date(d); next.setDate(d.getDate() + (7 - ((d.getDay() + 6) % 7)));
      label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    } else if (unit === 'mes') {
      next = new Date(d.getFullYear(), d.getMonth() + 1, 1, 12);
      label = MONTHS[d.getMonth()];
    } else if (unit === 'trimestre') {
      next = new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3 + 3, 1, 12);
      label = `T${Math.floor(d.getMonth() / 3) + 1}`;
    } else {
      next = new Date(d.getFullYear() + 1, 0, 1, 12);
      label = String(d.getFullYear());
    }
    let nextIso = toISO(next);
    if (nextIso > addDays(to, 1)) nextIso = addDays(to, 1);
    out.push({ start: cur, days: diffDays(cur, nextIso), label, weekend });
    cur = nextIso;
  }
  return out;
}

const SCALE: Record<Zoom, { top: Parameters<typeof segments>[2]; bottom: Parameters<typeof segments>[2]; topLabel: (s: Segment) => string }> = {
  dias: { top: 'mes', bottom: 'dia', topLabel: (s) => `${MONTHS[toDate(s.start).getMonth()]} ${toDate(s.start).getFullYear()}` },
  semanas: { top: 'mes', bottom: 'semana', topLabel: (s) => `${MONTHS[toDate(s.start).getMonth()]} ${toDate(s.start).getFullYear()}` },
  meses: { top: 'ano', bottom: 'mes', topLabel: (s) => s.label },
  anos: { top: 'ano', bottom: 'trimestre', topLabel: (s) => s.label },
};

type ColKey = 'wbs' | 'name' | 'start' | 'end' | 'dur' | 'pct' | 'who' | 'status';
interface Col { key: ColKey; label: string; w: number }
const COLS_FULL: Col[] = [
  { key: 'wbs', label: 'EAP', w: 52 },
  { key: 'name', label: 'Nome da tarefa', w: 340 },
  { key: 'start', label: 'Início', w: 84 },
  { key: 'end', label: 'Término', w: 84 },
  { key: 'dur', label: 'Dur.', w: 52 },
  { key: 'pct', label: '%', w: 78 },
  { key: 'who', label: 'Responsáveis', w: 180 },
  { key: 'status', label: 'Situação', w: 112 },
];
const COL_MIN = 40;
const COL_MAX = 700;
const COLS_COMPACT = COLS_FULL.filter((c) => c.key === 'wbs' || c.key === 'name' || c.key === 'pct');

export const GanttView: React.FC<{
  data: ProjectData;
  myEmployeeId: string | null;
  update: (patch: Partial<ProjectData>) => void;
  reload: () => Promise<void>;
  /** Tela cheia (aba separada): ocupa a altura toda e não mostra o botão de abrir em outra aba */
  fullscreen?: boolean;
}> = ({ data, myEmployeeId, update, fullscreen = false }) => {
  const { project, level, phases, teams, tasks, links, people } = data;
  const canEditAll = level >= 3;
  const { confirm, dialog } = useConfirm();
  const prefKey = `projetos.gantt.${project.id}`;

  const pref = useMemo(() => {
    try { return JSON.parse(localStorage.getItem(prefKey) || '{}'); } catch { return {}; }
  }, [prefKey]);
  const [zoom, setZoom] = useState<Zoom>(pref.zoom || 'semanas');
  const [compact, setCompact] = useState<boolean>(pref.compact ?? (typeof window !== 'undefined' && window.innerWidth < 900));
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set(pref.collapsed || []));
  // Largura de cada coluna (arrastando a borda do cabeçalho, como no Project)
  const [widths, setWidths] = useState<Partial<Record<ColKey, number>>>(() => {
    const out: Partial<Record<ColKey, number>> = {};
    const saved = pref.widths && typeof pref.widths === 'object' ? pref.widths : {};
    for (const c of COLS_FULL) {
      const n = Number(saved[c.key]);
      if (Number.isFinite(n) && n >= COL_MIN && n <= COL_MAX) out[c.key] = Math.round(n);
    }
    return out;
  });
  useEffect(() => {
    try { localStorage.setItem(prefKey, JSON.stringify({ zoom, compact, collapsed: [...collapsed], widths })); } catch { /* sem armazenamento */ }
  }, [prefKey, zoom, compact, collapsed, widths]);

  const [search, setSearch] = useState('');
  const [phaseFilter, setPhaseFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [personFilter, setPersonFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | WorkStatus>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<TaskDraft | null>(null);
  const [undo, setUndo] = useState<UndoEntry[]>([]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const peopleMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const phaseMap = useMemo(() => new Map(phases.map((p) => [p.id, p])), [phases]);
  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const today = todayISO();

  const allRows = useMemo(() => buildRows(tasks), [tasks]);
  const rowById = useMemo(() => new Map(allRows.map((r) => [r.task.id, r])), [allRows]);

  const filtering = !!(search.trim() || phaseFilter || teamFilter || personFilter || statusFilter);
  const rows = useMemo(() => {
    let list: TaskRow[] = allRows;
    if (filtering) {
      const term = search.trim().toLowerCase();
      const person = personFilter === 'me' ? myEmployeeId : personFilter;
      const matches = (r: TaskRow) => {
        const t = r.task;
        if (term && !t.name.toLowerCase().includes(term) && !r.wbs.startsWith(term)) return false;
        if (phaseFilter && t.phase_id !== phaseFilter) return false;
        if (teamFilter && !t.team_ids.includes(teamFilter)) return false;
        if (person && !t.assignee_ids.includes(person)) return false;
        if (statusFilter && workStatus(r.start, r.end, r.progress, today) !== statusFilter) return false;
        return true;
      };
      const keep = new Set<string>();
      for (const r of allRows) {
        if (matches(r)) {
          keep.add(r.task.id);
          r.ancestors.forEach((a) => keep.add(a));
        }
      }
      list = allRows.filter((r) => keep.has(r.task.id));
    }
    return list.filter((r) => !r.ancestors.some((a) => collapsed.has(a)));
  }, [allRows, filtering, search, phaseFilter, teamFilter, personFilter, statusFilter, collapsed, myEmployeeId, today]);

  // Régua: do começo do mês da primeira tarefa até um mês depois da última
  const range = useMemo(() => {
    let first = today;
    let last = addDays(today, 60);
    for (const r of allRows) {
      if (r.start < first) first = r.start;
      if (r.end > last) last = r.end;
    }
    const f = toDate(first);
    const start = toISO(new Date(f.getFullYear(), f.getMonth(), 1, 12));
    const l = toDate(addDays(last, 30));
    const end = toISO(new Date(l.getFullYear(), l.getMonth() + 1, 0, 12));
    return { start, end, days: durationDays(start, end) };
  }, [allRows, today]);

  const px = ZOOM_PX[zoom];
  const cols: Col[] = (compact ? COLS_COMPACT : COLS_FULL).map((c) => ({ ...c, w: widths[c.key] ?? c.w }));

  const startResize = (e: React.PointerEvent, key: ColKey, w0: number) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const onMove = (ev: PointerEvent) => {
      const w = Math.max(COL_MIN, Math.min(COL_MAX, Math.round(w0 + ev.clientX - x0)));
      setWidths((prev) => ({ ...prev, [key]: w }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const resetWidth = (key: ColKey) => setWidths((prev) => { const n = { ...prev }; delete n[key]; return n; });
  const gridW = cols.reduce((n, c) => n + c.w, 0);
  const timelineW = Math.ceil(range.days * px);
  const xOf = useCallback((iso: string) => diffDays(range.start, iso) * px, [range.start, px]);

  const scale = SCALE[zoom];
  const topSegs = useMemo(() => segments(range.start, range.end, scale.top), [range, scale.top]);
  const bottomSegs = useMemo(() => segments(range.start, range.end, scale.bottom), [range, scale.bottom]);

  const scrollToDate = useCallback((iso: string) => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = Math.max(0, xOf(iso) - 120);
  }, [xOf]);
  const hasTasks = tasks.length > 0;
  useLayoutEffect(() => { scrollToDate(today); }, [zoom, hasTasks]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Alterações ----------
  const applyLocal = useCallback((changes: { id: string; fields: TaskFields }[]) => {
    const map = new Map(changes.map((c) => [c.id, c.fields]));
    update({ tasks: tasks.map((t) => (map.has(t.id) ? { ...t, ...map.get(t.id) } : t)) });
  }, [tasks, update]);

  const commit = useCallback(async (label: string, changes: { id: string; fields: TaskFields }[], record = true) => {
    if (!changes.length) return;
    const before = changes.map((c) => {
      const t = tasks.find((x) => x.id === c.id)!;
      const b: TaskFields = {};
      for (const k of Object.keys(c.fields) as (keyof TaskFields)[]) (b as any)[k] = t[k];
      return { id: c.id, before: b };
    });
    applyLocal(changes);
    setError(null);
    try {
      for (const c of changes) await ProjectService.patchTask(c.id, c.fields);
      if (record) setUndo((u) => [...u.slice(-29), { label, changes: before }]);
    } catch (e: any) {
      applyLocal(before.map((b) => ({ id: b.id, fields: b.before })));
      setError(e?.message || 'Não foi possível salvar a alteração.');
    }
  }, [tasks, applyLocal]);

  const doUndo = useCallback(async () => {
    const last = undo[undo.length - 1];
    if (!last) return;
    setUndo((u) => u.slice(0, -1));
    await commit(last.label, last.changes.map((c) => ({ id: c.id, fields: c.before })), false);
  }, [undo, commit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || editing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && canEditAll) {
        e.preventDefault();
        doUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doUndo, editing, canEditAll]);

  const siblingsOf = (t: ProjectTask) => tasks.filter((x) => x.parent_id === t.parent_id && x.id !== t.id).concat(t).sort((a, b) => a.sort_order - b.sort_order);
  const selected = selectedId ? tasks.find((t) => t.id === selectedId) || null : null;

  const indent = () => {
    if (!selected) return;
    const sibs = siblingsOf(selected);
    const i = sibs.findIndex((s) => s.id === selected.id);
    if (i <= 0) return;
    const parent = sibs[i - 1];
    const kids = tasks.filter((t) => t.parent_id === parent.id);
    const order = kids.length ? Math.max(...kids.map((k) => k.sort_order)) + 1000 : 1000;
    setCollapsed((c) => { const n = new Set(c); n.delete(parent.id); return n; });
    commit('Avançar', [{ id: selected.id, fields: { parent_id: parent.id, sort_order: order } }]);
  };

  const outdent = () => {
    if (!selected?.parent_id) return;
    const parent = tasks.find((t) => t.id === selected.parent_id);
    if (!parent) return;
    const sibs = tasks.filter((t) => t.parent_id === parent.parent_id);
    commit('Recuar', [{ id: selected.id, fields: { parent_id: parent.parent_id, sort_order: orderAfter(sibs, parent.id) } }]);
  };

  const move = (dir: -1 | 1) => {
    if (!selected) return;
    const sibs = siblingsOf(selected);
    const i = sibs.findIndex((s) => s.id === selected.id);
    const other = sibs[i + dir];
    if (!other) return;
    const a = selected.sort_order;
    const b = other.sort_order === a ? a + dir : other.sort_order;
    commit(dir < 0 ? 'Subir' : 'Descer', [
      { id: selected.id, fields: { sort_order: b } },
      { id: other.id, fields: { sort_order: a } },
    ]);
  };

  const newTask = (milestone = false) => {
    const after = selected;
    const parentId = after ? after.parent_id : null;
    const sibs = tasks.filter((t) => t.parent_id === parentId);
    const start = after ? (rowById.get(after.id)?.start || today) : today;
    setEditing({
      task: null,
      defaults: {
        project_id: project.id, parent_id: parentId, sort_order: orderAfter(sibs, after?.id ?? (sibs.length ? sibs.sort((a, b) => a.sort_order - b.sort_order)[sibs.length - 1].id : null)),
        name: '', phase_id: after?.phase_id ?? null, start_date: start, end_date: milestone ? start : addDays(start, 6), is_milestone: milestone,
        progress: 0, priority: null, notes: null, assignee_ids: [], team_ids: after?.team_ids ?? [],
      },
    });
  };

  const removeSelected = async () => {
    if (!selected) return;
    const kids = allRows.filter((r) => r.ancestors.includes(selected.id)).length;
    const ok = await confirm({
      title: `Excluir "${selected.name}"?`,
      message: kids ? `As ${kids} subtarefa(s) dentro dela também serão excluídas. Isso não pode ser desfeito.` : 'Isso não pode ser desfeito.',
      confirmLabel: 'Excluir', tone: 'rose',
    });
    if (!ok) return;
    try {
      await ProjectService.removeTask(selected.id);
      const gone = new Set([selected.id, ...allRows.filter((r) => r.ancestors.includes(selected.id)).map((r) => r.task.id)]);
      update({ tasks: tasks.filter((t) => !gone.has(t.id)), links: links.filter((l) => !gone.has(l.predecessor_id) && !gone.has(l.successor_id)) });
      setSelectedId(null);
      setUndo([]);
    } catch (e: any) {
      setError(e?.message || 'Não foi possível excluir.');
    }
  };

  // Equipes de que a pessoa é integrante ou responsável: pode atualizar o % das atividades delas
  const myTeamIds = useMemo(() => new Set(teams.filter((tm) => !!myEmployeeId && ((tm.member_ids || []).includes(myEmployeeId) || tm.leader_employee_id === myEmployeeId)).map((tm) => tm.id)), [teams, myEmployeeId]);
  const canProgress = (t: ProjectTask) => canEditAll || (level >= 2 && !!myEmployeeId && (t.assignee_ids.includes(myEmployeeId) || t.team_ids.some((id) => myTeamIds.has(id))));

  const setProgress = async (t: ProjectTask, value: number) => {
    const before = t.progress;
    applyLocal([{ id: t.id, fields: { progress: value } }]);
    try {
      if (canEditAll) await ProjectService.patchTask(t.id, { progress: value });
      else await ProjectService.setTaskProgress(t.id, value);
    } catch (e: any) {
      applyLocal([{ id: t.id, fields: { progress: before } }]);
      setError(e?.message || 'Não foi possível salvar o percentual.');
    }
  };

  // ---------- Arrastar barras ----------
  const onBarDown = (e: React.PointerEvent, r: TaskRow) => {
    setSelectedId(r.task.id);
    if (!canEditAll || r.hasChildren || e.button !== 0) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const off = e.clientX - rect.left;
    const edge = Math.min(8, rect.width / 4);
    const mode: DragState['mode'] = r.task.is_milestone ? 'move' : off < edge ? 'start' : off > rect.width - edge ? 'end' : 'move';
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id: r.task.id, mode, x0: e.clientX, start: r.start, end: r.end, delta: 0, moved: false });
  };
  const onBarMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const delta = Math.round((e.clientX - drag.x0) / px);
    if (delta !== drag.delta || (!drag.moved && Math.abs(e.clientX - drag.x0) > 3)) {
      setDrag({ ...drag, delta, moved: drag.moved || Math.abs(e.clientX - drag.x0) > 3 });
    }
  };
  const dragDates = (d: DragState) => {
    if (d.mode === 'move') return { start: addDays(d.start, d.delta), end: addDays(d.end, d.delta) };
    if (d.mode === 'start') { const s = addDays(d.start, d.delta); return { start: s > d.end ? d.end : s, end: d.end }; }
    const en = addDays(d.end, d.delta);
    return { start: d.start, end: en < d.start ? d.start : en };
  };
  const onBarUp = () => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (!d.moved || d.delta === 0) return;
    const { start, end } = dragDates(d);
    commit(d.mode === 'move' ? 'Mover' : 'Mudar duração', [{ id: d.id, fields: { start_date: start, end_date: end } }]);
  };

  // ---------- Desenho ----------
  const visibleIndex = useMemo(() => new Map(rows.map((r, i) => [r.task.id, i])), [rows]);
  const datesOf = (r: TaskRow) => (drag && drag.id === r.task.id ? dragDates(drag) : { start: r.start, end: r.end });

  const linkPaths = useMemo(() => links.flatMap((l) => {
    const a = rowById.get(l.predecessor_id);
    const b = rowById.get(l.successor_id);
    const ia = visibleIndex.get(l.predecessor_id);
    const ib = visibleIndex.get(l.successor_id);
    if (!a || !b || ia === undefined || ib === undefined) return [];
    const da = drag?.id === a.task.id ? dragDates(drag) : { start: a.start, end: a.end };
    const db = drag?.id === b.task.id ? dragDates(drag) : { start: b.start, end: b.end };
    const x1 = xOf(da.end) + px;
    const y1 = ia * ROW_H + ROW_H / 2;
    const x2 = xOf(db.start);
    const y2 = ib * ROW_H + ROW_H / 2;
    const late = db.start <= addDays(da.end, l.lag_days);
    const mid = Math.max(x1 + 6, x2 - 8);
    const d = x2 - 8 >= x1 + 6
      ? `M${x1},${y1} H${mid} V${y2} H${x2 - 1}`
      : `M${x1},${y1} H${x1 + 6} V${y1 + (y2 > y1 ? ROW_H / 2 : -ROW_H / 2)} H${x2 - 8} V${y2} H${x2 - 1}`;
    return [{ id: l.id, d, late, x2, y2 }];
  }), [links, rowById, visibleIndex, xOf, px, drag]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const parentIds = useMemo(() => allRows.filter((r) => r.hasChildren).map((r) => r.task.id), [allRows]);

  const cell = (r: TaskRow, key: ColKey) => {
    const t = r.task;
    const st = workStatus(r.start, r.end, r.progress, today);
    switch (key) {
      case 'wbs': return <span className="text-slate-400 tabular-nums">{r.wbs}</span>;
      case 'name':
        return (
          <span className="flex items-center min-w-0" style={{ paddingLeft: r.depth * 16 }}>
            {r.hasChildren ? (
              <button type="button" onClick={(e) => { e.stopPropagation(); toggle(t.id); }} className="p-0.5 -ml-1 mr-0.5 text-slate-500 hover:text-slate-900" aria-label={collapsed.has(t.id) ? 'Expandir' : 'Recolher'}>
                {collapsed.has(t.id) ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            ) : <span className="w-3.5 mr-0.5 shrink-0" />}
            {t.is_milestone && <Diamond className="w-3 h-3 mr-1 shrink-0 text-slate-700 fill-slate-700" />}
            <span className={`truncate ${r.hasChildren ? 'font-semibold text-slate-900' : 'text-slate-700'}`} title={t.name}>{t.name}</span>
          </span>
        );
      case 'start': return <span className="tabular-nums text-slate-700">{formatBR(r.start)}</span>;
      case 'end': return <span className={`tabular-nums ${st === 'atrasado' ? 'text-rose-600 font-medium' : 'text-slate-700'}`}>{formatBR(r.end)}</span>;
      case 'dur': return <span className="tabular-nums">{t.is_milestone ? '0d' : `${durationDays(r.start, r.end)}d`}</span>;
      case 'pct':
        return !r.hasChildren && canProgress(t)
          ? <ProgressSelect value={t.progress} onChange={(v) => setProgress(t, v)} className="w-full" />
          : <span className="tabular-nums font-medium">{Math.round(r.progress)}%</span>;
      case 'who': {
        const teamNames = t.team_ids.map((id) => teamMap.get(id)?.name).filter(Boolean) as string[];
        const personNames = t.assignee_ids.map((id) => peopleMap.get(id)?.full_name || '?');
        const all = [...teamNames, ...personNames];
        if (!all.length) return <span className="text-slate-300">—</span>;
        return (
          <span className="flex items-center gap-1.5 min-w-0" title={all.join('\n')}>
            {t.assignee_ids.length > 0 && <PeopleChips ids={t.assignee_ids} people={peopleMap} max={2} />}
            {teamNames.length > 0 && <span className="truncate text-slate-600">{teamNames.join(', ')}</span>}
          </span>
        );
      }
      case 'status': return <StatusBadge status={st} small />;
      default: return null;
    }
  };

  const projectHex = colorHex(project.color);
  const bodyH = rows.length * ROW_H;
  const todayX = today >= range.start && today <= range.end ? xOf(today) : null;

  return (
    <div className="space-y-3">
      {dialog}
      {/* Barra de ferramentas */}
      <div className="bg-white rounded-xl border border-slate-200 p-2 flex flex-wrap items-center gap-2">
        {canEditAll && (
          <>
            <button className={btnSecondary} onClick={() => newTask(false)}><Plus className="w-4 h-4" /> Tarefa</button>
            <button className={btnSecondary} onClick={() => newTask(true)} title="Marco (data importante, sem duração)"><Diamond className="w-4 h-4" /> Marco</button>
            <span className="w-px h-6 bg-slate-200 mx-1" />
            <button className={btnIcon} onClick={outdent} disabled={!selected?.parent_id} title="Recuar (sair da tarefa-resumo)"><IndentDecrease className="w-4 h-4" /></button>
            <button className={btnIcon} onClick={indent} disabled={!selected} title="Avançar (virar subtarefa da tarefa de cima)"><IndentIncrease className="w-4 h-4" /></button>
            <button className={btnIcon} onClick={() => move(-1)} disabled={!selected} title="Subir"><ArrowUp className="w-4 h-4" /></button>
            <button className={btnIcon} onClick={() => move(1)} disabled={!selected} title="Descer"><ArrowDown className="w-4 h-4" /></button>
            <button className={btnIcon} onClick={() => selected && setEditing({ task: selected })} disabled={!selected} title="Editar"><Pencil className="w-4 h-4" /></button>
            <button className={`${btnIcon} hover:text-rose-600`} onClick={removeSelected} disabled={!selected} title="Excluir"><Trash2 className="w-4 h-4" /></button>
            <button className={btnIcon} onClick={doUndo} disabled={!undo.length} title={undo.length ? `Desfazer: ${undo[undo.length - 1].label} (Ctrl+Z)` : 'Desfazer'}><Undo2 className="w-4 h-4" /></button>
            <span className="w-px h-6 bg-slate-200 mx-1" />
          </>
        )}
        <button className={btnIcon} onClick={() => setCollapsed(new Set())} title="Expandir tudo"><ChevronsUpDown className="w-4 h-4" /></button>
        <button className={btnIcon} onClick={() => setCollapsed(new Set(parentIds))} title="Recolher tudo"><ChevronsDownUp className="w-4 h-4" /></button>
        <button className={btnIcon} onClick={() => setCompact((c) => !c)} title={compact ? 'Mostrar todas as colunas' : 'Só EAP, nome e %'}><Columns3 className="w-4 h-4" /></button>
        {Object.keys(widths).length > 0 && (
          <button className="text-xs text-blue-600 hover:underline" onClick={() => setWidths({})} title="Volta todas as colunas à largura padrão">Larguras padrão</button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {!fullscreen && (
            <a className={btnSecondary} href={`/projetos/${encodeURIComponent(project.id)}/gantt`} target="_blank" rel="noopener noreferrer" title="Abre o Gantt em tela cheia numa nova aba do navegador">
              <ExternalLink className="w-4 h-4" /> Abrir em outra aba
            </a>
          )}
          <button className={btnSecondary} onClick={() => scrollToDate(today)}><Crosshair className="w-4 h-4" /> Hoje</button>
          <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden">
            {(Object.keys(ZOOM_PX) as Zoom[]).map((z) => (
              <button key={z} onClick={() => setZoom(z)} className={`px-2.5 py-1.5 text-xs font-medium ${zoom === z ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{ZOOM_LABEL[z]}</button>
            ))}
          </div>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap gap-2">
        <div className="relative w-full sm:w-64 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar tarefa ou EAP…" className={`${inputClass} pl-9 py-1.5`} />
        </div>
        <select value={phaseFilter} onChange={(e) => setPhaseFilter(e.target.value)} className={`${selectClass}`}>
          <option value="">Todas as fases</option>
          {phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {teams.length > 0 && (
          <select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)} className={`${selectClass}`}>
            <option value="">Todas as equipes</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} className={`${selectClass}`}>
          <option value="">Todas as pessoas</option>
          {myEmployeeId && <option value="me">Minhas tarefas</option>}
          {people.filter((p) => tasks.some((t) => t.assignee_ids.includes(p.id))).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as WorkStatus | '')} className={`${selectClass}`}>
          <option value="">Todas as situações</option>
          {(Object.keys(WORK_STATUS_LABEL) as WorkStatus[]).map((s) => <option key={s} value={s}>{WORK_STATUS_LABEL[s]}</option>)}
        </select>
      </div>

      {error && <p className="text-sm text-rose-600">{error}</p>}

      {tasks.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
          O cronograma está vazio. {canEditAll ? 'Crie a primeira tarefa ou importe a planilha.' : ''}
        </div>
      ) : (
        <div ref={scrollRef} className="scroll-roomy bg-white rounded-xl border border-slate-200 overflow-auto select-none" style={{ maxHeight: fullscreen ? 'calc(100vh - 210px)' : 'calc(100vh - 300px)', minHeight: 360 }}>
          <div style={{ width: gridW + timelineW, position: 'relative' }}>
            {/* Cabeçalho */}
            <div className="sticky top-0 z-30 flex bg-white border-b border-slate-200" style={{ height: HEADER_H }}>
              <div className="sticky left-0 z-40 bg-slate-50 border-r border-slate-200 flex items-end text-[11px] font-semibold text-slate-500 uppercase" style={{ width: gridW, minWidth: gridW }}>
                {cols.map((c) => (
                  <div key={c.key} className="relative px-2 pb-1.5 truncate shrink-0" style={{ width: c.w, minWidth: c.w }} title={c.label}>
                    {c.label}
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Ajustar largura da coluna ${c.label}`}
                      title="Arraste para ajustar a largura · dois cliques volta ao padrão"
                      className="absolute top-0 right-0 h-full w-2 cursor-col-resize border-r border-slate-200 hover:border-blue-500 hover:bg-blue-100/60"
                      onPointerDown={(e) => startResize(e, c.key, c.w)}
                      onDoubleClick={() => resetWidth(c.key)}
                    />
                  </div>
                ))}
              </div>
              <div className="relative" style={{ width: timelineW }}>
                {topSegs.map((s) => (
                  <div key={`t${s.start}`} className="absolute top-0 h-6 border-l border-slate-200 px-1.5 text-xs font-semibold text-slate-600 truncate leading-6" style={{ left: xOf(s.start), width: s.days * px }}>
                    {scale.topLabel(s)}
                  </div>
                ))}
                {bottomSegs.map((s) => (
                  <div key={`b${s.start}`} className={`absolute top-6 h-6 border-l border-t border-slate-100 text-[10px] text-slate-500 text-center leading-6 overflow-hidden ${s.weekend ? 'bg-slate-50' : ''}`} style={{ left: xOf(s.start), width: s.days * px }}>
                    {s.days * px >= 14 ? s.label : ''}
                  </div>
                ))}
              </div>
            </div>

            {/* Corpo */}
            <div className="relative" style={{ height: bodyH }}>
              {/* Grade de fundo */}
              <div className="absolute top-0 pointer-events-none" style={{ left: gridW, width: timelineW, height: bodyH }}>
                {bottomSegs.map((s) => (
                  <div key={s.start} className={`absolute top-0 bottom-0 border-l ${s.weekend ? 'bg-slate-50 border-slate-100' : 'border-slate-100'}`} style={{ left: xOf(s.start), width: s.days * px }} />
                ))}
                {todayX !== null && <div className="absolute top-0 bottom-0 w-0.5 bg-rose-500/70 z-[4]" style={{ left: todayX + px / 2 }} title="Hoje" />}
              </div>

              {/* Dependências */}
              <svg className="absolute top-0 pointer-events-none z-[5]" style={{ left: gridW }} width={timelineW} height={bodyH}>
                <defs>
                  <marker id="gantt-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#64748b" /></marker>
                  <marker id="gantt-arrow-late" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#e11d48" /></marker>
                </defs>
                {linkPaths.map((p) => (
                  <path key={p.id} d={p.d} fill="none" stroke={p.late ? '#e11d48' : '#64748b'} strokeWidth={1.25} markerEnd={`url(#${p.late ? 'gantt-arrow-late' : 'gantt-arrow'})`} />
                ))}
              </svg>

              {rows.map((r, i) => {
                const t = r.task;
                const isSel = t.id === selectedId;
                const { start, end } = datesOf(r);
                const x = xOf(start);
                const w = Math.max(px, durationDays(start, end) * px);
                const hex = t.phase_id ? colorHex(phaseMap.get(t.phase_id)?.color) : projectHex;
                const st = workStatus(start, end, r.progress, today);
                const tip = `${r.wbs} ${t.name}\n${formatBR(start)} – ${formatBR(end)} · ${Math.round(r.progress)}% · ${WORK_STATUS_LABEL[st]}`;
                return (
                  <div
                    key={t.id}
                    className={`absolute left-0 flex border-b border-slate-100 ${isSel ? 'bg-blue-50/70' : 'hover:bg-slate-50/70'}`}
                    style={{ top: i * ROW_H, height: ROW_H, width: gridW + timelineW }}
                    onClick={() => setSelectedId(t.id)}
                    onDoubleClick={() => setEditing({ task: t })}
                  >
                    <div className={`sticky left-0 z-20 flex items-center text-xs border-r border-slate-200 ${isSel ? 'bg-blue-50' : 'bg-white'}`} style={{ width: gridW, minWidth: gridW }}>
                      {cols.map((c) => <div key={c.key} className="px-2 truncate flex items-center shrink-0 overflow-hidden" style={{ width: c.w, minWidth: c.w, maxWidth: c.w }}>{cell(r, c.key)}</div>)}
                    </div>
                    <div className="relative" style={{ width: timelineW }}>
                      {t.is_milestone ? (
                        <div
                          className={`absolute z-[6] ${canEditAll ? 'cursor-grab' : ''}`}
                          style={{ left: x + px / 2 - 8, top: ROW_H / 2 - 8, width: 16, height: 16 }}
                          title={tip}
                          onPointerDown={(e) => onBarDown(e, r)} onPointerMove={onBarMove} onPointerUp={onBarUp}
                        >
                          <div className="w-3 h-3 rotate-45 m-0.5 border border-white shadow" style={{ background: r.progress >= 100 ? '#059669' : '#1e293b' }} />
                        </div>
                      ) : r.hasChildren ? (
                        <div className="absolute z-[6]" style={{ left: x, width: w, top: ROW_H / 2 - 4, height: 8 }} title={tip}>
                          <div className="absolute inset-0 bg-slate-700 rounded-sm" />
                          <div className="absolute inset-y-0 left-0 bg-slate-900 rounded-sm" style={{ width: `${r.progress}%` }} />
                          <div className="absolute -bottom-1 left-0 w-0 h-0 border-l-[5px] border-r-[5px] border-t-[5px] border-transparent border-t-slate-700" style={{ marginLeft: -5 }} />
                          <div className="absolute -bottom-1 right-0 w-0 h-0 border-l-[5px] border-r-[5px] border-t-[5px] border-transparent border-t-slate-700" style={{ marginRight: -5 }} />
                        </div>
                      ) : (
                        <div
                          className={`absolute z-[6] rounded-md overflow-hidden ${canEditAll ? 'cursor-grab active:cursor-grabbing' : ''} ${st === 'atrasado' ? 'ring-2 ring-rose-500' : ''} ${isSel ? 'shadow-md' : ''}`}
                          style={{ left: x, width: w, top: ROW_H / 2 - 9, height: 18, background: `${hex}40`, border: `1px solid ${hex}` }}
                          title={tip}
                          onPointerDown={(e) => onBarDown(e, r)} onPointerMove={onBarMove} onPointerUp={onBarUp}
                        >
                          <div className="h-full" style={{ width: `${r.progress}%`, background: hex }} />
                        </div>
                      )}
                      <span
                        className="absolute z-[6] text-[11px] text-slate-600 whitespace-nowrap pointer-events-none"
                        style={{ left: (t.is_milestone ? x + px / 2 + 10 : x + w + 6), top: ROW_H / 2 - 8, lineHeight: '16px' }}
                      >
                        {drag?.id === t.id && drag.moved ? `${formatBR(start)} – ${formatBR(end)}` : (t.is_milestone ? `${t.name} · ${formatBR(start)}` : t.name)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <p className="text-xs text-slate-400">
        {canEditAll
          ? 'Dica: arraste a borda do cabeçalho para ajustar a largura das colunas. Clique numa linha para selecionar, dê dois cliques para editar, arraste a barra para mudar as datas (as pontas mudam a duração). Ctrl+Z desfaz.'
          : 'Dê dois cliques numa tarefa para ver os detalhes. Você pode atualizar o % das tarefas em que é responsável ou que são da sua equipe.'}
      </p>

      {editing && (
        <TaskModal
          data={data}
          draft={editing}
          canEditAll={canEditAll}
          canProgress={editing.task ? canProgress(editing.task) : canEditAll}
          isSummary={!!editing.task && !!rowById.get(editing.task.id)?.hasChildren}
          summaryDates={editing.task ? rowById.get(editing.task.id) : undefined}
          onClose={() => setEditing(null)}
          onPhaseCreated={(p) => update({ phases: [...phases, p] })}
          onMembersChanged={(m) => update({ members: m })}
          onSaved={(task, newLinks) => {
            const exists = tasks.some((t) => t.id === task.id);
            update({ tasks: exists ? tasks.map((t) => (t.id === task.id ? task : t)) : [...tasks, task], ...(newLinks ? { links: newLinks } : {}) });
            setSelectedId(task.id);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
};
