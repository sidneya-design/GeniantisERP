import React, { useMemo, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { ProjectService } from '../../services/projectService';
import { PROJECT_LEVEL_LABEL, ProjectMember, ProjectPerson, ProjectUser } from '../../types/project';
import type { ProjectData } from '../../pages/ProjectDetail';
import { MultiSelect, btnPrimary, btnSecondary, inputClass, shortName } from './ProjectUi';

/**
 * Responsáveis: só quem está na equipe do projeto como Membro ou acima.
 * O Gerente pode adicionar alguém à equipe (como Membro) sem sair da tela.
 */
export const AssigneePicker: React.FC<{
  data: ProjectData;
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  onMembersChanged: (members: ProjectMember[]) => void;
}> = ({ data, value, onChange, disabled, onMembersChanged }) => {
  const { people, members, level, project } = data;
  const [adding, setAdding] = useState(false);
  const [users, setUsers] = useState<ProjectUser[] | null>(null);
  const [userId, setUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const peopleMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const options = useMemo(() => {
    const list: (ProjectPerson & { hint: string })[] = [];
    const seen = new Set<string>();
    for (const m of members) {
      if (m.level < 2 || !m.employee_id || seen.has(m.employee_id)) continue;
      seen.add(m.employee_id);
      const p = peopleMap.get(m.employee_id);
      list.push({
        id: m.employee_id,
        full_name: p?.full_name || m.full_name,
        preferential_name: p?.preferential_name || null,
        department_name: p?.department_name || null,
        user_id: m.user_id,
        hint: PROJECT_LEVEL_LABEL[m.level],
      });
    }
    // Responsáveis antigos que saíram da equipe continuam aparecendo para poder tirar
    for (const id of value) {
      if (seen.has(id)) continue;
      const p = peopleMap.get(id);
      list.push({ id, full_name: p?.full_name || '(removido)', preferential_name: p?.preferential_name || null, department_name: null, user_id: null, hint: 'fora da equipe' });
    }
    return list.sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [members, peopleMap, value]);

  const openAdd = async () => {
    setAdding(true);
    setError(null);
    if (!users) {
      try { setUsers(await ProjectService.users()); } catch (e: any) { setError(e?.message || 'Não foi possível carregar os usuários.'); }
    }
  };

  const memberUserIds = new Set(members.map((m) => m.user_id));
  const candidates = (users || []).filter((u) => !memberUserIds.has(u.id) && u.employee_id);

  const add = async () => {
    const u = candidates.find((x) => x.id === userId);
    if (!u) return;
    setBusy(true);
    setError(null);
    try {
      await ProjectService.setMember(project.id, u.id, 2);
      onMembersChanged(await ProjectService.members(project.id));
      if (u.employee_id && !value.includes(u.employee_id)) onChange([...value, u.employee_id]);
      setAdding(false);
      setUserId('');
    } catch (e: any) {
      setError(e?.message || 'Não foi possível adicionar à equipe.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <MultiSelect
        options={options} value={value} disabled={disabled}
        placeholder={options.length ? 'Membros da equipe…' : 'A equipe ainda não tem membros'}
        onChange={onChange}
        getLabel={(p) => shortName(p)} getHint={(p) => p.hint}
      />
      {!disabled && level >= 4 && !adding && (
        <button type="button" onClick={openAdd} className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
          <UserPlus className="w-3.5 h-3.5" /> Adicionar pessoa à equipe
        </button>
      )}
      {adding && (
        <div className="flex flex-wrap gap-2 items-center bg-slate-50 border border-slate-200 rounded-lg p-2">
          <select className={`${inputClass} flex-1 min-w-[200px] py-1.5`} value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">{users ? (candidates.length ? 'Escolher usuário…' : 'Todos os usuários com cadastro já estão na equipe') : 'Carregando…'}</option>
            {candidates.map((u) => <option key={u.id} value={u.id}>{u.full_name} — {u.email}</option>)}
          </select>
          <button type="button" className={btnPrimary} onClick={add} disabled={!userId || busy}>{busy ? 'Adicionando…' : 'Adicionar como Membro'}</button>
          <button type="button" className={btnSecondary} onClick={() => setAdding(false)}>Cancelar</button>
        </div>
      )}
      {!disabled && level < 4 && <p className="text-[11px] text-slate-500">Só membros da equipe. Para incluir alguém, fale com o Gerente do projeto.</p>}
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </div>
  );
};
