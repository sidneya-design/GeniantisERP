import React, { useMemo, useState } from 'react';
import { AlertCircle, ListChecks } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { buildRows } from '../../lib/projectSchedule';
import { Priority, PRIORITY_LABEL, ProjectMember, WeeklyInput, WeeklyItem } from '../../types/project';
import { AssigneePicker } from './AssigneePicker';
import type { ProjectData } from '../../pages/ProjectDetail';
import { Modal, ProgressSelect, btnPrimary, btnSecondary, inputClass, labelClass } from './ProjectUi';

export const WeeklyModal: React.FC<{
  data: ProjectData;
  item: WeeklyItem | null;
  defaults: WeeklyInput;
  readOnly: boolean;
  /** Membro (sem ser Editor): precisa estar entre os responsáveis */
  myEmployeeId: string | null;
  mustIncludeMe: boolean;
  onClose: () => void;
  onMembersChanged: (members: ProjectMember[]) => void;
  onSaved: (item: WeeklyItem) => void;
}> = ({ data, item, defaults, readOnly, myEmployeeId, mustIncludeMe, onClose, onSaved, onMembersChanged }) => {
  const [form, setForm] = useState<WeeklyInput>(item ? { ...item } : defaults);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = useMemo(() => buildRows(data.tasks), [data.tasks]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) { setError('Descreva a atividade.'); return; }
    if (form.end_date < form.start_date) { setError('O término precisa ser depois do início.'); return; }
    if (mustIncludeMe && myEmployeeId && !form.assignee_ids.includes(myEmployeeId) && !item) {
      setError('Você precisa estar entre os responsáveis da atividade.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(await ProjectService.saveWeekly(form, item || undefined));
    } catch (err: any) {
      setError(err?.message || 'Não foi possível salvar a atividade.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={<><ListChecks className="w-5 h-5 text-blue-600" /> {item ? (readOnly ? 'Atividade' : 'Editar atividade') : 'Nova atividade'}</>} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className={labelClass}>Atividade *</label>
            <input className={inputClass} value={form.title} disabled={readOnly} autoFocus={!readOnly} maxLength={300} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass}>Responsáveis</label>
            <AssigneePicker
              data={data} value={form.assignee_ids} disabled={readOnly}
              onChange={(ids) => setForm({ ...form, assignee_ids: ids })}
              onMembersChanged={onMembersChanged}
            />
          </div>
          <div>
            <label className={labelClass}>Início</label>
            <input type="date" className={inputClass} value={form.start_date} disabled={readOnly} onChange={(e) => e.target.value && setForm({ ...form, start_date: e.target.value, end_date: form.end_date < e.target.value ? e.target.value : form.end_date })} />
          </div>
          <div>
            <label className={labelClass}>Término</label>
            <input type="date" className={inputClass} value={form.end_date} min={form.start_date} disabled={readOnly} onChange={(e) => e.target.value && setForm({ ...form, end_date: e.target.value })} />
          </div>
          <div>
            <label className={labelClass}>Área de trabalho</label>
            <select className={inputClass} value={form.area || ''} disabled={readOnly} onChange={(e) => setForm({ ...form, area: e.target.value || null })}>
              <option value="">—</option>
              {data.project.work_areas.map((a) => <option key={a} value={a}>{a}</option>)}
              {form.area && !data.project.work_areas.includes(form.area) && <option value={form.area}>{form.area}</option>}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Prioridade</label>
              <select className={inputClass} value={form.priority || ''} disabled={readOnly} onChange={(e) => setForm({ ...form, priority: (e.target.value || null) as Priority | null })}>
                <option value="">—</option>
                {Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>% concluído</label>
              <ProgressSelect value={form.progress} disabled={readOnly} onChange={(v) => setForm({ ...form, progress: v })} className="w-full py-2 text-sm" />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass}>Tarefa do cronograma (opcional)</label>
            <select className={inputClass} value={form.task_id || ''} disabled={readOnly} onChange={(e) => setForm({ ...form, task_id: e.target.value || null })}>
              <option value="">Não ligada ao cronograma</option>
              {rows.map((r) => <option key={r.task.id} value={r.task.id}>{' '.repeat(r.depth * 3)}{r.wbs} · {r.task.name.slice(0, 90)}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass}>Observações</label>
            <textarea className={inputClass} rows={3} maxLength={2000} value={form.notes || ''} disabled={readOnly} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>
        {error && <p className="text-sm text-rose-600 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> {error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className={btnSecondary} onClick={onClose}>{readOnly ? 'Fechar' : 'Cancelar'}</button>
          {!readOnly && <button type="submit" className={btnPrimary} disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>}
        </div>
      </form>
    </Modal>
  );
};
