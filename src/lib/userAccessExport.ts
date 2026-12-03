import { UserProfile } from '../types';
import { Employee } from '../types/employee';
import { ROLE_INFO } from '../services/userService';
import { ALL_DEPARTMENTS } from '../services/departmentAccessService';
import { LEVEL_LABEL, levelLabel, MODULE_CATALOG, ModuleOverrides, PermissionLevel, roleDefaultLevel } from './permissions';

export interface UserAccessExportData {
  users: UserProfile[];
  overrides: Record<string, ModuleOverrides>;
  employees: Employee[];
  /** user_id → departamentos marcados ('*' = todos) */
  departments: Record<string, string[]>;
}

const HEADER_FILL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FF1E293B' } };
// Ajuste por pessoa (diferente do padrão do perfil)
const CHANGED_FILL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFEF3C7' } };
const NONE_FONT = { color: { argb: 'FF94A3B8' } };

/** Nível que vale para a pessoa num módulo (mesma regra da tela Usuários › Módulos) */
function effectiveLevel(u: UserProfile, key: (typeof MODULE_CATALOG)[number]['key'], overrides: ModuleOverrides) {
  const m = MODULE_CATALOG.find((x) => x.key === key)!;
  const max: number = u.role === 'admin' ? (m.maxLevel ?? 3)
    : u.role === 'externo' ? (key === 'projects' ? 1 : 0)
    : (m.maxLevel ?? 3);
  const base = u.role === 'admin' ? 3 : roleDefaultLevel(u.role, key);
  const raw = u.role === 'admin' ? 3 : overrides[key] ?? base;
  return {
    level: Math.min(raw, max) as PermissionLevel,
    changed: u.role !== 'admin' && Math.min(raw, max) !== Math.min(base, max),
  };
}

function departmentsText(u: UserProfile, list: string[] | undefined): string {
  if (u.role === 'admin') return 'Todos (Admin)';
  if (!list?.length) return 'Nenhum';
  if (list.includes(ALL_DEPARTMENTS)) return 'Todos';
  return [...list].sort().join(', ');
}

export async function exportUserAccessToExcel(data: UserAccessExportData): Promise<void> {
  // Carregado sob demanda: a biblioteca só é baixada quando alguém exporta
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Geniantis ERP';

  const employeeById = new Map(data.employees.map((e) => [e.id, e]));
  const users = [...data.users].sort((a, b) =>
    Number(b.is_active) - Number(a.is_active) || (a.full_name || a.email).localeCompare(b.full_name || b.email, 'pt-BR'));

  // ---------- Aba 1: uma linha por usuário, uma coluna por módulo ----------
  const ws = wb.addWorksheet('Módulos por usuário');
  ws.columns = [
    { header: 'Nome', key: 'nome', width: 30 },
    { header: 'E-mail', key: 'email', width: 32 },
    { header: 'Perfil', key: 'perfil', width: 14 },
    { header: 'Situação', key: 'situacao', width: 10 },
    { header: 'Funcionário vinculado', key: 'funcionario', width: 28 },
    { header: 'Departamento do funcionário', key: 'depto_func', width: 18 },
    { header: 'Departamentos que vê (Fornecedores e Assinaturas)', key: 'deptos', width: 36 },
    ...MODULE_CATALOG.map((m) => ({ header: m.label, key: m.key, width: Math.max(12, Math.min(m.label.length + 2, 24)) })),
    { header: 'Usuários, Logs e Configurações', key: 'admin_only', width: 16 },
  ];
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = HEADER_FILL;
  header.alignment = { vertical: 'middle', wrapText: true };
  header.height = 42;
  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 1 }];

  for (const u of users) {
    const emp = u.employee_id ? employeeById.get(u.employee_id) : undefined;
    const ov = data.overrides[u.id] || {};
    const values: Record<string, string> = {
      nome: u.full_name || '—',
      email: u.email,
      perfil: ROLE_INFO[u.role]?.label || u.role,
      situacao: u.is_active ? 'Ativo' : 'Inativo',
      funcionario: emp ? emp.preferential_name || emp.full_name : '—',
      depto_func: emp?.department || '—',
      deptos: departmentsText(u, data.departments[u.id]),
      admin_only: u.role === 'admin' ? 'Sim' : 'Não',
    };
    const changed: string[] = [];
    for (const m of MODULE_CATALOG) {
      const { level, changed: diff } = effectiveLevel(u, m.key, ov);
      values[m.key] = level === 0 ? LEVEL_LABEL[0] : levelLabel(m.key, level);
      if (diff) changed.push(m.key);
    }
    const row = ws.addRow(values);
    if (!u.is_active) row.font = { italic: true, color: { argb: 'FF64748B' } };
    for (const m of MODULE_CATALOG) {
      const cell = row.getCell(m.key);
      if (changed.includes(m.key)) cell.fill = CHANGED_FILL;
      if (values[m.key] === LEVEL_LABEL[0] && u.is_active) cell.font = NONE_FONT;
    }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };

  // ---------- Aba 2: legenda ----------
  const leg = wb.addWorksheet('Legenda');
  leg.columns = [{ key: 'a', width: 34 }, { key: 'b', width: 90 }];
  const title = leg.addRow({ a: 'Módulos liberados por usuário' });
  title.font = { bold: true, size: 14 };
  leg.addRow({ a: `Gerado em ${new Date().toLocaleString('pt-BR')}` }).font = { italic: true, color: { argb: 'FF64748B' } };
  leg.addRow({});
  const rows: [string, string][] = [
    ['Sem acesso', 'O módulo não aparece para a pessoa.'],
    ['Ver', 'Abre e consulta.'],
    ['Editar', 'Ver + inclui e altera.'],
    ['Excluir', 'Editar + exclui.'],
    ['Célula amarela', 'Ajuste feito para a pessoa em Usuários › Módulos (diferente do padrão do perfil).'],
    ['Departamentos que vê', 'Vale para Fornecedores & Contratos (com contratos, PDFs e senhas) e Assinaturas & Licenças. Só o Admin libera.'],
    ['Usuários, Logs e Configurações', 'Sempre só do Admin.'],
  ];
  for (const [a, b] of rows) {
    const r = leg.addRow({ a, b });
    r.getCell('a').font = { bold: true };
    if (a === 'Célula amarela') r.getCell('a').fill = CHANGED_FILL;
  }
  leg.addRow({});
  const sub = leg.addRow({ a: 'Nomes próprios de níveis' });
  sub.font = { bold: true };
  for (const m of MODULE_CATALOG.filter((x) => x.levelLabels)) {
    const names = ([1, 2, 3] as PermissionLevel[]).filter((l) => l <= (m.maxLevel ?? 3)).map((l) => levelLabel(m.key, l)).join(' · ');
    leg.addRow({ a: m.label, b: names });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `modulos-por-usuario-${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
