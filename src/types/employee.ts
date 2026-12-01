export type EmployeeStatus = 'ativo' | 'afastado' | 'desligado';

export interface Employee {
  id: string;
  registration_number?: string; // Matrícula opcional
  full_name: string;
  preferential_name?: string;
  email: string;
  cpf?: string;
  phone?: string;
  address?: string;
  emergency_contact_name?: string;
  emergency_contact_relationship?: string;
  emergency_contact_phone?: string;
  department: string;
  role_title: string;
  unit: string;
  manager?: string;
  admission_date: string;
  termination_date?: string | null;
  birth_date?: string; // Data de nascimento / Aniversário (YYYY-MM-DD)
  status: EmployeeStatus;
  /** Terceiro (prestador/parceiro de fora da organização) */
  is_third_party?: boolean;
  /** Empresa ou organização do terceiro */
  third_party_company?: string;
  /** Funcionário da organização que responde pelo terceiro */
  sponsor_employee_id?: string;
  /** Último dia de acesso do terceiro ao ERP */
  access_until?: string;
  photo_url?: string;
  restricted_notes?: string;
  created_at: string;
  updated_at: string;
}

export interface EmployeeWithRelations extends Employee {
  assets_count?: number;
  licenses_count?: number;
}

