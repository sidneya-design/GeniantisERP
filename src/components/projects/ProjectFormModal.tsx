import React, { useState } from 'react';
import { AlertCircle, FolderKanban } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { PRESET_COLORS } from '../../services/agendaService';
import { Project, PROJECT_STATUS_LABEL, ProjectInput, ProjectStatus } from '../../types/project';
import { Modal, btnPrimary, btnSecondary, inputClass, labelClass } from './ProjectUi';

const fromProject = (p?: Project): ProjectInput => ({
  id: p?.id,
  name: p?.name || '',
  code: p?.code || '',
  description: p?.description || '',
  color: p?.color || 'azul',
  status: p?.status || 'ativo',
  start_date: p?.start_date || '',
  end_date: p?.end_date || '',
});

export const ProjectFields: React.FC<{ form: ProjectInput; setForm: (f: ProjectInput) => void; disabled?: boolean }> = ({ form, setForm, disabled }) => (
  <div className="grid sm:grid-cols-2 gap-4">
    <div className="sm:col-span-2">
      <label className={labelClass}>Nome *</label>
      <input className={inputClass} value={form.name} disabled={disabled} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={150} placeholder="Ex.: GHESTA 2027/2028" />
    </div>
    <div>
      <label className={labelClass}>Sigla / código</label>
      <input className={inputClass} value={form.code} disabled={disabled} onChange={(e) => setForm({ ...form, code: e.target.value })} maxLength={30} />
    </div>
    <div>
      <label className={labelClass}>Situação</label>
      <select className={inputClass} value={form.status} disabled={disabled} onChange={(e) => setForm({ ...form, status: e.target.value as ProjectStatus })}>
        {Object.entries(PROJECT_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </div>
    <div>
      <label className={labelClass}>Início previsto</label>
      <input type="date" className={inputClass} value={form.start_date} disabled={disabled} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
    </div>
    <div>
      <label className={labelClass}>Término previsto</label>
      <input type="date" className={inputClass} value={form.end_date} min={form.start_date || undefined} disabled={disabled} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
    </div>
    <div className="sm:col-span-2">
      <label className={labelClass}>Descrição</label>
      <textarea className={inputClass} rows={3} maxLength={2000} value={form.description} disabled={disabled} onChange={(e) => setForm({ ...form, description: e.target.value })} />
    </div>
    <div className="sm:col-span-2">
      <label className={labelClass}>Cor</label>
      <div className="flex flex-wrap gap-2">
        {PRESET_COLORS.map((c) => (
          <button
            type="button" key={c.key} disabled={disabled} title={c.label} onClick={() => setForm({ ...form, color: c.key })}
            className={`w-7 h-7 rounded-full ring-offset-2 ${form.color === c.key ? 'ring-2 ring-slate-800' : ''}`}
            style={{ background: c.hex }}
          />
        ))}
      </div>
    </div>
  </div>
);

export const ProjectFormModal: React.FC<{ project?: Project; onClose: () => void; onSaved: (id?: string) => void }> = ({ project, onClose, onSaved }) => {
  const [form, setForm] = useState<ProjectInput>(fromProject(project));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      setError('O término precisa ser depois do início.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (form.id) {
        await ProjectService.update(form);
        onSaved(form.id);
      } else {
        onSaved(await ProjectService.create(form));
      }
    } catch (err: any) {
      setError(err?.message || 'Não foi possível salvar o projeto.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={<><FolderKanban className="w-5 h-5 text-blue-600" /> {form.id ? 'Editar projeto' : 'Novo projeto'}</>} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ProjectFields form={form} setForm={setForm} />
        {!form.id && <p className="text-xs text-slate-500">Você entra como gestor do projeto (Gerenciar). Depois é só montar a equipe e importar o cronograma.</p>}
        {error && <p className="text-sm text-rose-600 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> {error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className={btnSecondary} onClick={onClose}>Cancelar</button>
          <button type="submit" className={btnPrimary} disabled={busy || !form.name.trim()}>{busy ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </Modal>
  );
};
