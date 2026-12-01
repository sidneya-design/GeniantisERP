// Painel de acompanhamento do projeto: situação das atividades, progresso realizado × previsto,
// prazo do projeto, andamento por fase, gestão, equipes, responsáveis e a lista do indicador clicado.
// Usa só os dados já carregados do projeto (o banco só entrega o que o usuário pode ver).
import React, { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, ListChecks, Loader, Users, X } from 'lucide-react';
import type { ProjectData } from '../../pages/ProjectDetail';
import { colorHex } from '../../services/agendaService';
import { buildRows, diffDays, durationDays, formatBR, todayISO, TaskRow, weightedProgress, workStatus } from '../../lib/projectSchedule';
import { ProjectPerson, WorkStatus } from '../../types/project';
import { PeopleChips, ProgressBar, StatusBadge, shortName } from './ProjectUi';
import { ChartItem, MonthlyDueChart, PhaseStatusChart, SCurveChart } from './ProjectCharts';

type Filter =
  | { kind: 'all' }
  | { kind: 'status'; value: WorkStatus }
  | { kind: 'soon' }
  | { kind: 'phase'; id: string }
  | { kind: 'person'; id: string }
  | { kind: 'team'; id: string }
  | null;

interface Item {
  row: TaskRow;
  /** Mesma regra da coluna Status da planilha */
  status: WorkStatus;
  /** Em aberto, no prazo, e vence dentro do limite de aviso */
  soon: boolean;
  /** Dias até o término (negativo = atrasada) */
  days: number;
}

const NO_PHASE = '__sem_fase__';

const WARN_KEY = (projectId: string) => `projetos.aviso.${projectId}`;
const readWarn = (projectId: string, fallback: number): number => {
  try {
    const raw = localStorage.getItem(WARN_KEY(projectId));
    const n = Number(raw);
    return raw !== null && Number.isInteger(n) && n >= 0 && n <= 60 ? n : fallback;
  } catch { return fallback; }
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const Card: React.FC<{
  label: string; value: number; icon: React.ElementType; tone: string; active: boolean; onClick: () => void; hint?: string;
}> = ({ label, value, icon: Icon, tone, active, onClick, hint }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    className={`text-left bg-white rounded-xl border p-3 transition hover:border-blue-400 hover:shadow-sm ${active ? 'border-blue-600 ring-2 ring-blue-100' : 'border-slate-200'}`}
  >
    <p className="text-xs text-slate-500 flex items-center gap-1"><Icon className="w-3.5 h-3.5" /> {label}</p>
    <p className={`text-2xl font-bold ${value ? tone : 'text-slate-800'}`}>{value}</p>
    {hint && <p className="text-[11px] text-slate-400">{hint}</p>}
  </button>
);

const SectionTitle: React.FC<{ children: React.ReactNode; right?: React.ReactNode }> = ({ children, right }) => (
  <div className="flex flex-wrap items-end justify-between gap-2">
    <h2 className="text-xs font-bold tracking-wide text-slate-500 uppercase">{children}</h2>
    {right}
  </div>
);

export const DashboardView: React.FC<{ data: ProjectData }> = ({ data }) => {
  const { project, tasks, teams, members, people, phases } = data;
  const [warnDays, setWarnDays] = useState(() => readWarn(project.id, project.warn_days ?? 3));
  const [filter, setFilter] = useState<Filter>(null);

  const changeWarn = (n: number) => {
    const v = Math.max(0, Math.min(60, Math.round(n) || 0));
    setWarnDays(v);
    try { localStorage.setItem(WARN_KEY(project.id), String(v)); } catch { /* sem armazenamento */ }
  };

  const peopleById = useMemo(() => new Map<string, ProjectPerson>(people.map((p) => [p.id, p])), [people]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  // Só tarefas "folha" contam (as tarefas-resumo são a soma das filhas)
  const items = useMemo<Item[]>(() => {
    const today = todayISO();
    return buildRows(tasks).filter((r) => !r.hasChildren).map((row) => {
      const status = workStatus(row.start, row.end, row.progress, today);
      const days = diffDays(today, row.end);
      return { row, status, days, soon: status !== 'concluido' && status !== 'atrasado' && days <= warnDays };
    });
  }, [tasks, warnDays]);

  const count = (pred: (i: Item) => boolean) => items.filter(pred).length;
  const byStatus = (v: WorkStatus) => count((i) => i.status === v);

  const overall = useMemo(() => {
    const progress = weightedProgress(items.map((i) => ({ start_date: i.row.start, end_date: i.row.end, progress: i.row.progress })));
    const first = items.reduce<string | null>((m, i) => (!m || i.row.start < m ? i.row.start : m), null);
    const last = items.reduce<string | null>((m, i) => (!m || i.row.end > m ? i.row.end : m), null);
    const today = todayISO();
    // Quanto já deveria estar feito hoje, pelas datas
    const planned = weightedProgress(items.map((i) => {
      const dur = durationDays(i.row.start, i.row.end);
      const passed = Math.min(Math.max(durationDays(i.row.start, today), 0), dur);
      return { start_date: i.row.start, end_date: i.row.end, progress: i.row.start > today ? 0 : (passed / dur) * 100 };
    }));
    return {
      progress,
      planned,
      left: last && last >= today ? diffDays(today, last) : 0,
      first,
      last,
      duration: first && last ? durationDays(first, last) : 0,
      elapsed: first && last ? Math.min(Math.max(diffDays(first, today) + 1, 0), durationDays(first, last)) : 0,
    };
  }, [items]);

  // Por fase: quantidade, duração (do primeiro início ao último término), % e atrasadas
  const phaseStats = useMemo(() => {
    const groups = [...phases].sort((a, b) => a.position - b.position).map((p) => ({ id: p.id, name: p.name, color: colorHex(p.color) }));
    if (items.some((i) => !i.row.task.phase_id || !phases.some((p) => p.id === i.row.task.phase_id))) {
      groups.push({ id: NO_PHASE, name: 'Sem fase', color: '#94a3b8' });
    }
    return groups.map((g) => {
      const mine = items.filter((i) => phaseKey(i) === g.id);
      const first = mine.reduce<string | null>((m, i) => (!m || i.row.start < m ? i.row.start : m), null);
      const last = mine.reduce<string | null>((m, i) => (!m || i.row.end > m ? i.row.end : m), null);
      return {
        ...g,
        total: mine.length,
        done: mine.filter((i) => i.status === 'concluido').length,
        late: mine.filter((i) => i.status === 'atrasado').length,
        progress: weightedProgress(mine.map((i) => ({ start_date: i.row.start, end_date: i.row.end, progress: i.row.progress }))),
        first,
        last,
        duration: first && last ? durationDays(first, last) : 0,
      };
    });
    // phaseKey depende só de phases, já listado
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, phases]);

  function phaseKey(i: Item): string {
    const id = i.row.task.phase_id;
    return id && phases.some((p) => p.id === id) ? id : NO_PHASE;
  }

  const chartItems = useMemo<ChartItem[]>(() => items.map((i) => ({
    start: i.row.start, end: i.row.end, progress: i.row.progress, status: i.status, phaseKey: phaseKey(i),
  // phaseKey depende só de phases
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [items, phases]);

  // Responsáveis: quem aparece nas tarefas, com abertas e atrasadas
  const responsible = useMemo(() => {
    const map = new Map<string, { open: number; late: number }>();
    for (const i of items) {
      for (const id of i.row.task.assignee_ids) {
        const s = map.get(id) || { open: 0, late: 0 };
        if (i.status !== 'concluido') s.open++;
        if (i.status === 'atrasado') s.late++;
        map.set(id, s);
      }
    }
    return [...map.entries()]
      .map(([id, s]) => ({ id, name: shortName(peopleById.get(id)), full: peopleById.get(id)?.full_name || '(fora da lista)', ...s }))
      .sort((a, b) => b.late - a.late || b.open - a.open || a.name.localeCompare(b.name));
  }, [items, peopleById]);

  const teamStats = useMemo(() => teams.map((t) => {
    const mine = items.filter((i) => i.row.task.team_ids.includes(t.id));
    const leader = t.leader_employee_id ? peopleById.get(t.leader_employee_id) : undefined;
    return {
      id: t.id,
      name: t.name,
      leader: leader ? shortName(leader) : null,
      members: (t.member_ids || []).map((id) => peopleById.get(id)?.full_name || '?'),
      open: mine.filter((i) => i.status !== 'concluido').length,
      late: mine.filter((i) => i.status === 'atrasado').length,
    };
  }).sort((a, b) => b.late - a.late || b.open - a.open), [teams, items, peopleById]);

  const managers = members.filter((m) => m.level === 4);
  const editors = members.filter((m) => m.level === 3);

  const same = (a: Filter, b: Exclude<Filter, null>) =>
    !!a && a.kind === b.kind && JSON.stringify(a) === JSON.stringify(b);
  const toggle = (f: Exclude<Filter, null>) => setFilter(same(filter, f) ? null : f);
  const isOn = (f: Exclude<Filter, null>) => same(filter, f);

  // A lista usa exatamente a mesma regra do indicador: o número do cartão é o tamanho da lista
  const match = (i: Item): boolean => {
    if (!filter) return i.status === 'atrasado' || i.soon;
    switch (filter.kind) {
      case 'all': return true;
      case 'status': return i.status === filter.value;
      case 'soon': return i.soon;
      case 'phase': return phaseKey(i) === filter.id;
      case 'person': return i.row.task.assignee_ids.includes(filter.id);
      case 'team': return i.row.task.team_ids.includes(filter.id);
    }
  };
  const list = items.filter(match).sort((a, b) => a.row.end.localeCompare(b.row.end) || a.row.wbs.localeCompare(b.row.wbs, undefined, { numeric: true }));

  const warnText = plural(warnDays, 'dia', 'dias');
  const listTitle = (() => {
    if (!filter) return `Atrasadas e vencendo em até ${warnText}`;
    switch (filter.kind) {
      case 'all': return 'Todas as atividades';
      case 'status': return { concluido: 'Concluídas', atrasado: 'Atrasadas', andamento: 'Em andamento', nao_iniciado: 'Não iniciadas' }[filter.value];
      case 'soon': return `Vencem em até ${warnText}`;
      case 'phase': return `Fase ${phaseStats.find((p) => p.id === filter.id)?.name || ''}`;
      case 'person': return `Atividades de ${peopleById.get(filter.id)?.full_name || 'responsável'}`;
      case 'team': return `Atividades da equipe ${teamById.get(filter.id)?.name || ''}`;
    }
  })();

  const dayText = (i: Item) => {
    if (i.status === 'concluido') return '';
    if (i.days < 0) return `${plural(-i.days, 'dia', 'dias')} de atraso`;
    if (i.days === 0) return 'vence hoje';
    return `faltam ${plural(i.days, 'dia', 'dias')}`;
  };

  if (!items.length) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
        O cronograma ainda não tem atividades. Cadastre ou importe a planilha na aba Cronograma para ver o painel.
      </div>
    );
  }

  const hex = colorHex(project.color);

  return (
    <div className="space-y-6">
      {/* VISÃO GERAL DO PROJETO */}
      <section className="space-y-2">
        <SectionTitle
          right={(
            <label className="text-xs text-slate-500 flex items-center gap-1.5">
              Avisar vencimento com
              <input
                type="number" min={0} max={60} value={warnDays}
                onChange={(e) => changeWarn(Number(e.target.value))}
                className="w-14 px-2 py-1 border border-slate-300 rounded-md text-xs text-slate-800"
                aria-label="Dias de antecedência do aviso de vencimento"
              />
              dias corridos
            </label>
          )}
        >
          Visão geral do projeto
        </SectionTitle>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Card label="Total de atividades" value={items.length} icon={ListChecks} tone="text-slate-800" active={isOn({ kind: 'all' })} onClick={() => toggle({ kind: 'all' })} hint={`${byStatus('nao_iniciado')} não iniciadas`} />
          <Card label="Concluídas" value={byStatus('concluido')} icon={CheckCircle2} tone="text-emerald-600" active={isOn({ kind: 'status', value: 'concluido' })} onClick={() => toggle({ kind: 'status', value: 'concluido' })} />
          <Card label="Em andamento" value={byStatus('andamento')} icon={Loader} tone="text-blue-600" active={isOn({ kind: 'status', value: 'andamento' })} onClick={() => toggle({ kind: 'status', value: 'andamento' })} />
          <Card label="Atrasadas" value={byStatus('atrasado')} icon={AlertTriangle} tone="text-rose-600" active={isOn({ kind: 'status', value: 'atrasado' })} onClick={() => toggle({ kind: 'status', value: 'atrasado' })} hint="Em aberto e com prazo vencido" />
          <Card label="Vencem em breve" value={count((i) => i.soon)} icon={CalendarClock} tone="text-amber-600" active={isOn({ kind: 'soon' })} onClick={() => toggle({ kind: 'soon' })} hint={`Em até ${warnText}`} />
        </div>
      </section>

      {/* ACOMPANHAMENTO: CURVA S + PRAZO */}
      <div className="grid lg:grid-cols-3 gap-3">
        <section className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-4 space-y-2 min-w-0">
          <SectionTitle>Acompanhamento: previsto × realizado</SectionTitle>
          <SCurveChart items={chartItems} color={hex} />
        </section>
        <div className="grid gap-3 content-start">
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
            <SectionTitle>Realizado</SectionTitle>
            <p className="text-3xl font-bold text-slate-800">{overall.progress.toLocaleString('pt-BR')}%</p>
            <div className="relative">
              <ProgressBar value={overall.progress} color={hex} className="h-2.5" />
              <span className="absolute -top-1 w-0.5 h-4.5 bg-slate-700" style={{ left: `${Math.min(100, overall.planned)}%`, height: 18 }} title="Previsto para hoje" />
            </div>
            <p className="text-xs text-slate-500">Previsto para hoje: {overall.planned.toLocaleString('pt-BR')}%</p>
          </section>
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
            <SectionTitle>Prazo do projeto</SectionTitle>
            <p className="text-3xl font-bold text-slate-800">{overall.left.toLocaleString('pt-BR')} <span className="text-sm font-medium text-slate-500">dias restantes</span></p>
            <p className="text-xs text-slate-500">{formatBR(overall.first)} a {formatBR(overall.last)}</p>
            <ProgressBar value={overall.duration ? (overall.elapsed / overall.duration) * 100 : 0} color="#64748b" />
            <p className="text-xs text-slate-500">{overall.elapsed.toLocaleString('pt-BR')} de {overall.duration.toLocaleString('pt-BR')} dias decorridos</p>
          </section>
        </div>
      </div>

      {/* GRÁFICOS: SITUAÇÃO POR FASE E PRAZOS POR MÊS */}
      <div className="grid lg:grid-cols-2 gap-3">
        <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-2 min-w-0">
          <SectionTitle>Situação por fase</SectionTitle>
          <PhaseStatusChart
            items={chartItems}
            phases={phaseStats.map((p) => ({ id: p.id, name: p.name }))}
            activeId={filter?.kind === 'phase' ? filter.id : null}
            onSelect={(id) => toggle({ kind: 'phase', id })}
          />
        </section>
        <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-2 min-w-0">
          <SectionTitle>Prazos por mês</SectionTitle>
          <MonthlyDueChart items={chartItems} />
        </section>
      </div>

      {/* POR FASE */}
      <section className="bg-white rounded-xl border border-slate-200">
        <div className="px-4 py-3 border-b border-slate-100"><SectionTitle>Andamento por fase</SectionTitle></div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="text-left font-semibold px-3 py-2">Fase</th>
                <th className="text-right font-semibold px-3 py-2">Atividades</th>
                <th className="text-right font-semibold px-3 py-2">Concluídas</th>
                <th className="text-right font-semibold px-3 py-2">Atrasadas</th>
                <th className="text-left font-semibold px-3 py-2">Período</th>
                <th className="text-right font-semibold px-3 py-2">Duração</th>
                <th className="text-left font-semibold px-3 py-2 w-40">Progresso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {phaseStats.map((p) => (
                <tr key={p.id} onClick={() => p.total && toggle({ kind: 'phase', id: p.id })}
                  className={`${p.total ? 'cursor-pointer hover:bg-slate-50' : 'text-slate-400'} ${isOn({ kind: 'phase', id: p.id }) ? 'bg-blue-50' : ''}`}>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: p.color }} /> {p.name}</span>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{p.total}</td>
                  <td className="px-3 py-2 text-right text-emerald-700">{p.done}</td>
                  <td className={`px-3 py-2 text-right ${p.late ? 'text-rose-600 font-semibold' : ''}`}>{p.late}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600">{p.total ? `${formatBR(p.first)} a ${formatBR(p.last)}` : '—'}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{p.total ? `${p.duration.toLocaleString('pt-BR')} dias` : '—'}</td>
                  <td className="px-3 py-2">
                    {p.total ? (
                      <span className="flex items-center gap-2"><ProgressBar value={p.progress} color={p.color} className="flex-1" /><span className="text-xs text-slate-500 w-10 text-right">{p.progress.toLocaleString('pt-BR')}%</span></span>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* GESTÃO, EQUIPES E RESPONSÁVEIS */}
      <div className="grid lg:grid-cols-3 gap-4">
        <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <SectionTitle><span className="inline-flex items-center gap-1.5"><Users className="w-4 h-4" /> Gestão</span></SectionTitle>
          <div>
            <p className="text-xs font-semibold text-slate-500">Gerente{managers.length === 1 ? '' : 's'}</p>
            {managers.length ? managers.map((m) => <p key={m.user_id} className="text-sm text-slate-800">{m.full_name}</p>) : <p className="text-sm text-slate-400">—</p>}
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-500">Editores (coordenação)</p>
            {editors.length ? editors.map((m) => <p key={m.user_id} className="text-sm text-slate-800">{m.full_name}</p>) : <p className="text-sm text-slate-400">—</p>}
          </div>
        </section>

        <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
          <SectionTitle>Equipes</SectionTitle>
          {!teamStats.length && <p className="text-sm text-slate-400">Nenhuma equipe cadastrada no projeto.</p>}
          <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
            {teamStats.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => toggle({ kind: 'team', id: t.id })}
                  className={`w-full flex items-center justify-between gap-2 py-1.5 px-1 rounded text-sm text-left hover:bg-slate-50 ${isOn({ kind: 'team', id: t.id }) ? 'bg-blue-50 text-blue-800' : 'text-slate-700'}`}>
                  <span className="min-w-0">
                    <span className="block truncate">{t.name}</span>
                    {t.leader && <span className="block text-[11px] text-slate-500 truncate">Resp.: {t.leader}</span>}
                    {t.members.length > 0 && <span className="block text-[11px] text-slate-400 truncate" title={t.members.join('\n')}>{t.members.length} integrante{t.members.length === 1 ? '' : 's'}</span>}
                  </span>
                  <span className="text-xs text-slate-500 whitespace-nowrap">{t.open} em aberto{t.late ? <strong className="text-rose-600"> · {t.late} atrasada{t.late === 1 ? '' : 's'}</strong> : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
          <SectionTitle>Responsáveis</SectionTitle>
          {!responsible.length && <p className="text-sm text-slate-400">Nenhuma atividade tem responsável.</p>}
          <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
            {responsible.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => toggle({ kind: 'person', id: p.id })} title={p.full}
                  className={`w-full flex items-center justify-between gap-2 py-1.5 px-1 rounded text-sm text-left hover:bg-slate-50 ${isOn({ kind: 'person', id: p.id }) ? 'bg-blue-50 text-blue-800' : 'text-slate-700'}`}>
                  <span className="truncate">{p.name}</span>
                  <span className="text-xs text-slate-500 whitespace-nowrap">{p.open} em aberto{p.late ? <strong className="text-rose-600"> · {p.late} atrasada{p.late === 1 ? '' : 's'}</strong> : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* LISTA DO INDICADOR SELECIONADO */}
      <section className="bg-white rounded-xl border border-slate-200">
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-700">{listTitle} <span className="font-normal text-slate-400">· {list.length}</span></h2>
          {filter && (
            <button type="button" onClick={() => setFilter(null)} className="text-xs text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"><X className="w-3.5 h-3.5" /> Limpar seleção</button>
          )}
        </div>
        {!list.length ? (
          <p className="px-4 py-6 text-sm text-slate-400 text-center">Nenhuma atividade nesta seleção.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="text-left font-semibold px-3 py-2">#</th>
                  <th className="text-left font-semibold px-3 py-2">Atividade</th>
                  <th className="text-left font-semibold px-3 py-2">Responsável</th>
                  <th className="text-left font-semibold px-3 py-2">Equipes</th>
                  <th className="text-left font-semibold px-3 py-2">Início</th>
                  <th className="text-left font-semibold px-3 py-2">Término</th>
                  <th className="text-right font-semibold px-3 py-2">%</th>
                  <th className="text-left font-semibold px-3 py-2">Status</th>
                  <th className="text-left font-semibold px-3 py-2">Prazo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((i) => (
                  <tr key={i.row.task.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{i.row.wbs}</td>
                    <td className="px-3 py-2 text-slate-800 min-w-[220px]">{i.row.task.name}</td>
                    <td className="px-3 py-2"><PeopleChips ids={i.row.task.assignee_ids} people={peopleById} /></td>
                    <td className="px-3 py-2 text-slate-600 text-xs">{i.row.task.team_ids.map((id) => teamById.get(id)?.name).filter(Boolean).join(', ') || '—'}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{formatBR(i.row.start)}</td>
                    <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{formatBR(i.row.end)}</td>
                    <td className="px-3 py-2 text-slate-600 text-right">{i.row.progress}%</td>
                    <td className="px-3 py-2"><StatusBadge status={i.status} /></td>
                    <td className={`px-3 py-2 text-xs whitespace-nowrap ${i.status === 'atrasado' ? 'text-rose-600 font-medium' : i.soon ? 'text-amber-600 font-medium' : 'text-slate-400'}`}>{dayText(i)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
