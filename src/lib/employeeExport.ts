import { Employee, EmployeeStatus } from '../types/employee';

const HEADER_FILL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FF1E293B' } };

const STATUS_LABEL: Record<EmployeeStatus, string> = { ativo: 'Ativo', afastado: 'Afastado', desligado: 'Desligado' };

// Data como Date local ao meio-dia: o Excel mostra o dia certo sem deslocar fuso
const toDate = (iso: string | null | undefined) => {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d, 12) : null;
};

/** Excel de funcionários: as mesmas colunas do CSV (sem dados pessoais como CPF e endereço) */
export async function exportEmployeesToExcel(employees: Employee[]): Promise<void> {
  // Carregado sob demanda: a biblioteca só é baixada quando alguém exporta
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Geniantis ERP';
  const ws = wb.addWorksheet('Funcionários');
  ws.columns = [
    { header: 'Matrícula', key: 'matricula', width: 12 },
    { header: 'Nome Completo', key: 'nome', width: 34 },
    { header: 'E-mail', key: 'email', width: 34 },
    { header: 'Departamento', key: 'departamento', width: 16 },
    { header: 'Cargo', key: 'cargo', width: 24 },
    { header: 'Unidade', key: 'unidade', width: 22 },
    { header: 'Aniversário', key: 'aniversario', width: 13, style: { numFmt: 'dd/mm/yyyy' } },
    { header: 'Situação', key: 'situacao', width: 11 },
    { header: 'Vínculo', key: 'vinculo', width: 12 },
    { header: 'Empresa do terceiro', key: 'empresa', width: 24 },
  ];
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = HEADER_FILL;
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  const sorted = [...employees].sort((a, b) => a.full_name.localeCompare(b.full_name, 'pt-BR'));
  for (const e of sorted) {
    // Texto vai como texto (o ExcelJS não interpreta "=" como fórmula em strings)
    const row = ws.addRow({
      matricula: e.registration_number || '',
      nome: e.full_name,
      email: e.email,
      departamento: e.department || '',
      cargo: e.role_title || '',
      unidade: e.unit || '',
      aniversario: toDate(e.birth_date),
      situacao: STATUS_LABEL[e.status] || e.status,
      vinculo: e.is_third_party ? 'Terceiro' : 'Funcionário',
      empresa: e.third_party_company || '',
    });
    if (e.status === 'desligado') row.font = { color: { argb: 'FF94A3B8' } };
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `funcionarios_geniantis_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
