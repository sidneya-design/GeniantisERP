import { useEffect, useState } from 'react';
import { DepartmentAccess, DepartmentAccessService } from '../services/departmentAccessService';

/** Departamentos que a pessoa logada vê (null enquanto carrega) */
export function useDepartmentAccess(): { access: DepartmentAccess | null; error: string | null } {
  const [access, setAccess] = useState<DepartmentAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    DepartmentAccessService.mine()
      .then((a) => { if (alive) setAccess(a); })
      .catch((e: any) => {
        if (!alive) return;
        setError(e?.message || 'Não foi possível carregar os departamentos.');
        setAccess({ all: false, departments: [], own: null });
      });
    return () => { alive = false; };
  }, []);
  return { access, error };
}
