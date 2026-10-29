export type Profession = 'DOCTOR' | 'NURSE' | 'MIDWIFE' | 'TECHNICIAN' | 'OTHER';

export interface Employee {
  id: string;
  fullName: string;
  profession: Profession;
  fte: string;
  active: boolean;
  skills: string[];
  department: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeePage {
  items: Employee[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface EmployeeValues {
  fullName: string;
  profession: Profession;
  skills: string[];
  fte: number;
}

export const professionLabels: Record<Profession, string> = {
  DOCTOR: 'Doktor',
  NURSE: 'Hemşire',
  MIDWIFE: 'Ebe',
  TECHNICIAN: 'Teknisyen',
  OTHER: 'Diğer',
};
