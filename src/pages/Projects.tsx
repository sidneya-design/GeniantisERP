import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, AlertTriangle, CalendarRange, FolderKanban, KeyRound, LayoutGrid, Plus, Search, UserRound, Users } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { MyWork } from '../components/projects/MyWork';
import { usePermission } from '../lib/usePermission';
import { ProjectService } from '../services/projectService';
import { colorHex } from '../services/agendaService';
import { formatBR } from '../lib/projectSchedule';
import { HEALTH_LABEL, HEALTH_STYLE, PROJECT_LEVEL_LABEL, PROJECT_STATUS_LABEL, projectHealth, ProjectStatus, ProjectSummary } from '../types/project';
import { ProgressBar, btnPrimary, btnSecondary, inputClass } from '../components/projects/ProjectUi';
import { ProjectFormModal } from '../components/projects/ProjectFormModal';
import { ProjectAccessModal } from '../components/projects/ProjectAccessModal';

const STATUS_STYLE: Record<ProjectStatus, string> = {
  planejamento: 'bg-amber-50 text-amber-700 border-amber-200',
  ativo: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pausado: 'bg-slate-100 text-slate-600 border-slate-200',
  concluido: 'bg-blue-50 text-blue-700 border-blue-200',
  cancelado: 'bg-rose-50 text-rose-600 border-rose-200',
};

export const Projects: React.FC = () => {
  const { canEdit } = usePermission('projects');
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [access, setAccess] = useState(false);
  const managesAny = projects.some((p) => p.level >= 4);
  const { profile } = useAuth();
  const myEmployeeId = profile?.employee_id || null;
  const TAB_KEY = 'projetos.lista.aba';
  const [tab, setTab] = useState<'trabalho' | 'projetos'>(() => {
    if (!myEmployeeId) return 'projetos';
    try { return (localStorage.getItem(TAB_KEY) as 'trabalho' | 'projetos') || 'trabalho'; } catch { return 'trabalho'; }
  });
  const changeTab = (t: 'trabalho' | 'projetos') => {
    setTab(t);
    try { localStorage.setItem(TAB_KEY, t); } catch { /* sem armazenamento */ }
  };

  const load = async () => {
    setLoading(true);
    try {
      setProjects(await ProjectService.list());
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Não foi possível carregar os projetos.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const t = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (!showClosed && (p.status === 'concluido' || p.status === 'cancelado')) return false;
      return !t || [p.name, p.code, p.description].some((v) => v?.toLowerCase().includes(t));
    });
  }, [projects, search, showClosed]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2"><FolderKanban className="w-6 h-6 text-blue-600" /> Projetos</h1>
          <p className="text-sm text-slate-500 mt-1">Seu trabalho e os projetos liberados para você.</p>
        </div>
        <div className="flex gap-2">
          {managesAny && (
            <button className={btnSecondary} onClick={() => setAccess(true)} title="Quem entra em cada projeto"><KeyRound className="w-4 h-4" /> Acessos</button>
          )}
          {canEdit && (
            <button className={btnPrimary} onClick={() => setCreating(true)}><Plus className="w-4 h-4" /> Novo projeto</button>
          )}
        </div>
      </div>

      {myEmployeeId && (
        <div className="border-b border-slate-200 flex gap-1">
          {([['trabalho', 'Meu trabalho', UserRound], ['projetos', 'Projetos', LayoutGrid]] as const).map(([k, l, Icon]) => (
            <button key={k} onClick={() => changeTab(k)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px ${tab === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
              <Icon className="w-4 h-4" /> {l}
            </button>
          ))}
        </div>
      )}

      {tab === 'trabalho' && myEmployeeId ? <MyWork employeeId={myEmployeeId} /> : (<>
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar projeto…" className={`${inputClass} pl-9`} />
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} className="rounded border-slate-300" />
          Mostrar concluídos e cancelados
        </label>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
          <AlertCircle className="w-5 h-5 shrink-0" /> {error}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" /></div>
      ) : !error && filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
          <FolderKanban className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="mt-3 font-semibold text-slate-700">{projects.length ? 'Nenhum projeto com esse filtro.' : 'Nenhum projeto liberado para você.'}</p>
          <p className="text-sm text-slate-500 mt-1">
            {canEdit ? 'Crie o primeiro projeto e importe o cronograma da planilha.' : 'Peça para o gestor do projeto incluir você na equipe.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((p) => {
            const hex = colorHex(p.color);
            const start = p.start_date || p.first_date;
            const end = p.end_date || p.last_date;
            const health = p.status === 'concluido' ? 'concluido' : projectHealth(p.progress, p.planned, p.task_count);
            return (
              <Link key={p.id} to={`/projetos/${p.id}`} className="bg-white rounded-2xl border border-slate-200 hover:border-blue-300 hover:shadow-md transition p-5 flex flex-col gap-3 relative overflow-hidden">
                <span className="absolute left-0 top-0 bottom-0 w-1.5" style={{ background: hex }} />
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-800 truncate">{p.name}</p>
                    {p.code && <p className="text-xs text-slate-500">{p.code}</p>}
                  </div>
                  <span className={`text-xs px-2 py-0.5 rounded-full border shrink-0 ${STATUS_STYLE[p.status]}`}>{PROJECT_STATUS_LABEL[p.status]}</span>
                </div>
                {p.description && <p className="text-sm text-slate-600 line-clamp-2">{p.description}</p>}
                <div>
                  <div className="flex justify-between items-center text-xs text-slate-500 mb-1">
                    <span>Realizado <strong className="text-slate-700">{p.progress.toLocaleString('pt-BR')}%</strong> · previsto hoje {p.planned.toLocaleString('pt-BR')}%</span>
                    {p.status !== 'cancelado' && p.status !== 'pausado' && (
                      <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${HEALTH_STYLE[health]}`}>{HEALTH_LABEL[health]}</span>
                    )}
                  </div>
                  <div className="relative">
                    <ProgressBar value={p.progress} color={hex} />
                    {p.task_count > 0 && <span className="absolute -top-1 w-0.5 h-3.5 bg-slate-700" style={{ left: `${Math.min(100, p.planned)}%` }} title={`Previsto para hoje: ${p.planned}%`} />}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 mt-auto">
                  <span className="inline-flex items-center gap-1"><CalendarRange className="w-3.5 h-3.5" /> {start ? `${formatBR(start)} – ${formatBR(end)}` : 'Sem datas'}</span>
                  <span>{p.task_count} tarefa(s)</span>
                  <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {p.member_count}</span>
                  {p.late_count > 0 && <span className="inline-flex items-center gap-1 text-rose-600 font-medium"><AlertTriangle className="w-3.5 h-3.5" /> {p.late_count} atrasada(s)</span>}
                  {p.level > 0 && <span className="ml-auto text-slate-400">{PROJECT_LEVEL_LABEL[p.level as 1]}</span>}
                </div>
              </Link>
            );
          })}
        </div>
      )}
      </>)}

      {access && <ProjectAccessModal projects={projects} onClose={() => setAccess(false)} />}

      {creating && (
        <ProjectFormModal
          onClose={() => setCreating(false)}
          onSaved={(id) => { setCreating(false); if (id) navigate(`/projetos/${id}`); else load(); }}
        />
      )}
    </div>
  );
};
