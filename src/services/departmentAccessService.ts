import { supabase } from '../lib/supabase';
import { friendlyDbMessage } from '../lib/dbErrors';

/** Departamentos que a pessoa vê em Fornecedores & Contratos e Assinaturas & Licenças */
export interface DepartmentAccess {
  /** Vê todos os departamentos (Admin, ou marcado "Todos" pelo Admin) */
  all: boolean;
  /** Departamentos que vê (quando não vê todos) */
  departments: string[];
  /** Departamento do funcionário vinculado ao usuário */
  own: string | null;
}

/** '*' na tabela = todos os departamentos */
export const ALL_DEPARTMENTS = '*';

const MIGRATION_MSG = 'A separação por departamento ainda não existe no Supabase. Rode a migration 20261203000082_department_scope.sql.';

function fail(error: { message: string; code?: string } | null): never {
  if (error?.code === '42P01' || error?.code === 'PGRST202' || /does not exist|schema cache|Could not find the function/i.test(error?.message || '')) {
    throw new Error(MIGRATION_MSG);
  }
  throw new Error(friendlyDbMessage(error?.message));
}

export const DepartmentAccessService = {
  /** O que a pessoa logada vê */
  async mine(): Promise<DepartmentAccess> {
    const { data, error } = await supabase.rpc('my_department_access');
    if (error) fail(error);
    const d = (data || {}) as Partial<DepartmentAccess>;
    return { all: !!d.all, departments: Array.isArray(d.departments) ? d.departments : [], own: d.own || null };
  },

  /** Departamentos marcados para uma pessoa (só o Admin lê de outros): null = nenhum */
  async forUser(userId: string): Promise<string[] | null> {
    const { data, error } = await supabase.from('user_department_access').select('department_name').eq('user_id', userId);
    if (error) fail(error);
    const list = (data || []).map((r: any) => r.department_name as string);
    return list.length ? list : null;
  },

  /** Departamentos de todos os usuários (só o Admin lê todos): user_id → lista */
  async all(): Promise<Record<string, string[]>> {
    const { data, error } = await supabase.from('user_department_access').select('user_id, department_name');
    if (error) fail(error);
    const out: Record<string, string[]> = {};
    for (const r of (data || []) as { user_id: string; department_name: string }[]) {
      (out[r.user_id] ||= []).push(r.department_name);
    }
    return out;
  },

  /** Grava os departamentos (null = nenhum; [ALL_DEPARTMENTS] = todos) */
  async save(userId: string, departments: string[] | null): Promise<void> {
    // Uma só transação no banco (só o Admin): não fica pela metade se algo falhar
    const { error } = await supabase.rpc('admin_set_user_departments', { p_user: userId, p_departments: departments || [] });
    if (error) {
      if (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')) {
        throw new Error('Rode a migration 20261203000084_department_scope_hardening.sql no Supabase.');
      }
      fail(error);
    }
  },
};

/** Departamentos que a pessoa pode escolher ao cadastrar */
export function selectableDepartments(access: DepartmentAccess | null, all: string[]): string[] {
  if (!access) return [];
  return access.all ? all : access.departments;
}

/** Departamento sugerido para um cadastro novo */
export function defaultDepartment(access: DepartmentAccess | null, all: string[]): string {
  const options = selectableDepartments(access, all);
  if (access?.own && options.includes(access.own)) return access.own;
  return options[0] || 'TI';
}
