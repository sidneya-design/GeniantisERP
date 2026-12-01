import React, { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, CopyPlus, Link2, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { addDays, buildRows, formatBR, formatShort, todayISO, weekStart, workStatus } from '../../lib/projectSchedule';
import { PRIORITY_LABEL, WeeklyInput, WeeklyItem, WORK_STATUS_LABEL, WorkStatus } from '../../types/project';
import { useConfirm } from '../common/ConfirmDialog';
import type { ProjectData } from '../../pages/ProjectDetail';
import { PeopleChips, ProgressBar, ProgressSelect, StatusBadge, btnIcon, btnPrimary, btnSecondary, inputClass, selectClass, shortName } from './ProjectUi';
import { WeeklyModal } from './WeeklyModal';

const PRIORITY_STYLE = { alta: 'text-rose-700 bg-rose-50', media: 'text-amber-700 bg-amber-50', baixa: 'text-slate-600 bg-slate-100' };
const NO_ONE = '__ninguem__';

export const WeeklyView: React.FC<{
  data: ProjectData;
  myEmployeeId: string | null;
  myUserId: string | null;
  update: (patch: Partial<ProjectData>) => void;
}> = ({ data, myEmployeeId, myUserId, update }) => {
  const { project, level, weekly, people, tasks } = data;
  const canEditAll = level >= 3;
  const canAdd = level >= 2;
  const { confirm, dialog } = useConfirm();
  const today = todayISO();

  const [ws, setWs] = useState(weekStart(today));
  const we = addDays(ws, 6);
  const hasMine = !!myEmployeeId && weekly.some((w) => w.assignee_ids.includes(myEmployeeId));
  const [scope, setScope] = useState<'minhas' | 'todas'>(hasMine && !canEditAll ? 'minhas' : 'todas');
  const [groupByPerson, setGroupByPerson] = useState(true);
  const [search, setSearch] = useState('');
  const [area, setArea] = useState('');
  const [status, setStatus] = useState<'' | WorkStatus>('');
  const [person, setPerson] = useState('');
  const [editing, setEditing] = useState<{ item: WeeklyItem | null; defaults: WeeklyInput } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const peopleMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  // Quem pode ser responsável: Membro ou acima na equipe
  const assignable = useMemo(() => new Set(data.members.filter((m) => m.level >= 2 && m.employee_id).map((m) => m.employee_id!)), [data.members]);
  const wbs = useMemo(() => new Map(buildRows(tasks).map((r) => [r.task.id, `${r.wbs} · ${r.task.name}`])), [tasks]);

  const canEdit = (w: WeeklyItem) => canEditAll || (level >= 2 && (w.created_by === myUserId || (!!myEmployeeId && w.assignee_ids.includes(myEmployeeId))));

  const inWeek = (w: WeeklyItem, from: string, to: string) => w.start_date <= to && w.end_date >= from;

  const items = useMemo(() => {
    const t = search.trim().toLowerCase();
    return weekly.filter((w) => {
      if (!inWeek(w, ws, we)) return false;
      if (scope === 'minhas' && !(myEmployeeId && w.assignee_ids.includes(myEmployeeId))) return false;
      if (person && !(person === NO_ONE ? w.assignee_ids.length === 0 : w.assignee_ids.includes(person))) return false;
      if (area && w.area !== area) return false;
      if (status && workStatus(w.start_date, w.end_date, w.progress, today) !== status) return false;
      if (t && !w.title.toLowerCase().includes(t) && !(w.notes || '').toLowerCase().includes(t)) return false;
      return true;
    });
  }, [weekly, ws, we, scope, myEmployeeId, person, area, status, search, today]);

  // Semana mais próxima (a partir de hoje, senão a última) que tem atividades no escopo escolhido
  const nearest = useMemo(() => {
    const mine = weekly.filter((w) => scope !== 'minhas' || (myEmployeeId && w.assignee_ids.includes(myEmployeeId)));
    const ahead = mine.filter((w) => w.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
    const past = mine.filter((w) => w.end_date < today).sort((a, b) => b.end_date.localeCompare(a.end_date))[0];
    const pick = ahead || past;
    if (!pick) return null;
    const d = pick.start_date > today ? pick.start_date : pick.end_date < today ? pick.start_date : today;
    return weekStart(d) === ws ? null : d;
  }, [weekly, scope, myEmployeeId, today, ws]);

  const stats = useMemo(() => {
    const done = items.filter((w) => w.progress >= 100).length;
    const late = items.filter((w) => workStatus(w.start_date, w.end_date, w.progress, today) === 'atrasado').length;
    const avg = items.length ? Math.round(items.reduce((n, w) => n + w.progress, 0) / items.length) : 0;
    return { total: items.length, done, late, avg };
  }, [items, today]);

  const groups = useMemo(() => {
    if (!groupByPerson) return [{ key: 'all', label: '', items }];
    const map = new Map<string, WeeklyItem[]>();
    for (const w of items) {
      const keys = w.assignee_ids.length ? w.assignee_ids : [NO_ONE];
      for (const k of keys) {
        if (scope === 'minhas' && k !== myEmployeeId) continue;
        if (person && person !== NO_ONE && k !== person) continue;
        map.set(k, [...(map.get(k) || []), w]);
      }
    }
    return [...map.entries()]
      .map(([key, list]) => ({ key, label: key === NO_ONE ? 'Sem responsável' : peopleMap.get(key)?.full_name || '(funcionário removido)', items: list }))
      .sort((a, b) => (a.key === myEmployeeId ? -1 : b.key === myEmployeeId ? 1 : a.key === NO_ONE ? 1 : b.key === NO_ONE ? -1 : a.label.localeCompare(b.label)));
  }, [groupByPerson, items, peopleMap, myEmployeeId, scope, person]);

  const peopleInProject = useMemo(() => {
    const ids = new Set(weekly.flatMap((w) => w.assignee_ids));
    return people.filter((p) => ids.has(p.id));
  }, [weekly, people]);

  const newItem = () => setEditing({
    item: null,
    defaults: {
      project_id: project.id, task_id: null, title: '', area: null, priority: null,
      start_date: ws, end_date: addDays(ws, 4), progress: 0, notes: null,
      assignee_ids: myEmployeeId && assignable.has(myEmployeeId) ? [myEmployeeId] : [],
    },
  });

  const saveLocal = (item: WeeklyItem) => {
    const exists = weekly.some((w) => w.id === item.id);
    update({ weekly: exists ? weekly.map((w) => (w.id === item.id ? item : w)) : [item, ...weekly] });
  };

  const setProgress = async (w: WeeklyItem, value: number) => {
    const before = w.progress;
    update({ weekly: weekly.map((x) => (x.id === w.id ? { ...x, progress: value } : x)) });
    try {
      await ProjectService.patchWeekly(w.id, { progress: value });
    } catch (e: any) {
      update({ weekly: weekly.map((x) => (x.id === w.id ? { ...x, progress: before } : x)) });
      setError(e?.message || 'Não foi possível salvar o percentual.');
    }
  };

  const remove = async (w: WeeklyItem) => {
    if (!(await confirm({ title: 'Excluir atividade?', message: w.title, confirmLabel: 'Excluir', tone: 'rose' }))) return;
    try {
      await ProjectService.removeWeekly(w.id);
      update({ weekly: weekly.filter((x) => x.id !== w.id) });
    } catch (e: any) {
      setError(e?.message || 'Não foi possível excluir.');
    }
  };

  /** Copia para esta semana o que ficou pendente na semana anterior */
  const copyPending = async () => {
    const pws = addDays(ws, -7);
    const pwe = addDays(ws, -1);
    const sameKey = (w: Pick<WeeklyItem, 'title' | 'assignee_ids'>) => `${w.title.trim().toLowerCase()}|${[...w.assignee_ids].sort().join(',')}`;
    const existing = new Set(weekly.filter((w) => inWeek(w, ws, we)).map(sameKey));
    const pending = weekly.filter((w) =>
      inWeek(w, pws, pwe) && w.end_date < ws && w.progress < 100 && !existing.has(sameKey(w))
      && (scope === 'todas' && canEditAll ? true : !!myEmployeeId && w.assignee_ids.includes(myEmployeeId)));
    if (!pending.length) {
      setError(`Nada pendente na semana de ${formatShort(pws)} a ${formatShort(pwe)} para copiar.`);
      return;
    }
    const ok = await confirm({
      title: `Copiar ${pending.length} atividade(s) pendente(s)?`,
      message: `As atividades não concluídas da semana de ${formatShort(pws)} a ${formatShort(pwe)} ${scope === 'todas' && canEditAll ? 'de todos' : 'suas'} serão copiadas para esta semana com o % atual. As da semana anterior continuam lá como histórico.`,
      confirmLabel: 'Copiar',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const created: WeeklyItem[] = [];
      for (const w of pending) {
        created.push(await ProjectService.saveWeekly({
          project_id: project.id, task_id: w.task_id, title: w.title, area: w.area, priority: w.priority,
          start_date: ws, end_date: addDays(ws, 4), progress: w.progress, notes: w.notes, assignee_ids: w.assignee_ids.filter((id) => assignable.has(id)),
        }));
      }
      update({ weekly: [...created, ...weekly] });
    } catch (e: any) {
      setError(e?.message || 'Não foi possível copiar as atividades.');
    } finally {
      setBusy(false);
    }
  };

  const row = (w: WeeklyItem) => {
    const st = workStatus(w.start_date, w.end_date, w.progress, today);
    const editable = canEdit(w);
    return (
      <tr key={w.id} className="border-t border-slate-100 hover:bg-slate-50/60 align-top">
        <td className="px-3 py-2">
          <button type="button" className="text-left text-sm text-slate-800 hover:text-blue-700" onClick={() => setEditing({ item: w, defaults: w })}>{w.title}</button>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11px] text-slate-500">
            {w.task_id && wbs.get(w.task_id) && <span className="inline-flex items-center gap-0.5 truncate max-w-[280px]" title={wbs.get(w.task_id)}><Link2 className="w-3 h-3" /> {wbs.get(w.task_id)}</span>}
            {w.notes && <span className="truncate max-w-[280px]" title={w.notes}>{w.notes}</span>}
          </div>
        </td>
        <td className="px-3 py-2 hidden md:table-cell">{w.area ? <span className="text-xs text-slate-600">{w.area}</span> : <span className="text-slate-300">—</span>}</td>
        <td className="px-3 py-2 hidden sm:table-cell">{w.priority ? <span className={`text-xs px-1.5 py-0.5 rounded ${PRIORITY_STYLE[w.priority]}`}>{PRIORITY_LABEL[w.priority]}</span> : <span className="text-slate-300">—</span>}</td>
        <td className="px-3 py-2 text-xs text-slate-600 whitespace-nowrap hidden lg:table-cell">{formatShort(w.start_date)} – {formatShort(w.end_date)}</td>
        <td className="px-3 py-2 hidden md:table-cell"><PeopleChips ids={w.assignee_ids} people={peopleMap} /></td>
        <td className="px-3 py-2 w-28">
          {editable ? <ProgressSelect value={w.progress} onChange={(v) => setProgress(w, v)} /> : <span className="text-xs font-medium">{w.progress}%</span>}
          <ProgressBar value={w.progress} className="mt-1 w-16" />
        </td>
        <td className="px-3 py-2"><StatusBadge status={st} small /></td>
        <td className="px-2 py-2 whitespace-nowrap text-right">
          {editable && (
            <>
              <button className={btnIcon} onClick={() => setEditing({ item: w, defaults: w })} title="Editar"><Pencil className="w-4 h-4" /></button>
              <button className={`${btnIcon} hover:text-rose-600`} onClick={() => remove(w)} title="Excluir"><Trash2 className="w-4 h-4" /></button>
            </>
          )}
        </td>
      </tr>
    );
  };

  const isThisWeek = ws === weekStart(today);

  return (
    <div className="space-y-3">
      {dialog}
      <div className="bg-white rounded-xl border border-slate-200 p-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button className={btnIcon} onClick={() => setWs(addDays(ws, -7))} title="Semana anterior"><ChevronLeft className="w-5 h-5" /></button>
          <div className="px-2 text-sm font-semibold text-slate-800 whitespace-nowrap">
            <CalendarDays className="w-4 h-4 inline -mt-0.5 mr-1 text-slate-500" />
            Semana de {formatShort(ws)} a {formatBR(we)}
          </div>
          <button className={btnIcon} onClick={() => setWs(addDays(ws, 7))} title="Próxima semana"><ChevronRight className="w-5 h-5" /></button>
          {!isThisWeek && <button className="text-xs text-blue-600 hover:underline ml-1" onClick={() => setWs(weekStart(today))}>Esta semana</button>}
          <input type="date" className="ml-1 text-xs border border-slate-300 rounded-md px-1.5 py-1" value={ws} onChange={(e) => e.target.value && setWs(weekStart(e.target.value))} title="Ir para a semana de…" />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden">
            {myEmployeeId && <button onClick={() => setScope('minhas')} className={`px-3 py-1.5 text-xs font-medium ${scope === 'minhas' ? 'bg-slate-800 text-white' : 'bg-white text-slate-600'}`}>Minhas</button>}
            <button onClick={() => setScope('todas')} className={`px-3 py-1.5 text-xs font-medium ${scope === 'todas' ? 'bg-slate-800 text-white' : 'bg-white text-slate-600'}`}>Todas</button>
          </div>
          {canAdd && <button className={btnSecondary} onClick={copyPending} disabled={busy} title="Copiar para esta semana o que não foi concluído na semana anterior"><CopyPlus className="w-4 h-4" /> Trazer pendentes</button>}
          {canAdd && <button className={btnPrimary} onClick={newItem}><Plus className="w-4 h-4" /> Atividade</button>}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative w-full sm:w-60">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar…" className={`${inputClass} pl-9 py-1.5`} />
        </div>
        {scope === 'todas' && (
          <select value={person} onChange={(e) => setPerson(e.target.value)} className={`${selectClass}`}>
            <option value="">Todas as pessoas</option>
            {peopleInProject.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            <option value={NO_ONE}>Sem responsável</option>
          </select>
        )}
        <select value={area} onChange={(e) => setArea(e.target.value)} className={`${selectClass}`}>
          <option value="">Todas as áreas</option>
          {project.work_areas.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as WorkStatus | '')} className={`${selectClass}`}>
          <option value="">Todas as situações</option>
          {(Object.keys(WORK_STATUS_LABEL) as WorkStatus[]).map((s) => <option key={s} value={s}>{WORK_STATUS_LABEL[s]}</option>)}
        </select>
        <label className="inline-flex items-center gap-2 text-sm text-slate-600 ml-1">
          <input type="checkbox" checked={groupByPerson} onChange={(e) => setGroupByPerson(e.target.checked)} className="rounded border-slate-300" />
          Agrupar por pessoa
        </label>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Atividades</p><p className="text-xl font-bold text-slate-800">{stats.total}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Concluídas</p><p className="text-xl font-bold text-emerald-600">{stats.done}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Atrasadas</p><p className={`text-xl font-bold ${stats.late ? 'text-rose-600' : 'text-slate-800'}`}>{stats.late}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">% médio</p><p className="text-xl font-bold text-slate-800">{stats.avg}%</p><ProgressBar value={stats.avg} className="mt-1" /></div>
      </div>

      {error && <p className="text-sm text-rose-600">{error}</p>}

      {items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500 space-y-2">
          {weekly.length === 0 ? (
            <>
              <p className="font-medium text-slate-700">Este projeto ainda não tem atividades semanais.</p>
              <p>
                Elas são o controle do dia a dia de cada pessoa, separado do cronograma (as atividades do cronograma ficam nas abas Planilha e Gantt).
                {canAdd && <> Use <strong>+ Atividade</strong> para lançar, ou importe uma planilha que tenha a aba semanal (com a coluna “Área de Trabalho”).</>}
              </p>
            </>
          ) : (
            <>
              <p>Nenhuma atividade {scope === 'minhas' ? 'sua ' : ''}nesta semana{search || area || status || person ? ' com esses filtros' : ''}.</p>
              {nearest && (
                <button type="button" className="text-blue-600 hover:underline" onClick={() => setWs(weekStart(nearest))}>
                  Ir para a semana de {formatBR(weekStart(nearest))}, que tem atividades
                </button>
              )}
              {canAdd && <p>Use <strong>+ Atividade</strong> ou <strong>Trazer pendentes</strong>.</p>}
            </>
          )}
          {!canAdd && level === 1 && <p>Você tem acesso só para ver este projeto.</p>}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => {
            const avg = Math.round(g.items.reduce((n, w) => n + w.progress, 0) / g.items.length);
            const p = peopleMap.get(g.key);
            return (
              <div key={g.key} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                {g.label && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200">
                    <div className="flex items-center gap-2 min-w-0">
                      {p && <PeopleChips ids={[g.key]} people={peopleMap} />}
                      <span className="font-semibold text-sm text-slate-800 truncate">{p ? shortName(p) : g.label}</span>
                      {g.key === myEmployeeId && <span className="text-[10px] px-1.5 rounded bg-blue-100 text-blue-700">você</span>}
                      <span className="text-xs text-slate-500">{g.items.length} atividade(s)</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0"><ProgressBar value={avg} className="w-20" /> {avg}%</div>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="text-left font-semibold px-3 py-1.5">Atividade</th>
                        <th className="text-left font-semibold px-3 py-1.5 hidden md:table-cell">Área</th>
                        <th className="text-left font-semibold px-3 py-1.5 hidden sm:table-cell">Prior.</th>
                        <th className="text-left font-semibold px-3 py-1.5 hidden lg:table-cell">Período</th>
                        <th className="text-left font-semibold px-3 py-1.5 hidden md:table-cell">Quem</th>
                        <th className="text-left font-semibold px-3 py-1.5">%</th>
                        <th className="text-left font-semibold px-3 py-1.5">Situação</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>{g.items.map(row)}</tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <WeeklyModal
          data={data}
          item={editing.item}
          defaults={editing.defaults}
          readOnly={editing.item ? !canEdit(editing.item) : !canAdd}
          myEmployeeId={myEmployeeId}
          mustIncludeMe={!canEditAll}
          onClose={() => setEditing(null)}
          onMembersChanged={(m) => update({ members: m })}
          onSaved={(item) => { saveLocal(item); setEditing(null); }}
        />
      )}
    </div>
  );
};
