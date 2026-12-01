import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, KeyRound, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { ProjectService } from '../../services/projectService';
import { colorHex } from '../../services/agendaService';
import { PROJECT_LEVEL_HINT, PROJECT_LEVEL_LABEL, ProjectSummary, ProjectUser } from '../../types/project';
import { Modal, btnSecondary, inputClass } from './ProjectUi';

type Grid = Record<string, Record<string, number>>; // usuário → projeto → nível

/**
 * Acesso de cada pessoa a cada projeto, numa tabela só.
 * Mostra os projetos que a pessoa logada gerencia (nível 4).
 */
export const ProjectAccessModal: React.FC<{ projects: ProjectSummary[]; onClose: () => void }> = ({ projects, onClose }) => {
  const managed = useMemo(() => projects.filter((p) => p.level >= 4), [projects]);
  const [users, setUsers] = useState<ProjectUser[]>([]);
  const [grid, setGrid] = useState<Grid>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [onlyWithAccess, setOnlyWithAccess] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [u, m] = await Promise.all([
          ProjectService.users(),
          managed.length
            ? supabase.from('project_members').select('project_id, user_id, level').in('project_id', managed.map((p) => p.id))
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (m.error) throw new Error(m.error.message);
        const g: Grid = {};
        for (const row of (m.data || []) as { project_id: string; user_id: string; level: number }[]) {
          g[row.user_id] = { ...(g[row.user_id] || {}), [row.project_id]: row.level };
        }
        setUsers(u);
        setGrid(g);
      } catch (e: any) {
        setError(e?.message || 'Não foi possível carregar os acessos.');
      } finally {
        setLoading(false);
      }
    })();
  }, [managed]);

  const setLevel = async (userId: string, projectId: string, level: number) => {
    const key = `${userId}:${projectId}`;
    const before = grid[userId]?.[projectId] || 0;
    setGrid((g) => ({ ...g, [userId]: { ...(g[userId] || {}), [projectId]: level } }));
    setSaving(key);
    setError(null);
    try {
      if (level === 0) await ProjectService.removeMember(projectId, userId);
      else await ProjectService.setMember(projectId, userId, level);
    } catch (e: any) {
      setGrid((g) => ({ ...g, [userId]: { ...(g[userId] || {}), [projectId]: before } }));
      setError(e?.message || 'Não foi possível salvar.');
    } finally {
      setSaving(null);
    }
  };

  const visibleUsers = useMemo(() => {
    const t = search.trim().toLowerCase();
    return users.filter((u) => {
      if (t && !u.full_name?.toLowerCase().includes(t) && !u.email?.toLowerCase().includes(t)) return false;
      if (onlyWithAccess && !Object.values(grid[u.id] || {}).some((l) => l > 0)) return false;
      return true;
    });
  }, [users, search, onlyWithAccess, grid]);

  return (
    <Modal title={<><KeyRound className="w-5 h-5 text-blue-600" /> Acessos aos projetos</>} onClose={onClose} wide>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          Escolha quem entra em cada projeto. <strong>—</strong> = não vê o projeto. Só aparecem os projetos que você gerencia.
        </p>
        <div className="grid sm:grid-cols-4 gap-2 text-[11px]">
          {([1, 2, 3, 4] as const).map((l) => (
            <div key={l} className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5"><strong className="text-slate-800">{PROJECT_LEVEL_LABEL[l]}</strong> — <span className="text-slate-500">{PROJECT_LEVEL_HINT[l]}</span></div>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar pessoa…" className={`${inputClass} pl-9 py-1.5`} />
          </div>
          <label className="inline-flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={onlyWithAccess} onChange={(e) => setOnlyWithAccess(e.target.checked)} className="rounded border-slate-300" />
            Só quem já tem acesso
          </label>
        </div>

        {error && <p className="text-sm text-rose-600 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> {error}</p>}

        {loading ? (
          <div className="flex justify-center py-10"><div className="w-7 h-7 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" /></div>
        ) : managed.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">Você não gerencia nenhum projeto.</p>
        ) : (
          <div className="overflow-auto border border-slate-200 rounded-lg max-h-[55vh]">
            <table className="text-sm min-w-full">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold text-slate-600 sticky left-0 bg-slate-50 min-w-[220px]">Pessoa</th>
                  {managed.map((p) => (
                    <th key={p.id} className="px-2 py-2 font-semibold text-slate-700 text-left min-w-[140px]">
                      <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ background: colorHex(p.color) }} />{p.code || p.name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleUsers.map((u) => (
                  <tr key={u.id} className="border-t border-slate-100">
                    <td className="px-3 py-1.5 sticky left-0 bg-white">
                      <p className="font-medium text-slate-800 truncate">{u.full_name || u.email}</p>
                      <p className="text-xs text-slate-400 truncate">{u.email}</p>
                    </td>
                    {managed.map((p) => {
                      const lvl = grid[u.id]?.[p.id] || 0;
                      return (
                        <td key={p.id} className="px-2 py-1.5">
                          <select
                            value={lvl}
                            disabled={saving === `${u.id}:${p.id}`}
                            onChange={(e) => setLevel(u.id, p.id, Number(e.target.value))}
                            className={`w-full border rounded-md text-xs py-1 px-1.5 ${lvl ? 'border-blue-300 bg-blue-50 text-blue-800 font-medium' : 'border-slate-200 text-slate-400'}`}
                          >
                            <option value={0}>—</option>
                            {([1, 2, 3, 4] as const).map((l) => <option key={l} value={l}>{PROJECT_LEVEL_LABEL[l]}</option>)}
                          </select>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {visibleUsers.length === 0 && <tr><td colSpan={managed.length + 1} className="px-3 py-6 text-center text-slate-500">Ninguém encontrado.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-slate-500">
          Cada pessoa só vê os projetos liberados aqui (o Admin do ERP vê todos). Para alguém que não é Funcionário abrir o módulo,
          libere <strong>Projetos</strong> em Usuários › Módulos.
        </p>
        <div className="flex justify-end"><button className={btnSecondary} onClick={onClose}>Fechar</button></div>
      </div>
    </Modal>
  );
};
