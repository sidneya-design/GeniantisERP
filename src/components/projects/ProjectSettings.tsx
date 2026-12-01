import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, BellRing, ChevronDown, Info, Layers, Plus, Save, Search, Shield, Tags, Trash2, Users, UsersRound } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { colorHex, PRESET_COLORS } from '../../services/agendaService';
import { PROJECT_LEVEL_HINT, PROJECT_LEVEL_LABEL, ProjectInput, ProjectMember, ProjectUser } from '../../types/project';
import { useConfirm } from '../common/ConfirmDialog';
import type { ProjectData } from '../../pages/ProjectDetail';
import { ProjectFields } from './ProjectFormModal';
import { MultiSelect, btnIcon, btnPrimary, btnSecondary, inputClass, selectClass, shortName } from './ProjectUi';

const Section: React.FC<{ icon: React.ElementType; title: string; hint?: React.ReactNode; children: React.ReactNode }> = ({ icon: Icon, title, hint, children }) => (
  <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
    <div>
      <h3 className="font-bold text-slate-800 flex items-center gap-2"><Icon className="w-4 h-4 text-blue-600" /> {title}</h3>
      {hint && <p className="text-xs text-slate-500 mt-1">{hint}</p>}
    </div>
    {children}
  </section>
);

const LEVELS = [1, 2, 3, 4] as const;

export const ProjectSettings: React.FC<{
  data: ProjectData;
  update: (patch: Partial<ProjectData>) => void;
  reload: () => Promise<void>;
  onDeleted: () => void;
}> = ({ data, update, reload, onDeleted }) => {
  const { project, level, phases, teams, tasks, weekly, people } = data;
  const canManage = level >= 4;
  const canEditAll = level >= 3;
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const flash = (msg: string) => { setOk(msg); setError(null); setTimeout(() => setOk(null), 3000); };
  const run = async (fn: () => Promise<void>, msg?: string) => {
    try { await fn(); if (msg) flash(msg); } catch (e: any) { setError(e?.message || 'Não foi possível salvar.'); setOk(null); }
  };

  // ---------- Equipe ----------
  const members = data.members;
  const setMembers = (m: ProjectMember[]) => update({ members: m });
  const [users, setUsers] = useState<ProjectUser[]>([]);
  const [newUser, setNewUser] = useState('');
  const [newLevel, setNewLevel] = useState<number>(2);
  useEffect(() => {
    if (canManage) ProjectService.users().then(setUsers).catch(() => setUsers([]));
  }, [project.id, canManage]);

  const memberIds = new Set(members.map((m) => m.user_id));
  const peopleMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  // Responsáveis (de antes da regra de equipe) que não são Membro ou acima
  const implicit = useMemo(() => {
    const ids = new Set([...tasks.flatMap((t) => t.assignee_ids), ...weekly.flatMap((w) => w.assignee_ids)]);
    const memberEmployees = new Set(members.filter((m) => m.level >= 2).map((m) => m.employee_id).filter(Boolean));
    return [...ids].filter((id) => !memberEmployees.has(id)).map((id) => peopleMap.get(id)).filter(Boolean)
      .sort((a, b) => a!.full_name.localeCompare(b!.full_name));
  }, [tasks, weekly, members, peopleMap]);
  const withoutLogin = implicit.filter((p) => !p!.user_id);
  const withLogin = implicit.filter((p) => !!p!.user_id);

  const grantMembers = () => run(async () => {
    for (const p of withLogin) await ProjectService.setMember(project.id, p!.user_id!, 2);
    setMembers(await ProjectService.members(project.id));
  }, 'Adicionados à equipe como Membro.');

  // Lista da equipe: busca e filtro por papel (equipes grandes)
  const [memberTerm, setMemberTerm] = useState('');
  const [memberFilter, setMemberFilter] = useState<'todos' | 'externos' | 1 | 2 | 3 | 4>('todos');
  const [showRoles, setShowRoles] = useState(false);
  const levelCount = (l: number) => members.filter((m) => m.level === l).length;
  const shownMembers = members.filter((m) => {
    if (memberFilter === 'externos' ? !m.is_external : memberFilter !== 'todos' && m.level !== memberFilter) return false;
    const t = memberTerm.trim().toLowerCase();
    return !t || m.full_name.toLowerCase().includes(t) || m.email.toLowerCase().includes(t);
  });

  const addMember = () => run(async () => {
    if (!newUser) return;
    await ProjectService.setMember(project.id, newUser, newLevel);
    const list = await ProjectService.members(project.id);
    setMembers(list);
    setNewUser('');
    // Externo sempre entra como Leitor (regra do banco); o Gerente promove depois, se quiser
    if (newLevel > 1 && list.find((x) => x.user_id === newUser)?.is_external) {
      throw new Error('Pessoa externa entrou como Leitor. Se ela puder alterar este projeto, mude o papel para Membro ou Editor na lista acima.');
    }
  }, 'Pessoa adicionada à equipe.');

  const assignedCount = (employeeId: string | null) => !employeeId ? 0
    : tasks.filter((t) => t.assignee_ids.includes(employeeId)).length + weekly.filter((w) => w.assignee_ids.includes(employeeId)).length;

  const changeLevel = async (m: ProjectMember, lvl: number) => {
    if (lvl < 2 && assignedCount(m.employee_id) > 0) {
      const ok = await confirm({
        title: `Deixar ${m.full_name} como Leitor?`,
        message: `Leitor não pode ser responsável. As ${assignedCount(m.employee_id)} tarefa(s)/atividade(s) atribuídas a essa pessoa continuam, mas ela não poderá atualizá-las.`,
        confirmLabel: 'Mudar para Leitor',
      });
      if (!ok) return;
    }
    return doChangeLevel(m, lvl);
  };

  const doChangeLevel = (m: ProjectMember, lvl: number) => run(async () => {
    await ProjectService.updateMemberLevel(project.id, m.user_id, lvl);
    setMembers(members.map((x) => (x.user_id === m.user_id ? { ...x, level: lvl as ProjectMember['level'] } : x)));
  }, 'Permissão alterada.');

  const removeMember = async (m: ProjectMember) => {
    if (!(await confirm({ title: `Tirar ${m.full_name} da equipe?`, message: assignedCount(m.employee_id)
      ? `A pessoa deixa de ver o projeto. É responsável por ${assignedCount(m.employee_id)} tarefa(s)/atividade(s), que continuam atribuídas até você trocar o responsável.`
      : 'A pessoa deixa de ver o projeto.', confirmLabel: 'Tirar', tone: 'rose' }))) return;
    run(async () => {
      await ProjectService.removeMember(project.id, m.user_id);
      setMembers(members.filter((x) => x.user_id !== m.user_id));
    }, 'Pessoa retirada da equipe.');
  };

  // ---------- Dados do projeto ----------
  const [form, setForm] = useState<ProjectInput>({
    id: project.id, name: project.name, code: project.code || '', description: project.description || '', color: project.color,
    status: project.status, start_date: project.start_date || '', end_date: project.end_date || '',
  });
  const saveProject = () => run(async () => {
    if (!form.name.trim()) throw new Error('Dê um nome ao projeto.');
    await ProjectService.update(form);
    await reload();
  }, 'Projeto salvo.');

  // ---------- Fases ----------
  const [phaseName, setPhaseName] = useState('');
  const addPhase = () => run(async () => {
    if (!phaseName.trim()) return;
    const p = await ProjectService.savePhase({ project_id: project.id, name: phaseName, color: PRESET_COLORS[phases.length % PRESET_COLORS.length].key, position: phases.length });
    update({ phases: [...phases, p] });
    setPhaseName('');
  });
  const savePhase = (id: string, fields: { name?: string; color?: string }) => run(async () => {
    const cur = phases.find((p) => p.id === id)!;
    const p = await ProjectService.savePhase({ ...cur, ...fields });
    update({ phases: phases.map((x) => (x.id === id ? p : x)) });
  });
  const removePhase = async (id: string) => {
    const n = tasks.filter((t) => t.phase_id === id).length;
    if (!(await confirm({ title: 'Excluir fase?', message: n ? `${n} tarefa(s) ficam sem fase.` : undefined, confirmLabel: 'Excluir', tone: 'rose' }))) return;
    run(async () => {
      await ProjectService.removePhase(id);
      update({ phases: phases.filter((p) => p.id !== id), tasks: tasks.map((t) => (t.phase_id === id ? { ...t, phase_id: null } : t)) });
    });
  };

  // ---------- Equipes responsáveis ----------
  const [teamName, setTeamName] = useState('');
  const addTeam = () => run(async () => {
    if (!teamName.trim()) return;
    const t = await ProjectService.saveTeam({ project_id: project.id, name: teamName, position: teams.length });
    update({ teams: [...teams, t] });
    setTeamName('');
  });
  const renameTeam = (id: string, name: string) => run(async () => {
    const cur = teams.find((t) => t.id === id)!;
    if (!name.trim() || name === cur.name) return;
    const t = await ProjectService.saveTeam({ ...cur, name });
    update({ teams: teams.map((x) => (x.id === id ? t : x)) });
  });
  // Responsável pela equipe: quem está na equipe do projeto como Membro ou acima (com cadastro de funcionário)
  const leaderOptions = useMemo(
    () => data.members.filter((m) => m.level >= 2 && m.employee_id).sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [data.members],
  );
  const setTeamLeader = (id: string, leader: string) => run(async () => {
    const cur = teams.find((t) => t.id === id)!;
    const t = await ProjectService.saveTeam({ ...cur, leader_employee_id: leader || null });
    update({ teams: teams.map((x) => (x.id === id ? t : x)) });
  });
  // Integrantes: a lista abre só na equipe clicada (com muitas equipes, a tela não cresce)
  const [openTeam, setOpenTeam] = useState<string | null>(null);
  const setTeamMembers = (id: string, ids: string[]) => run(async () => {
    const cur = teams.find((t) => t.id === id)!;
    await ProjectService.setTeamMembers(id, ids, cur.member_ids || []);
    update({ teams: teams.map((x) => (x.id === id ? { ...x, member_ids: ids } : x)) });
  });
  const removeTeam = async (id: string) => {
    const n = tasks.filter((t) => t.team_ids.includes(id)).length;
    if (!(await confirm({ title: 'Excluir equipe?', message: n ? `Ela sai de ${n} tarefa(s).` : undefined, confirmLabel: 'Excluir', tone: 'rose' }))) return;
    run(async () => {
      await ProjectService.removeTeam(id);
      update({ teams: teams.filter((t) => t.id !== id), tasks: tasks.map((t) => ({ ...t, team_ids: t.team_ids.filter((x) => x !== id) })) });
    });
  };

  // ---------- Aviso de vencimento ----------
  const [warn, setWarn] = useState(String(project.warn_days ?? 3));
  const saveWarn = () => {
    const n = Number(warn);
    if (!Number.isInteger(n) || n < 0 || n > 60) { setWarn(String(project.warn_days ?? 3)); return; }
    if (n === (project.warn_days ?? 3)) return;
    run(async () => {
      await ProjectService.setWarnDays(project.id, n);
      update({ project: { ...project, warn_days: n } });
    });
  };

  // ---------- Áreas ----------
  const [areaName, setAreaName] = useState('');
  const setAreas = (areas: string[]) => run(async () => {
    await ProjectService.setWorkAreas(project.id, areas);
    update({ project: { ...project, work_areas: areas } });
  });

  const deleteProject = async () => {
    const ok1 = await confirm({
      title: `Excluir o projeto "${project.name}"?`,
      message: `Somem o cronograma (${tasks.length} tarefas), as ${weekly.length} atividades semanais e a equipe. Isso não pode ser desfeito.`,
      confirmLabel: 'Excluir projeto', tone: 'rose',
    });
    if (!ok1) return;
    run(async () => { await ProjectService.remove(project.id); onDeleted(); });
  };

  return (
    <div className="space-y-4">
      {dialog}
      {error && <p className="text-sm text-rose-600 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> {error}</p>}
      {ok && <p className="text-sm text-emerald-700">{ok}</p>}

      <Section icon={Users} title="Equipe do projeto e permissões" hint="Só quem está nesta lista vê o projeto. A pessoa também precisa abrir o módulo Projetos (Usuários › Módulos) — o perfil Funcionário já vem com ele.">
        <button type="button" onClick={() => setShowRoles((v) => !v)} className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1" aria-expanded={showRoles}>
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showRoles ? 'rotate-180' : ''}`} /> O que cada papel pode fazer
        </button>
        {showRoles && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
            {LEVELS.map((l) => (
              <div key={l} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"><strong className="text-slate-800">{PROJECT_LEVEL_LABEL[l]}</strong><p className="text-slate-500">{PROJECT_LEVEL_HINT[l]}</p></div>
            ))}
            <div className="sm:col-span-2 lg:col-span-4 rounded-lg border border-orange-200 bg-orange-50/60 px-3 py-2 text-orange-800">
              <strong>Externo (terceiros):</strong> entra como Leitor; o Gerente pode liberar até Editor neste projeto. Nunca Gerente.
            </div>
          </div>
        )}

        {members.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input className={`${inputClass} pl-8 py-1.5`} value={memberTerm} onChange={(e) => setMemberTerm(e.target.value)} placeholder="Buscar na equipe…" aria-label="Buscar na equipe" />
            </div>
            <div className="flex flex-wrap gap-1 text-xs">
              {([['todos', `Todos ${members.length}`], ...LEVELS.filter((l) => levelCount(l) > 0).map((l) => [l, `${PROJECT_LEVEL_LABEL[l]} ${levelCount(l)}`]),
                ...(members.some((m) => m.is_external) ? [['externos', `Externos ${members.filter((m) => m.is_external).length}`]] : [])] as [typeof memberFilter, string][]).map(([k, label]) => (
                <button key={String(k)} type="button" onClick={() => setMemberFilter(k)} aria-pressed={memberFilter === k}
                  className={`px-2.5 py-1 rounded-full border ${memberFilter === k ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="scroll-roomy divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-[360px] overflow-y-auto">
          {members.length === 0 && <p className="px-3 py-3 text-sm text-slate-500">Ninguém na equipe ainda.</p>}
          {members.length > 0 && shownMembers.length === 0 && <p className="px-3 py-3 text-sm text-slate-500">Ninguém com esse filtro.</p>}
          {shownMembers.map((m) => (
            <div key={m.user_id} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-800 truncate flex items-center gap-1.5">
                  <span className="truncate">{m.full_name}</span>
                  {m.is_external && (
                    <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200" title="Terceiro: começa como Leitor e pode ir no máximo até Editor">
                      Externo
                    </span>
                  )}
                </p>
                <p className="text-xs text-slate-500 truncate">{m.email}{!m.employee_id && ' · sem cadastro de funcionário ligado'}</p>
              </div>
              <select className={`${selectClass}`} value={m.level} disabled={!canManage} onChange={(e) => changeLevel(m, Number(e.target.value))}>
                {LEVELS.filter((l) => !m.is_external || l <= 3).map((l) => <option key={l} value={l}>{PROJECT_LEVEL_LABEL[l]}</option>)}
              </select>
              {canManage && <button className={`${btnIcon} hover:text-rose-600`} onClick={() => removeMember(m)} title="Tirar da equipe"><Trash2 className="w-4 h-4" /></button>}
            </div>
          ))}
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <select className={`${inputClass} flex-1 min-w-[220px]`} value={newUser} onChange={(e) => setNewUser(e.target.value)}>
              <option value="">Adicionar usuário…</option>
              {users.filter((u) => !memberIds.has(u.id)).map((u) => <option key={u.id} value={u.id}>{u.full_name} — {u.email}</option>)}
            </select>
            <select className={`${selectClass}`} value={newLevel} onChange={(e) => setNewLevel(Number(e.target.value))}>
              {LEVELS.map((l) => <option key={l} value={l}>{PROJECT_LEVEL_LABEL[l]}</option>)}
            </select>
            <button className={btnPrimary} onClick={addMember} disabled={!newUser}><Plus className="w-4 h-4" /> Adicionar</button>
          </div>
        )}
        {implicit.length > 0 && (
          <div className="text-xs text-slate-700 bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
            <p className="flex items-center gap-1 font-semibold text-amber-800"><Info className="w-3.5 h-3.5" /> Responsáveis fora da equipe ({implicit.length})</p>
            <p>Estão em tarefas ou atividades, mas não são Membro do projeto: não veem o projeto nem atualizam o que é deles.</p>
            {withLogin.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span>{withLogin.map((p) => shortName(p)).join(', ')}</span>
                {canManage && <button className={btnSecondary} onClick={grantMembers}><Plus className="w-4 h-4" /> Adicionar como Membro</button>}
              </div>
            )}
            {withoutLogin.length > 0 && (
              <p className="text-amber-700">Sem usuário no ERP: {withoutLogin.map((p) => shortName(p)).join(', ')}. Crie o acesso em Usuários e ligue ao cadastro de funcionário.</p>
            )}
          </div>
        )}
      </Section>

      <div className="grid lg:grid-cols-2 gap-4">
        <Section icon={Layers} title="Fases" hint="Agrupam as tarefas e dão a cor das barras no Gantt.">
          <div className="space-y-2">
            {phases.map((p) => (
              <div key={p.id} className="flex items-center gap-2">
                <select
                  className="w-9 h-9 rounded-lg border border-slate-300 text-transparent cursor-pointer disabled:cursor-default" style={{ background: colorHex(p.color) }}
                  value={p.color} disabled={!canEditAll} onChange={(e) => savePhase(p.id, { color: e.target.value })} title="Cor"
                >
                  {PRESET_COLORS.map((c) => <option key={c.key} value={c.key} className="text-slate-800">{c.label}</option>)}
                </select>
                <input className={inputClass} defaultValue={p.name} disabled={!canEditAll} onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && savePhase(p.id, { name: e.target.value })} />
                <span className="text-xs text-slate-400 w-14 text-right">{tasks.filter((t) => t.phase_id === p.id).length} tar.</span>
                {canEditAll && <button className={`${btnIcon} hover:text-rose-600`} onClick={() => removePhase(p.id)}><Trash2 className="w-4 h-4" /></button>}
              </div>
            ))}
            {canEditAll && (
              <div className="flex gap-2">
                <input className={inputClass} placeholder="Nova fase…" value={phaseName} onChange={(e) => setPhaseName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addPhase()} />
                <button className={btnSecondary} onClick={addPhase} disabled={!phaseName.trim()}><Plus className="w-4 h-4" /></button>
              </div>
            )}
          </div>
        </Section>

        <Section icon={UsersRound} title="Equipes responsáveis" hint="Grupos que aparecem como responsáveis no cronograma (ex.: Equipe Matemática, Equipe da SEDUC-SP). Responsável e integrantes de cada equipe recebem os alertas de prazo das atividades dela; só o Gerente os define.">
          <div className="space-y-1.5">
            {teams.map((t) => (
              <div key={t.id} className={`rounded-lg border p-1.5 ${openTeam === t.id ? 'border-blue-200 bg-blue-50/30 space-y-1.5' : 'border-slate-200'}`}>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input className={inputClass} defaultValue={t.name} disabled={!canEditAll} onBlur={(e) => renameTeam(t.id, e.target.value)} aria-label="Nome da equipe" />
                <select
                  className={`${selectClass} sm:w-56 sm:max-w-none`}
                  value={t.leader_employee_id || ''}
                  // Só o Gerente define o responsável (o banco também confere)
                  disabled={!canManage}
                  onChange={(e) => setTeamLeader(t.id, e.target.value)}
                  aria-label={`Responsável pela ${t.name}`}
                  title={canManage ? 'Responsável pela equipe' : 'Só o Gerente do projeto define o responsável pela equipe'}
                >
                  <option value="">Sem responsável</option>
                  {leaderOptions.map((m) => <option key={m.user_id} value={m.employee_id!}>{m.full_name}</option>)}
                  {t.leader_employee_id && !leaderOptions.some((m) => m.employee_id === t.leader_employee_id) && (
                    <option value={t.leader_employee_id}>(fora da equipe do projeto)</option>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => setOpenTeam(openTeam === t.id ? null : t.id)}
                  aria-expanded={openTeam === t.id}
                  title={(t.member_ids || []).map((id) => people.find((p) => p.id === id)?.full_name || '?').join('\n') || 'Sem integrantes'}
                  className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs whitespace-nowrap ${openTeam === t.id ? 'border-blue-300 bg-white text-blue-700' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  <UsersRound className="w-3.5 h-3.5" />
                  {(t.member_ids || []).length} integrante{(t.member_ids || []).length === 1 ? '' : 's'}
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openTeam === t.id ? 'rotate-180' : ''}`} />
                </button>
                <span className="text-xs text-slate-400 w-12 text-right whitespace-nowrap">{tasks.filter((x) => x.team_ids.includes(t.id)).length} tar.</span>
                {canEditAll && <button className={`${btnIcon} hover:text-rose-600`} onClick={() => removeTeam(t.id)}><Trash2 className="w-4 h-4" /></button>}
              </div>
                {openTeam === t.id && <div>
                  <MultiSelect
                    options={leaderOptions.map((m) => ({ id: m.employee_id!, name: m.full_name }))}
                    value={t.member_ids || []}
                    onChange={(ids) => setTeamMembers(t.id, ids)}
                    getLabel={(o) => o.name}
                    placeholder={canManage ? 'Integrantes da equipe (recebem os alertas de prazo)…' : 'Sem integrantes'}
                    disabled={!canManage}
                  />
                </div>}
              </div>
            ))}
            {canEditAll && (
              <div className="flex gap-2">
                <input className={inputClass} placeholder="Nova equipe…" value={teamName} onChange={(e) => setTeamName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addTeam()} />
                <button className={btnSecondary} onClick={addTeam} disabled={!teamName.trim()}><Plus className="w-4 h-4" /></button>
              </div>
            )}
          </div>
        </Section>
      </div>

      <Section icon={BellRing} title="Alertas de vencimento" hint="Todo dia às 8h15, o responsável pela atividade e os Gerentes do projeto recebem aviso no sino e por e-mail do que vai vencer ou atrasou.">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          Avisar com
          <input type="number" min={0} max={60} className={`${inputClass} w-20`} value={warn} disabled={!canManage}
            onChange={(e) => setWarn(e.target.value)} onBlur={saveWarn} onKeyDown={(e) => { if (e.key === 'Enter') saveWarn(); }} />
          dias corridos de antecedência
        </label>
        <p className="text-xs text-slate-500">Cada pessoa recebe um aviso por atividade quando ela entra nesse prazo e outro se atrasar. Também é o padrão do aviso no Painel.</p>
      </Section>

      <Section icon={Tags} title="Áreas de trabalho" hint="Opções da coluna Área nas atividades semanais.">
        <div className="flex flex-wrap gap-2">
          {project.work_areas.map((a) => (
            <span key={a} className="inline-flex items-center gap-1 text-sm bg-slate-100 border border-slate-200 rounded-full pl-3 pr-1 py-0.5">
              {a}
              {canManage && <button className="p-0.5 text-slate-400 hover:text-rose-600" onClick={() => setAreas(project.work_areas.filter((x) => x !== a))} aria-label={`Tirar ${a}`}><Trash2 className="w-3.5 h-3.5" /></button>}
            </span>
          ))}
        </div>
        {canManage && (
          <div className="flex gap-2 max-w-md">
            <input className={inputClass} placeholder="Nova área…" value={areaName} onChange={(e) => setAreaName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && areaName.trim() && !project.work_areas.includes(areaName.trim())) { setAreas([...project.work_areas, areaName.trim()]); setAreaName(''); } }} />
            <button className={btnSecondary} disabled={!areaName.trim() || project.work_areas.includes(areaName.trim())}
              onClick={() => { setAreas([...project.work_areas, areaName.trim()]); setAreaName(''); }}><Plus className="w-4 h-4" /></button>
          </div>
        )}
      </Section>

      <Section icon={Shield} title="Dados do projeto">
        <ProjectFields form={form} setForm={setForm} disabled={!canManage} />
        {canManage && (
          <div className="flex flex-wrap justify-between gap-2 pt-2">
            <button className="text-sm text-rose-600 hover:underline inline-flex items-center gap-1" onClick={deleteProject}><Trash2 className="w-4 h-4" /> Excluir projeto</button>
            <button className={btnPrimary} onClick={saveProject}><Save className="w-4 h-4" /> Salvar</button>
          </div>
        )}
      </Section>
    </div>
  );
};
