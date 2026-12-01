// Cronograma em formato de planilha, com as colunas da aba "Cronograma" do modelo:
// # · Atividade · Responsável · Início · Término · Duração · Dependência · % · Status · Fase · Prioridade · Dias restantes.
// Edição pelo mesmo formulário do Gantt; quem é só responsável atualiza o % das próprias atividades.
import React, { useMemo, useState } from 'react';
import { AlertCircle, Plus, Search } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { colorHex } from '../../services/agendaService';
import { addDays, buildRows, diffDays, durationDays, formatBR, orderAfter, todayISO, weightedProgress, workStatus } from '../../lib/projectSchedule';
import { PRIORITY_LABEL, ProjectPerson, ProjectTask, WORK_STATUS_LABEL, WorkStatus } from '../../types/project';
import type { ProjectData } from '../../pages/ProjectDetail';
import { ProgressSelect, StatusBadge, btnPrimary, inputClass, selectClass, shortName } from './ProjectUi';
import { TaskModal, TaskDraft } from './TaskModal';

const PRIORITY_STYLE: Record<string, string> = {
  alta: 'text-rose-700 font-semibold',
  media: 'text-amber-700',
  baixa: 'text-slate-500',
};

export const SheetView: React.FC<{
  data: ProjectData;
  myEmployeeId: string | null;
  update: (patch: Partial<ProjectData>) => void;
}> = ({ data, myEmployeeId, update }) => {
  const { project, level, phases, teams, tasks, links, people } = data;
  const canEditAll = level >= 3;
  const today = todayISO();

  const [term, setTerm] = useState('');
  const [phaseId, setPhaseId] = useState('');
  const [status, setStatus] = useState<WorkStatus | ''>('');
  const [who, setWho] = useState('');
  const [editing, setEditing] = useState<TaskDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => buildRows(tasks), [tasks]);
  const rowById = useMemo(() => new Map(rows.map((r) => [r.task.id, r])), [rows]);
  const peopleById = useMemo(() => new Map<string, ProjectPerson>(people.map((p) => [p.id, p])), [people]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const phaseById = useMemo(() => new Map(phases.map((p) => [p.id, p])), [phases]);

  // Dependência: números (EAP) das predecessoras
  const depsOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const l of links) {
      const pre = rowById.get(l.predecessor_id);
      if (!pre) continue;
      m.set(l.successor_id, [...(m.get(l.successor_id) || []), pre.wbs + (l.lag_days ? `${l.lag_days > 0 ? '+' : ''}${l.lag_days}d` : '')]);
    }
    return m;
  }, [links, rowById]);

  // Responsável: pessoas e equipes, como na coluna da planilha
  const whoOf = (t: ProjectTask) => [
    ...t.team_ids.map((id) => teamById.get(id)?.name).filter(Boolean) as string[],
    ...t.assignee_ids.map((id) => shortName(peopleById.get(id))),
  ];

  const whoOptions = useMemo(() => {
    const usedPeople = new Set(tasks.flatMap((t) => t.assignee_ids));
    const usedTeams = new Set(tasks.flatMap((t) => t.team_ids));
    return [
      ...teams.filter((t) => usedTeams.has(t.id)).map((t) => ({ value: `t:${t.id}`, label: `Equipe: ${t.name}` })),
      ...people.filter((p) => usedPeople.has(p.id)).map((p) => ({ value: `p:${p.id}`, label: p.full_name })).sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }, [tasks, teams, people]);

  const filtering = !!(term.trim() || phaseId || status || who);
  const visible = rows.filter((r) => {
    if (filtering && r.hasChildren) return false;
    const t = r.task;
    if (term.trim() && !t.name.toLowerCase().includes(term.trim().toLowerCase())) return false;
    if (phaseId && (t.phase_id || '') !== (phaseId === '-' ? '' : phaseId)) return false;
    if (status && workStatus(r.start, r.end, r.progress, today) !== status) return false;
    if (who) {
      const [kind, id] = [who.slice(0, 1), who.slice(2)];
      if (kind === 't' ? !t.team_ids.includes(id) : !t.assignee_ids.includes(id)) return false;
    }
    return true;
  });
  const leaves = visible.filter((r) => !r.hasChildren);
  const totalProgress = weightedProgress(leaves.map((r) => ({ start_date: r.start, end_date: r.end, progress: r.progress })));
  const first = leaves.reduce<string | null>((m, r) => (!m || r.start < m ? r.start : m), null);
  const last = leaves.reduce<string | null>((m, r) => (!m || r.end > m ? r.end : m), null);

  // Equipes de que a pessoa é integrante ou responsável: pode atualizar o % das atividades delas
  const myTeamIds = useMemo(() => new Set(teams.filter((tm) => !!myEmployeeId && ((tm.member_ids || []).includes(myEmployeeId) || tm.leader_employee_id === myEmployeeId)).map((tm) => tm.id)), [teams, myEmployeeId]);
  const canProgress = (t: ProjectTask) => canEditAll || (level >= 2 && !!myEmployeeId && (t.assignee_ids.includes(myEmployeeId) || t.team_ids.some((id) => myTeamIds.has(id))));

  const setProgress = async (t: ProjectTask, value: number) => {
    const before = t.progress;
    update({ tasks: tasks.map((x) => (x.id === t.id ? { ...x, progress: value } : x)) });
    try {
      if (canEditAll) await ProjectService.patchTask(t.id, { progress: value });
      else await ProjectService.setTaskProgress(t.id, value);
      setError(null);
    } catch (e: any) {
      update({ tasks: tasks.map((x) => (x.id === t.id ? { ...x, progress: before } : x)) });
      setError(e?.message || 'Não foi possível salvar o percentual.');
    }
  };

  const newTask = () => {
    const roots = tasks.filter((t) => !t.parent_id).sort((a, b) => a.sort_order - b.sort_order);
    setEditing({
      task: null,
      defaults: {
        project_id: project.id, parent_id: null, sort_order: orderAfter(roots, roots.length ? roots[roots.length - 1].id : null),
        name: '', phase_id: phaseId && phaseId !== '-' ? phaseId : null, start_date: today, end_date: addDays(today, 6), is_milestone: false,
        progress: 0, priority: null, notes: null, assignee_ids: [], team_ids: [],
      },
    });
  };

  const th = 'px-2 py-2 text-left font-semibold whitespace-nowrap border-r border-slate-200 last:border-r-0';
  const td = 'px-2 py-1.5 border-r border-slate-200 last:border-r-0 align-middle';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px] max-w-xs">
          <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input className={`${inputClass} pl-8`} value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Buscar atividade…" />
        </div>
        <select className={`${selectClass}`} value={phaseId} onChange={(e) => setPhaseId(e.target.value)} aria-label="Fase">
          <option value="">Todas as fases</option>
          {[...phases].sort((a, b) => a.position - b.position).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="-">Sem fase</option>
        </select>
        <select className={`${selectClass}`} value={status} onChange={(e) => setStatus(e.target.value as WorkStatus | '')} aria-label="Status">
          <option value="">Todos os status</option>
          {(Object.keys(WORK_STATUS_LABEL) as WorkStatus[]).map((s) => <option key={s} value={s}>{WORK_STATUS_LABEL[s]}</option>)}
        </select>
        <select className={`${selectClass}`} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Responsável">
          <option value="">Todos os responsáveis</option>
          {whoOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {canEditAll && <button className={`${btnPrimary} ml-auto`} onClick={newTask}><Plus className="w-4 h-4" /> Nova atividade</button>}
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {error}</div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="scroll-roomy overflow-x-auto">
          <table className="w-full text-[13px] border-collapse">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase border-b border-slate-200">
              <tr>
                <th className={th}>#</th>
                <th className={`${th} min-w-[260px]`}>Atividade</th>
                <th className={`${th} min-w-[160px]`}>Responsável</th>
                <th className={th}>Início</th>
                <th className={th}>Término</th>
                <th className={`${th} text-right`}>Duração (dias)</th>
                <th className={th}>Dependência</th>
                <th className={th}>% Conclusão</th>
                <th className={th}>Status</th>
                <th className={th}>Fase</th>
                <th className={th}>Prioridade</th>
                <th className={`${th} text-right`}>Dias restantes</th>
              </tr>
            </thead>
            <tbody>
              {!visible.length && (
                <tr><td colSpan={12} className="px-3 py-8 text-center text-slate-400">{tasks.length ? 'Nenhuma atividade com esses filtros.' : 'O cronograma está vazio.'}</td></tr>
              )}
              {visible.map((r, idx) => {
                const t = r.task;
                const st = workStatus(r.start, r.end, r.progress, today);
                const left = st !== 'concluido' && r.end > today ? diffDays(today, r.end) : 0;
                const phase = t.phase_id ? phaseById.get(t.phase_id) : undefined;
                const names = whoOf(t);
                return (
                  <tr
                    key={t.id}
                    onDoubleClick={() => setEditing({ task: t })}
                    className={`border-t border-slate-200 hover:bg-slate-100 cursor-default ${idx % 2 ? 'bg-slate-50/60' : 'bg-white'} ${r.hasChildren ? 'font-semibold' : ''}`}
                    title="Dois cliques para abrir"
                  >
                    <td className={`${td} text-slate-500 whitespace-nowrap`}>{r.wbs}</td>
                    <td className={`${td} text-slate-800`} style={{ paddingLeft: 8 + (filtering ? 0 : r.depth * 16) }}>{t.name}</td>
                    <td className={`${td} text-slate-600`}>{names.length ? names.join(', ') : <span className="text-slate-300">—</span>}</td>
                    <td className={`${td} whitespace-nowrap`}>{formatBR(r.start)}</td>
                    <td className={`${td} whitespace-nowrap`}>{formatBR(r.end)}</td>
                    <td className={`${td} text-right`}>{durationDays(r.start, r.end)}</td>
                    <td className={`${td} text-slate-500 whitespace-nowrap`}>{depsOf.get(t.id)?.join('; ') || '-'}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      {!r.hasChildren && canProgress(t)
                        ? <ProgressSelect value={t.progress} onChange={(v) => setProgress(t, v)} />
                        : `${r.progress.toLocaleString('pt-BR')}%`}
                    </td>
                    <td className={td}><StatusBadge status={st} small /></td>
                    <td className={`${td} whitespace-nowrap`}>
                      {phase ? <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: colorHex(phase.color) }} />{phase.name}</span> : <span className="text-slate-300">—</span>}
                    </td>
                    <td className={`${td} whitespace-nowrap ${t.priority ? PRIORITY_STYLE[t.priority] : ''}`}>{t.priority ? PRIORITY_LABEL[t.priority] : <span className="text-slate-300">—</span>}</td>
                    <td className={`${td} text-right ${st === 'atrasado' ? 'text-rose-600 font-semibold' : ''}`}>{st === 'atrasado' ? `${-diffDays(today, r.end)} atraso` : left}</td>
                  </tr>
                );
              })}
            </tbody>
            {leaves.length > 0 && (
              <tfoot>
                <tr className="border-t border-slate-300 bg-slate-50 font-semibold text-slate-700">
                  <td className={td} colSpan={3}>Total · {leaves.length} atividade{leaves.length === 1 ? '' : 's'}</td>
                  <td className={`${td} whitespace-nowrap`}>{formatBR(first)}</td>
                  <td className={`${td} whitespace-nowrap`}>{formatBR(last)}</td>
                  <td className={`${td} text-right`}>{first && last ? durationDays(first, last) : ''}</td>
                  <td className={td} />
                  <td className={td}>{totalProgress.toLocaleString('pt-BR')}%</td>
                  <td className={td} colSpan={4} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      <p className="text-xs text-slate-400">
        Dois cliques numa linha abrem a atividade. Quem é responsável ou da equipe da atividade atualiza o %. Duração em dias corridos, contando o início e o término. O total é a média do % pesada pela duração.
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
            setEditing(null);
          }}
        />
      )}
    </div>
  );
};
