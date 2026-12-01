import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, AlertTriangle, ArrowLeft, CalendarCheck, FileUp, GanttChartSquare, LayoutDashboard, ListChecks, Pencil, Settings2, Table2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ProjectService } from '../services/projectService';
import { colorHex } from '../services/agendaService';
import { buildRows, durationDays, formatBR, todayISO, weightedProgress } from '../lib/projectSchedule';
import {
  HEALTH_LABEL, HEALTH_STYLE, Project, PROJECT_LEVEL_LABEL, ProjectMember, projectHealth as project_health, PROJECT_STATUS_LABEL, ProjectLevel, ProjectPerson, ProjectPhase, ProjectTask, ProjectTeam,
  TaskLink, WeeklyItem,
} from '../types/project';
import { ProgressBar, btnSecondary } from '../components/projects/ProjectUi';
import { GanttView } from '../components/projects/GanttView';
import { WeeklyView } from '../components/projects/WeeklyView';
import { ProjectSettings } from '../components/projects/ProjectSettings';
import { ImportProjectModal } from '../components/projects/ImportProjectModal';
import { DashboardView } from '../components/projects/DashboardView';
import { SheetView } from '../components/projects/SheetView';
import { ProjectFormModal } from '../components/projects/ProjectFormModal';

type Tab = 'painel' | 'planilha' | 'cronograma' | 'semanais' | 'config';
const TABS: Tab[] = ['painel', 'planilha', 'cronograma', 'semanais', 'config'];

export interface ProjectData {
  project: Project;
  level: ProjectLevel;
  phases: ProjectPhase[];
  teams: ProjectTeam[];
  tasks: ProjectTask[];
  links: TaskLink[];
  weekly: WeeklyItem[];
  people: ProjectPerson[];
  members: ProjectMember[];
}

const TAB_KEY = 'projetos.aba';

export const ProjectDetail: React.FC<{ fullscreen?: boolean }> = ({ fullscreen = false }) => {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const myEmployeeId = profile?.employee_id || null;

  const [data, setData] = useState<ProjectData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [editingProject, setEditingProject] = useState(false);
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY) as Tab;
      return TABS.includes(saved) ? saved : 'painel';
    } catch { return 'painel'; }
  });
  const changeTab = (t: Tab) => {
    setTab(t);
    try { localStorage.setItem(TAB_KEY, t); } catch { /* sem armazenamento */ }
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [{ project, level }, phases, teams, tasks, links, weekly, people, members] = await Promise.all([
        ProjectService.get(id),
        ProjectService.phases(id),
        ProjectService.teams(id),
        ProjectService.tasks(id),
        ProjectService.links(id),
        ProjectService.weekly(id),
        ProjectService.people(),
        ProjectService.members(id),
      ]);
      setData({ project, level, phases, teams, tasks, links, weekly, people, members });
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Não foi possível abrir o projeto.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  // Tempo real: quando alguém muda o projeto, recarrega em silêncio (o banco só avisa do que a pessoa pode ver)
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!id) return;
    return ProjectService.subscribe(id, () => load(true), setLive);
  }, [id, load]);

  const update = useCallback((patch: Partial<ProjectData>) => setData((d) => (d ? { ...d, ...patch } : d)), []);

  const stats = useMemo(() => {
    if (!data) return null;
    const rows = buildRows(data.tasks);
    const leaves = rows.filter((r) => !r.hasChildren);
    const today = todayISO();
    const late = leaves.filter((r) => r.progress < 100 && r.end < today).length;
    const doing = leaves.filter((r) => r.progress < 100 && r.start <= today && r.end >= today).length;
    const done = leaves.filter((r) => r.progress >= 100).length;
    const progress = weightedProgress(leaves.map((r) => ({ start_date: r.start, end_date: r.end, progress: r.progress })));
    const first = rows.reduce<string | null>((m, r) => (!m || r.start < m ? r.start : m), null);
    const last = rows.reduce<string | null>((m, r) => (!m || r.end > m ? r.end : m), null);
    // Quanto já deveria estar feito hoje, pelas datas
    const planned = weightedProgress(leaves.map((r) => {
      const dur = durationDays(r.start, r.end);
      const passed = Math.min(Math.max(durationDays(r.start, today), 0), dur);
      return { start_date: r.start, end_date: r.end, progress: r.start > today ? 0 : (passed / dur) * 100 };
    }));
    const health = project_health(progress, planned, leaves.length);
    return { total: leaves.length, late, doing, done, progress, planned, health, first, last };
  }, [data]);

  if (loading) {
    return <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" /></div>;
  }
  if (error || !data || !stats) {
    return (
      <div className="space-y-4">
        <Link to="/projetos" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-blue-600"><ArrowLeft className="w-4 h-4" /> Projetos</Link>
        <div className="flex items-start gap-2 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
          <AlertCircle className="w-5 h-5 shrink-0" /> {error || 'Projeto não encontrado.'}
        </div>
      </div>
    );
  }

  const { project, level } = data;
  const hex = colorHex(project.color);
  const canImport = level >= 4;

  // Gantt em tela cheia (outra aba do navegador)
  if (fullscreen) {
    return (
      <div className="min-h-screen bg-slate-50 p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-800 flex items-center gap-2 min-w-0">
            <span className="w-3 h-3 rounded-full shrink-0" style={{ background: hex }} />
            <span className="truncate">{project.name}</span>
            <span className="text-sm font-normal text-slate-500">· Gantt</span>
          </h1>
          <div className="flex items-center gap-2">
            <button className={btnSecondary} onClick={() => load(true)} title="Busca de novo o que foi alterado na outra aba">Atualizar</button>
            <Link to={`/projetos/${encodeURIComponent(project.id)}`} className={btnSecondary}><ArrowLeft className="w-4 h-4" /> Voltar ao projeto</Link>
          </div>
        </div>
        <GanttView data={data} myEmployeeId={myEmployeeId} update={update} reload={() => load(true)} fullscreen />
      </div>
    );
  }

  const tabs: { key: Tab; label: string; icon: React.ElementType }[] = [
    { key: 'painel', label: 'Painel', icon: LayoutDashboard },
    { key: 'planilha', label: 'Planilha', icon: Table2 },
    { key: 'cronograma', label: 'Gantt', icon: GanttChartSquare },
    { key: 'semanais', label: 'Atividades semanais', icon: ListChecks },
    { key: 'config', label: 'Equipe e configurações', icon: Settings2 },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="min-w-0">
          <Link to="/projetos" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-blue-600"><ArrowLeft className="w-4 h-4" /> Projetos</Link>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2 mt-1">
            <span className="w-3 h-3 rounded-full shrink-0" style={{ background: hex }} />
            <span className="truncate">{project.name}</span>
            {project.code && <span className="text-sm font-medium text-slate-400">{project.code}</span>}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {PROJECT_STATUS_LABEL[project.status]} · {formatBR(project.start_date || stats.first)} a {formatBR(project.end_date || stats.last)} · seu acesso: <strong>{level ? PROJECT_LEVEL_LABEL[level as 1] : '—'}</strong>
          </p>
        </div>
        {canImport && (
          <div className="flex flex-wrap gap-2">
            {/* Nome, sigla, situação, datas e descrição (só o Gerente; o banco também confere) */}
            <button className={btnSecondary} onClick={() => setEditingProject(true)}><Pencil className="w-4 h-4" /> Editar projeto</button>
            <button className={btnSecondary} onClick={() => setImporting(true)}><FileUp className="w-4 h-4" /> Importar planilha</button>
          </div>
        )}
      </div>

      {tab !== 'painel' && <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3 col-span-2 md:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-slate-500">Realizado</p>
            <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${HEALTH_STYLE[stats.health]}`}>{HEALTH_LABEL[stats.health]}</span>
          </div>
          <p className="text-xl font-bold text-slate-800">{stats.progress.toLocaleString('pt-BR')}% <span className="text-xs font-normal text-slate-500">· previsto {stats.planned.toLocaleString('pt-BR')}%</span></p>
          <div className="relative mt-1">
            <ProgressBar value={stats.progress} color={hex} />
            {stats.total > 0 && <span className="absolute -top-1 w-0.5 h-3.5 bg-slate-700" style={{ left: `${Math.min(100, stats.planned)}%` }} title="Previsto para hoje" />}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Tarefas</p><p className="text-xl font-bold text-slate-800">{stats.total}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500 flex items-center gap-1"><CalendarCheck className="w-3.5 h-3.5" /> Concluídas</p><p className="text-xl font-bold text-emerald-600">{stats.done}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">Em andamento</p><p className="text-xl font-bold text-blue-600">{stats.doing}</p></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Atrasadas</p><p className={`text-xl font-bold ${stats.late ? 'text-rose-600' : 'text-slate-800'}`}>{stats.late}</p></div>
      </div>}

      <div className="border-b border-slate-200 flex gap-1 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => changeTab(t.key)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px whitespace-nowrap ${
              tab === t.key ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <t.icon className="w-4 h-4" /> {t.label}
          </button>
        ))}
        <span className={`ml-auto self-center shrink-0 inline-flex items-center gap-1.5 px-2 text-[11px] ${live ? 'text-emerald-700' : 'text-slate-400'}`}
          title={live ? 'As mudanças de outras pessoas aparecem sozinhas' : 'Sem atualização automática no momento: recarregue para ver mudanças de outras pessoas'}>
          <span className={`w-2 h-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-slate-300'}`} /> {live ? 'Ao vivo' : 'Offline'}
        </span>
      </div>

      {tab === 'painel' && <DashboardView data={data} />}
      {tab === 'planilha' && <SheetView data={data} myEmployeeId={myEmployeeId} update={update} />}
      {tab === 'cronograma' && <GanttView data={data} myEmployeeId={myEmployeeId} update={update} reload={() => load(true)} />}
      {tab === 'semanais' && <WeeklyView data={data} myEmployeeId={myEmployeeId} myUserId={profile?.id || null} update={update} />}
      {tab === 'config' && <ProjectSettings data={data} update={update} reload={() => load(true)} onDeleted={() => navigate('/projetos')} />}

      {editingProject && (
        <ProjectFormModal
          project={project}
          onClose={() => setEditingProject(false)}
          onSaved={async () => { setEditingProject(false); await load(true); }}
        />
      )}

      {importing && (
        <ImportProjectModal
          data={data}
          onClose={() => setImporting(false)}
          onDone={async () => { setImporting(false); await load(true); }}
        />
      )}
    </div>
  );
};
