import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, AlertTriangle, CalendarClock, CalendarDays, CheckCircle2, Diamond, GanttChartSquare, ListChecks } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { colorHex } from '../../services/agendaService';
import { addDays, formatShort, todayISO, weekStart, workStatus } from '../../lib/projectSchedule';
import { MyWorkItem } from '../../types/project';
import { ProgressBar, ProgressSelect, StatusBadge } from './ProjectUi';

type Bucket = 'atrasadas' | 'semana' | 'proximas' | 'concluidas';

const BUCKETS: { key: Bucket; label: string; icon: React.ElementType; empty: string }[] = [
  { key: 'atrasadas', label: 'Atrasadas', icon: AlertTriangle, empty: 'Nada atrasado. 👏' },
  { key: 'semana', label: 'Esta semana', icon: CalendarDays, empty: 'Nada para esta semana.' },
  { key: 'proximas', label: 'Próximas (30 dias)', icon: CalendarClock, empty: 'Nada começando nos próximos 30 dias.' },
  { key: 'concluidas', label: 'Concluídas nos últimos 14 dias', icon: CheckCircle2, empty: 'Nada concluído recentemente.' },
];

export const MyWork: React.FC<{ employeeId: string }> = ({ employeeId }) => {
  const [items, setItems] = useState<MyWorkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [kind, setKind] = useState<'' | MyWorkItem['kind']>('');

  useEffect(() => {
    ProjectService.myWork(employeeId)
      .then((r) => { setItems(r); setError(null); })
      .catch((e) => setError(e?.message || 'Não foi possível carregar o seu trabalho.'))
      .finally(() => setLoading(false));
  }, [employeeId]);

  const today = todayISO();
  const ws = weekStart(today);
  const we = addDays(ws, 6);
  const limit = addDays(today, 30);

  const buckets = useMemo(() => {
    const out: Record<Bucket, MyWorkItem[]> = { atrasadas: [], semana: [], proximas: [], concluidas: [] };
    for (const it of items) {
      if (it.is_summary || (kind && it.kind !== kind)) continue;
      if (it.progress >= 100) {
        if (it.end_date >= addDays(today, -14)) out.concluidas.push(it);
      } else if (it.end_date < today) out.atrasadas.push(it);
      else if (it.start_date <= we) out.semana.push(it);
      else if (it.start_date <= limit) out.proximas.push(it);
    }
    for (const k of Object.keys(out) as Bucket[]) out[k].sort((a, b) => a.end_date.localeCompare(b.end_date) || a.title.localeCompare(b.title));
    return out;
  }, [items, kind, today, we, limit]);

  const setProgress = async (it: MyWorkItem, value: number) => {
    const before = it.progress;
    const apply = (p: number) => setItems((list) => list.map((x) => (x.kind === it.kind && x.id === it.id ? { ...x, progress: p } : x)));
    apply(value);
    try {
      if (it.kind === 'tarefa') await ProjectService.setTaskProgress(it.id, value);
      else await ProjectService.patchWeekly(it.id, { progress: value });
    } catch (e: any) {
      apply(before);
      setError(e?.message || 'Não foi possível salvar o percentual.');
    }
  };

  if (loading) return <div className="flex justify-center py-16"><div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" /></div>;

  const open = [...buckets.atrasadas, ...buckets.semana];
  const avg = open.length ? Math.round(open.reduce((n, x) => n + x.progress, 0) / open.length) : 0;

  return (
    <div className="space-y-4">
      {error && <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm"><AlertCircle className="w-5 h-5 shrink-0" /> {error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Atrasadas</p><p className={`text-xl font-bold ${buckets.atrasadas.length ? 'text-rose-600' : 'text-slate-800'}`}>{buckets.atrasadas.length}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Esta semana ({formatShort(ws)}–{formatShort(we)})</p><p className="text-xl font-bold text-blue-600">{buckets.semana.length}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Próximos 30 dias</p><p className="text-xl font-bold text-slate-800">{buckets.proximas.length}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">% médio do que está aberto</p><p className="text-xl font-bold text-slate-800">{avg}%</p><ProgressBar value={avg} className="mt-1" /></div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden">
          {([['', 'Tudo'], ['tarefa', 'Cronograma'], ['semanal', 'Semanais']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setKind(k)} className={`px-3 py-1.5 text-xs font-medium ${kind === k ? 'bg-slate-800 text-white' : 'bg-white text-slate-600'}`}>{l}</button>
          ))}
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} className="rounded border-slate-300" />
          Mostrar concluídas
        </label>
      </div>

      {items.length === 0 && !error ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
          Você não é responsável por nenhuma tarefa ou atividade ainda.
        </div>
      ) : (
        BUCKETS.filter((b) => b.key !== 'concluidas' || showDone).map((b) => (
          <section key={b.key} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className={`flex items-center gap-2 px-3 py-2 border-b border-slate-200 ${b.key === 'atrasadas' && buckets.atrasadas.length ? 'bg-rose-50' : 'bg-slate-50'}`}>
              <b.icon className={`w-4 h-4 ${b.key === 'atrasadas' && buckets.atrasadas.length ? 'text-rose-600' : 'text-slate-500'}`} />
              <span className="font-semibold text-sm text-slate-800">{b.label}</span>
              <span className="text-xs text-slate-500">{buckets[b.key].length}</span>
            </div>
            {buckets[b.key].length === 0 ? (
              <p className="px-3 py-3 text-sm text-slate-400">{b.empty}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {buckets[b.key].map((it) => (
                  <li key={`${it.kind}-${it.id}`} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <span className="shrink-0 text-slate-400" title={it.kind === 'tarefa' ? 'Tarefa do cronograma' : 'Atividade semanal'}>
                      {it.is_milestone ? <Diamond className="w-4 h-4" /> : it.kind === 'tarefa' ? <GanttChartSquare className="w-4 h-4" /> : <ListChecks className="w-4 h-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-slate-800 truncate" title={it.title}>{it.title}</p>
                      <Link to={`/projetos/${it.project_id}`} className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-blue-600">
                        <span className="w-2 h-2 rounded-full" style={{ background: colorHex(it.project_color) }} /> {it.project_name}
                      </Link>
                    </div>
                    <span className="text-xs text-slate-500 whitespace-nowrap">{it.is_milestone ? formatShort(it.start_date) : `${formatShort(it.start_date)} – ${formatShort(it.end_date)}`}</span>
                    <ProgressSelect value={it.progress} onChange={(v) => setProgress(it, v)} />
                    <span className="w-24 text-right"><StatusBadge status={workStatus(it.start_date, it.end_date, it.progress, today)} small /></span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))
      )}
    </div>
  );
};
