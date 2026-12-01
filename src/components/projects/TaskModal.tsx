import React, { useMemo, useState } from 'react';
import { AlertCircle, GanttChartSquare, Link2, Plus, X } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { addDays, buildRows, durationDays, formatBR, TaskRow } from '../../lib/projectSchedule';
import { Priority, PRIORITY_LABEL, ProjectMember, ProjectPhase, ProjectTask, TaskInput, TaskLink } from '../../types/project';
import { AssigneePicker } from './AssigneePicker';
import { PRESET_COLORS } from '../../services/agendaService';

const NEW_PHASE = '__nova_fase__';
import type { ProjectData } from '../../pages/ProjectDetail';
import { Modal, MultiSelect, ProgressSelect, btnPrimary, btnSecondary, inputClass, labelClass } from './ProjectUi';

export interface TaskDraft {
  task: ProjectTask | null;
  defaults?: TaskInput;
}

interface LinkDraft { id?: string; predecessor_id: string; lag_days: number }

export const TaskModal: React.FC<{
  data: ProjectData;
  draft: TaskDraft;
  canEditAll: boolean;
  canProgress: boolean;
  isSummary: boolean;
  summaryDates?: TaskRow;
  onClose: () => void;
  onSaved: (task: ProjectTask, links?: TaskLink[]) => void;
  onPhaseCreated?: (phase: ProjectPhase) => void;
  onMembersChanged?: (members: ProjectMember[]) => void;
}> = ({ data, draft, canEditAll, canProgress, isSummary, summaryDates, onClose, onSaved, onPhaseCreated, onMembersChanged }) => {
  const { phases, teams, tasks, links, project } = data;
  const initial: TaskInput = draft.task ? { ...draft.task } : draft.defaults!;
  const [form, setForm] = useState<TaskInput>(initial);
  const [linkList, setLinkList] = useState<LinkDraft[]>(
    draft.task ? links.filter((l) => l.successor_id === draft.task!.id).map((l) => ({ id: l.id, predecessor_id: l.predecessor_id, lag_days: l.lag_days })) : [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phaseList, setPhaseList] = useState<ProjectPhase[]>(phases);
  const [newPhase, setNewPhase] = useState<string | null>(null);
  const [phaseBusy, setPhaseBusy] = useState(false);

  const createPhase = async () => {
    const name = (newPhase || '').trim();
    if (!name) return;
    const existing = phaseList.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) {
      setForm({ ...form, phase_id: existing.id });
      setNewPhase(null);
      return;
    }
    setPhaseBusy(true);
    setError(null);
    try {
      const p = await ProjectService.savePhase({
        project_id: project.id, name, color: PRESET_COLORS[phaseList.length % PRESET_COLORS.length].key, position: phaseList.length,
      });
      setPhaseList([...phaseList, p]);
      onPhaseCreated?.(p);
      setForm({ ...form, phase_id: p.id });
      setNewPhase(null);
    } catch (err: any) {
      setError(err?.message || 'Não foi possível criar a fase.');
    } finally {
      setPhaseBusy(false);
    }
  };

  const ro = !canEditAll;
  const rows = useMemo(() => buildRows(tasks), [tasks]);
  const wbsOf = useMemo(() => new Map(rows.map((r) => [r.task.id, r.wbs])), [rows]);
  const otherTasks = rows.filter((r) => r.task.id !== draft.task?.id);

  const duration = form.is_milestone ? 0 : durationDays(form.start_date, form.end_date);
  const setDuration = (d: number) => {
    if (!isFinite(d) || d < 1) return;
    setForm({ ...form, end_date: addDays(form.start_date, Math.round(d) - 1) });
  };
  const setStart = (s: string) => {
    if (!s) return;
    // Mantém a duração ao mudar o início (como no MS Project)
    const keep = form.is_milestone ? 0 : Math.max(0, durationDays(form.start_date, form.end_date) - 1);
    setForm({ ...form, start_date: s, end_date: addDays(s, keep) });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) { setError('Dê um nome para a tarefa.'); return; }
    if (!form.is_milestone && form.end_date < form.start_date) { setError('O término precisa ser depois do início.'); return; }
    setBusy(true);
    setError(null);
    try {
      if (!canEditAll) {
        // Responsável: só o percentual
        if (draft.task && form.progress !== draft.task.progress) await ProjectService.setTaskProgress(draft.task.id, form.progress);
        onSaved({ ...draft.task!, progress: form.progress });
        return;
      }
      const saved = await ProjectService.saveTask(form, draft.task || undefined);
      // Predecessoras: remove as tiradas, grava as novas/alteradas
      const current = links.filter((l) => l.successor_id === saved.id);
      let changed = false;
      for (const l of current) {
        const keep = linkList.find((x) => x.id === l.id && x.predecessor_id === l.predecessor_id && x.lag_days === l.lag_days);
        if (!keep) { await ProjectService.removeLink(l.id); changed = true; }
      }
      for (const l of linkList) {
        if (!l.predecessor_id) continue;
        const same = current.find((c) => c.id === l.id && c.predecessor_id === l.predecessor_id && c.lag_days === l.lag_days);
        if (!same) { await ProjectService.addLink(project.id, l.predecessor_id, saved.id, l.lag_days || 0); changed = true; }
      }
      onSaved(saved, changed ? await ProjectService.links(project.id) : undefined);
    } catch (err: any) {
      setError(err?.message || 'Não foi possível salvar a tarefa.');
    } finally {
      setBusy(false);
    }
  };

  // Aviso: a tarefa começa antes de uma predecessora terminar
  const conflicts = linkList.flatMap((l) => {
    const pred = rows.find((r) => r.task.id === l.predecessor_id);
    if (!pred) return [];
    const earliest = addDays(pred.end, (l.lag_days || 0) + 1);
    return form.start_date < earliest ? [`Começa antes de "${pred.task.name}" terminar (+${l.lag_days || 0}d): o ideal seria a partir de ${formatBR(earliest)}.`] : [];
  });

  return (
    <Modal title={<><GanttChartSquare className="w-5 h-5 text-blue-600" /> {draft.task ? (ro ? 'Tarefa' : 'Editar tarefa') : form.is_milestone ? 'Novo marco' : 'Nova tarefa'}</>} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid sm:grid-cols-6 gap-4">
          <div className="sm:col-span-6">
            <label className={labelClass}>Nome *</label>
            <input className={inputClass} value={form.name} disabled={ro} autoFocus={!ro} maxLength={300} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>

          {isSummary ? (
            <div className="sm:col-span-6 text-sm bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-600">
              Tarefa-resumo: as datas e o % vêm das subtarefas — {formatBR(summaryDates?.start)} a {formatBR(summaryDates?.end)} · {Math.round(summaryDates?.progress || 0)}%.
            </div>
          ) : (
            <>
              <div className="sm:col-span-2">
                <label className={labelClass}>Início</label>
                <input type="date" className={inputClass} value={form.start_date} disabled={ro} onChange={(e) => setStart(e.target.value)} required />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Término</label>
                <input type="date" className={inputClass} value={form.is_milestone ? form.start_date : form.end_date} min={form.start_date} disabled={ro || form.is_milestone}
                  onChange={(e) => e.target.value && setForm({ ...form, end_date: e.target.value })} required />
              </div>
              <div className="sm:col-span-1">
                <label className={labelClass}>Duração</label>
                <div className="flex items-center gap-1">
                  <input type="number" min={1} className={inputClass} value={duration} disabled={ro || form.is_milestone} onChange={(e) => setDuration(Number(e.target.value))} />
                  <span className="text-xs text-slate-500">d</span>
                </div>
              </div>
              <div className="sm:col-span-1">
                <label className={labelClass}>% concluído</label>
                <ProgressSelect value={form.progress} disabled={!canProgress} onChange={(v) => setForm({ ...form, progress: v })} className="w-full py-2 text-sm" />
              </div>
              <label className="sm:col-span-6 inline-flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" className="rounded border-slate-300" checked={form.is_milestone} disabled={ro}
                  onChange={(e) => setForm({ ...form, is_milestone: e.target.checked, end_date: e.target.checked ? form.start_date : addDays(form.start_date, 6) })} />
                Marco (data importante, sem duração — ex.: entrega, parecer, início das aulas)
              </label>
            </>
          )}

          <div className="sm:col-span-3">
            <label className={labelClass}>Fase (etapa do projeto)</label>
            {newPhase === null ? (
              <select
                className={inputClass} value={form.phase_id || ''} disabled={ro}
                onChange={(e) => (e.target.value === NEW_PHASE ? setNewPhase('') : setForm({ ...form, phase_id: e.target.value || null }))}
              >
                <option value="">Sem fase</option>
                {phaseList.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                {canEditAll && <option value={NEW_PHASE}>+ Criar nova fase…</option>}
              </select>
            ) : (
              <div className="flex gap-2">
                <input
                  className={inputClass} autoFocus placeholder="Ex.: Planejamento" value={newPhase} maxLength={80}
                  onChange={(e) => setNewPhase(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); createPhase(); } if (e.key === 'Escape') { e.stopPropagation(); setNewPhase(null); } }}
                />
                <button type="button" className={btnPrimary} onClick={createPhase} disabled={!newPhase.trim() || phaseBusy}>Criar</button>
                <button type="button" className={btnSecondary} onClick={() => setNewPhase(null)}>×</button>
              </div>
            )}
            <p className="text-[11px] text-slate-500 mt-1">
              {phaseList.length ? 'Agrupa as tarefas e dá a cor da barra no Gantt.' : 'Ex.: Preparação, Planejamento, Formação… Agrupa as tarefas e dá a cor da barra no Gantt. Opcional.'}
            </p>
          </div>
          <div className="sm:col-span-3">
            <label className={labelClass}>Prioridade</label>
            <select className={inputClass} value={form.priority || ''} disabled={ro} onChange={(e) => setForm({ ...form, priority: (e.target.value || null) as Priority | null })}>
              <option value="">—</option>
              {Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>

          <div className="sm:col-span-3">
            <label className={labelClass}>Pessoas responsáveis</label>
            <AssigneePicker
              data={data} value={form.assignee_ids} disabled={ro}
              onChange={(ids) => setForm({ ...form, assignee_ids: ids })}
              onMembersChanged={(m) => onMembersChanged?.(m)}
            />
          </div>
          <div className="sm:col-span-3">
            <label className={labelClass}>Equipes</label>
            <MultiSelect
              options={teams} value={form.team_ids} disabled={ro} placeholder={teams.length ? 'Equipes…' : 'Cadastre em Equipe e configurações'}
              onChange={(ids) => setForm({ ...form, team_ids: ids })}
              getLabel={(t) => t.name}
            />
          </div>

          {!isSummary && (canEditAll || linkList.length > 0) && (
            <div className="sm:col-span-6">
              <label className={labelClass}><Link2 className="w-3.5 h-3.5 inline -mt-0.5" /> Predecessoras (esta tarefa começa depois que elas terminam)</label>
              <div className="space-y-2">
                {linkList.map((l, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <select className={inputClass} value={l.predecessor_id} disabled={ro}
                      onChange={(e) => setLinkList(linkList.map((x, j) => (j === i ? { ...x, predecessor_id: e.target.value, id: undefined } : x)))}>
                      <option value="">Escolher tarefa…</option>
                      {otherTasks.map((r) => <option key={r.task.id} value={r.task.id}>{wbsOf.get(r.task.id)} · {r.task.name}</option>)}
                    </select>
                    <span className="text-xs text-slate-500 whitespace-nowrap">folga</span>
                    <input type="number" className={`${inputClass} w-20`} value={l.lag_days} disabled={ro}
                      onChange={(e) => setLinkList(linkList.map((x, j) => (j === i ? { ...x, lag_days: Number(e.target.value) || 0, id: undefined } : x)))} />
                    <span className="text-xs text-slate-500">d</span>
                    {!ro && <button type="button" onClick={() => setLinkList(linkList.filter((_, j) => j !== i))} className="text-slate-400 hover:text-rose-600" aria-label="Tirar"><X className="w-4 h-4" /></button>}
                  </div>
                ))}
                {!ro && (
                  <button type="button" className="text-sm text-blue-600 hover:underline inline-flex items-center gap-1" onClick={() => setLinkList([...linkList, { predecessor_id: '', lag_days: 0 }])}>
                    <Plus className="w-4 h-4" /> Adicionar predecessora
                  </button>
                )}
                {conflicts.map((c) => <p key={c} className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1">{c}</p>)}
              </div>
            </div>
          )}

          <div className="sm:col-span-6">
            <label className={labelClass}>Observações</label>
            <textarea className={inputClass} rows={3} maxLength={2000} value={form.notes || ''} disabled={ro} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>

        {error && <p className="text-sm text-rose-600 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> {error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className={btnSecondary} onClick={onClose}>{ro && !canProgress ? 'Fechar' : 'Cancelar'}</button>
          {(canEditAll || (canProgress && !isSummary)) && <button type="submit" className={btnPrimary} disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>}
        </div>
      </form>
    </Modal>
  );
};
