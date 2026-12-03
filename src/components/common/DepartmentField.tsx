import React from 'react';
import { DEPARTMENTS } from '../../lib/departments';
import { DepartmentAccess, selectableDepartments } from '../../services/departmentAccessService';

/**
 * Departamento dono de um cadastro. Mostra só os departamentos que a pessoa vê;
 * com um só, o campo fica travado nele.
 */
export const DepartmentField: React.FC<{
  value: string | null | undefined;
  onChange: (department: string) => void;
  access: DepartmentAccess | null;
  className?: string;
}> = ({ value, onChange, access, className }) => {
  const options = selectableDepartments(access, DEPARTMENTS);
  const current = value || '';
  // Valor antigo fora da lista (ex.: departamento renomeado) continua aparecendo
  const list = current && !options.includes(current) ? [current, ...options] : options;
  return (
    <select
      required
      value={current}
      onChange={(e) => onChange(e.target.value)}
      disabled={options.length <= 1}
      className={`${className || ''} disabled:bg-slate-50 disabled:text-slate-600`}
    >
      {!current && <option value="">Selecione</option>}
      {list.map((d) => <option key={d} value={d}>{d}</option>)}
    </select>
  );
};
