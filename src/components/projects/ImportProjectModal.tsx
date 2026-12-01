import React, { useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, FileSpreadsheet, FileUp } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { buildImportPlan, makeMatcher, parseProjectWorkbook, ParsedWorkbook } from '../../lib/importers/projectImporter';
import { formatBR } from '../../lib/projectSchedule';
import type { ProjectData } from '../../pages/ProjectDetail';
import { Modal, MultiSelect, btnPrimary, btnSecondary, shortName } from './ProjectUi';

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export const ImportProjectModal: React.FC<{ data: ProjectData; onClose: () => void; onDone: () => void }> = ({ data, onClose, onDone }) => {
  const { project, people, tasks, weekly, phases, teams, members } = data;
  const [parsed, setParsed] = useState<ParsedWorkbook | null>(null);
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [withSchedule, setWithSchedule] = useState(true);
  const [withWeekly, setWithWeekly] = useState(true);
  const [mapping, setMapping] = useState<Record<string, string[]>>({});
  const [leftovers, setLeftovers] = useState<Record<string, string>>({});

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    // Limite para não travar o navegador com arquivo grande demais
    if (file.size > MAX_IMPORT_BYTES) {
      setError('O arquivo passa de 10 MB. Envie só as abas do cronograma.');
      return;
    }
    if (!/\.xlsx$/i.test(file.name)) {
      setError('Envie um arquivo Excel (.xlsx).');
      return;
    }
    setReading(true);
    setError(null);
    try {
      const p = await parseProjectWorkbook(file);
      if (!p.schedule.length && !p.weekly.length) {
        throw new Error('Não achei nenhuma aba com as colunas Atividade, Início e Término.');
      }
      const match = makeMatcher(people);
      const m: Record<string, string[]> = {};
      const left: Record<string, string> = {};
      for (const r of p.weekly) {
        if (r.responsible in m) continue;
        const res = match(r.responsible);
        m[r.responsible] = res.ids;
        if (res.leftover) left[r.responsible] = res.leftover;
      }
      setParsed(p);
      setMapping(m);
      setLeftovers(left);
      setFileName(file.name);
      setWithSchedule(p.schedule.length > 0);
      setWithWeekly(p.weekly.length > 0);
    } catch (e: any) {
      setError(e?.message || 'Não foi possível ler a planilha.');
    } finally {
      setReading(false);
    }
  };

  const preview = useMemo(() => {
    if (!parsed) return null;
    const plan = buildImportPlan(parsed, project.id, people, mapping, {
      schedule: withSchedule, weekly: withWeekly, existingAreas: project.work_areas, existingPhases: phases, existingTeams: teams,
    });
    const range = (rows: { start: string; end: string }[]) => rows.length
      ? `${formatBR(rows.reduce((m, r) => (r.start < m ? r.start : m), rows[0].start))} a ${formatBR(rows.reduce((m, r) => (r.end > m ? r.end : m), rows[0].end))}`
      : '—';
    return {
      plan,
      scheduleRange: range(parsed.schedule),
      weeklyRange: range(parsed.weekly),
      forced: [...parsed.schedule, ...parsed.weekly].filter((r) => r.forcedDone).length,
      withoutPeople: plan.weekly.filter((w) => !w.assignee_ids.length).length,
      // Responsáveis que entram na equipe como Membro (quem já é Membro ou acima fica como está)
      newMembers: plan.assigneeIds
        .filter((id) => !members.some((m) => m.employee_id === id && m.level >= 2))
        .map((id) => people.find((p) => p.id === id)!)
        .filter((p) => p?.user_id),
      // Citados na planilha, mas sem usuário no ERP: não podem ser responsáveis
      noLogin: [...new Set(Object.values(mapping).flat())].map((id) => people.find((p) => p.id === id)).filter((p) => p && !p.user_id),
    };
  }, [parsed, project, people, mapping, withSchedule, withWeekly, phases, teams]);

  const rawNames = useMemo(() => Object.keys(mapping).filter((k) => k.trim()).sort((a, b) => {
    const pa = leftovers[a] || !mapping[a].length ? 0 : 1;
    const pb = leftovers[b] || !mapping[b].length ? 0 : 1;
    return pa - pb || a.localeCompare(b);
  }), [mapping, leftovers]);

  const countByRaw = useMemo(() => {
    const c: Record<string, number> = {};
    parsed?.weekly.forEach((r) => { c[r.responsible] = (c[r.responsible] || 0) + 1; });
    return c;
  }, [parsed]);

  const save = async () => {
    if (!preview) return;
    setSaving(true);
    setError(null);
    try {
      await ProjectService.importBundle(project.id, {
        newMemberUserIds: preview.newMembers.map((p) => p.user_id!),
        phases: preview.plan.phases,
        teams: preview.plan.teams,
        tasks: preview.plan.tasks,
        weekly: preview.plan.weekly,
        workAreas: preview.plan.workAreas,
      });
      onDone();
    } catch (e: any) {
      setError(`${e?.message || 'Falha na importação.'} Parte dos dados pode ter sido gravada; confira o cronograma antes de importar de novo.`);
    } finally {
      setSaving(false);
    }
  };

  const alreadyHasData = tasks.length > 0 || weekly.length > 0;

  return (
    <Modal title={<><FileSpreadsheet className="w-5 h-5 text-emerald-600" /> Importar planilha</>} onClose={onClose} wide>
      {!parsed ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Envie o Excel no modelo do <strong>Controle GHESTA</strong>. Reconheço as abas pelo cabeçalho:
          </p>
          <ul className="text-sm text-slate-600 list-disc pl-5 space-y-1">
            <li><strong>Cronograma</strong>: Atividade, Responsável, Início, Término, % Conclusão, Fase, Prioridade. O Responsável vira <em>equipe</em> (ex.: "Equipe Matemática") quando não é um funcionário.</li>
            <li><strong>Atividades semanais</strong>: as mesmas colunas, com Área de Trabalho. Os nomes são ligados aos funcionários cadastrados, e você confere antes de gravar.</li>
          </ul>
          <p className="text-xs text-slate-500">Status, duração e dias restantes não são importados: o ERP calcula sozinho. Linhas sem nome ou sem data de início são ignoradas.</p>
          <label className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl p-8 cursor-pointer hover:border-blue-400 hover:bg-blue-50/40 ${reading ? 'opacity-60 pointer-events-none' : ''}`}>
            <FileUp className="w-8 h-8 text-slate-400" />
            <span className="text-sm font-medium text-slate-700">{reading ? 'Lendo a planilha…' : 'Escolher arquivo .xlsx'}</span>
            <input type="file" accept=".xlsx" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          {error && <p className="text-sm text-rose-600 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> {error}</p>}
        </div>
      ) : preview && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">Arquivo: <strong>{fileName}</strong></p>

          {alreadyHasData && (
            <div className="flex gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-3">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              Este projeto já tem {tasks.length} tarefa(s) e {weekly.length} atividade(s). A importação <strong>soma</strong> ao que existe (não substitui).
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-3">
            <label className={`rounded-xl border p-4 space-y-1 ${withSchedule ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200'} ${parsed.schedule.length ? 'cursor-pointer' : 'opacity-50'}`}>
              <span className="flex items-center gap-2 font-semibold text-slate-800">
                <input type="checkbox" checked={withSchedule} disabled={!parsed.schedule.length} onChange={(e) => setWithSchedule(e.target.checked)} className="rounded border-slate-300" />
                Cronograma {parsed.scheduleSheet && <span className="text-xs font-normal text-slate-500">(aba "{parsed.scheduleSheet}")</span>}
              </span>
              <p className="text-sm text-slate-600">{parsed.schedule.length} tarefa(s) · {preview.scheduleRange}</p>
              {withSchedule && (
                <p className="text-xs text-slate-500">
                  {preview.plan.phases.length} fase(s) nova(s){preview.plan.phases.length ? `: ${preview.plan.phases.map((p) => p.name).join(', ')}` : ''} ·{' '}
                  {preview.plan.teams.length} equipe(s) nova(s)
                </p>
              )}
            </label>
            <label className={`rounded-xl border p-4 space-y-1 ${withWeekly ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200'} ${parsed.weekly.length ? 'cursor-pointer' : 'opacity-50'}`}>
              <span className="flex items-center gap-2 font-semibold text-slate-800">
                <input type="checkbox" checked={withWeekly} disabled={!parsed.weekly.length} onChange={(e) => setWithWeekly(e.target.checked)} className="rounded border-slate-300" />
                Atividades semanais {parsed.weeklySheet && <span className="text-xs font-normal text-slate-500">(aba "{parsed.weeklySheet}")</span>}
              </span>
              <p className="text-sm text-slate-600">{parsed.weekly.length} atividade(s) · {preview.weeklyRange}</p>
              {withWeekly && preview.withoutPeople > 0 && <p className="text-xs text-amber-700">{preview.withoutPeople} sem responsável reconhecido (o nome da planilha vai para as observações).</p>}
            </label>
          </div>

          {(preview.newMembers.length > 0 || preview.noLogin.length > 0) && (
            <div className="text-sm rounded-lg border border-blue-200 bg-blue-50 p-3 space-y-1">
              {preview.newMembers.length > 0 && (
                <p><strong>{preview.newMembers.length} pessoa(s) entram na equipe como Membro</strong> (só quem é da equipe pode ser responsável): {preview.newMembers.map((p) => shortName(p)).join(', ')}.</p>
              )}
              {preview.noLogin.length > 0 && (
                <p className="text-amber-800">Sem usuário no ERP, não podem ser responsáveis (o nome fica nas observações): {preview.noLogin.map((p) => shortName(p!)).join(', ')}.</p>
              )}
            </div>
          )}

          {preview.forced > 0 && (
            <p className="text-xs text-slate-500">{preview.forced} linha(s) estavam como "Concluído" com % menor que 100: entram com 100%.</p>
          )}
          {parsed.skipped > 0 && <p className="text-xs text-slate-500">{parsed.skipped} linha(s) sem data de início foram ignoradas.</p>}

          {withSchedule && preview.plan.teams.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-700 uppercase mb-1">Equipes que serão criadas</p>
              <div className="flex flex-wrap gap-1.5">
                {preview.plan.teams.map((t) => <span key={t.id} className="text-xs bg-slate-100 border border-slate-200 rounded-full px-2 py-0.5">{t.name}</span>)}
              </div>
            </div>
          )}

          {withWeekly && rawNames.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-700 uppercase mb-1">Responsáveis das atividades semanais — confira</p>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {rawNames.map((raw) => {
                  const ids = mapping[raw] || [];
                  const left = leftovers[raw];
                  const okRow = ids.length > 0 && !left;
                  return (
                    <div key={raw} className="grid md:grid-cols-2 gap-2 p-2 items-start">
                      <div className="text-sm">
                        <p className="flex items-start gap-1.5 text-slate-800">
                          {okRow ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /> : <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />}
                          <span>{raw}</span>
                        </p>
                        <p className="text-xs text-slate-500 pl-5">
                          {countByRaw[raw]} atividade(s)
                          {left && <> · não reconhecido: <span className="text-amber-700">{left}</span></>}
                        </p>
                      </div>
                      <MultiSelect
                        options={people} value={ids} placeholder="Ninguém — escolher…"
                        onChange={(v) => { setMapping({ ...mapping, [raw]: v }); setLeftovers((l) => { const n = { ...l }; delete n[raw]; return n; }); }}
                        getLabel={(p) => shortName(p)} getHint={(p) => p.department_name}
                      />
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Os nomes são comparados sem acento e sem diferença de maiúsculas; vários nomes na mesma célula viram vários responsáveis. Quem não tem cadastro de funcionário fica de fora.
              </p>
            </div>
          )}

          {error && <p className="text-sm text-rose-600 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> {error}</p>}
          <div className="flex flex-wrap justify-between gap-2 pt-2">
            <button className={btnSecondary} onClick={() => { setParsed(null); setError(null); }} disabled={saving}>Escolher outro arquivo</button>
            <div className="flex gap-2">
              <button className={btnSecondary} onClick={onClose} disabled={saving}>Cancelar</button>
              <button className={btnPrimary} onClick={save} disabled={saving || (!withSchedule && !withWeekly)}>
                {saving ? 'Importando…' : `Importar ${withSchedule ? preview.plan.tasks.length : 0} tarefa(s) e ${withWeekly ? preview.plan.weekly.length : 0} atividade(s)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
