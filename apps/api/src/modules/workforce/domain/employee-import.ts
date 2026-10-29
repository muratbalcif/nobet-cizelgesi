import { assertValidFte, normalizeSkillLabelsForEmployee } from './employee-data';

export const EMPLOYEE_IMPORT_PROFESSIONS = ['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'] as const;
export type EmployeeImportProfession = typeof EMPLOYEE_IMPORT_PROFESSIONS[number];

export type EmployeeImportField = 'fullName' | 'profession' | 'skills' | 'fte' | 'department';
export type EmployeeImportMapping = Partial<Record<EmployeeImportField, number>>;

export interface EmployeeImportSourceRow {
  sourceRow: number;
  cells: string[];
  formulaColumns?: number[];
}

export interface ParsedEmployeeFile {
  headers: string[];
  rows: EmployeeImportSourceRow[];
  formulaCells: string[];
}

export interface EmployeeImportReadyData {
  fullName: string;
  profession: EmployeeImportProfession;
  skills: string[];
  fte: number;
  departmentId?: string;
}

export interface EmployeeImportWorkspaceEmployee {
  fullName: string;
}

export interface EmployeeImportDepartment {
  id: string;
  name: string;
}

export interface EmployeeImportRowResult {
  sourceRow: number;
  status: 'READY' | 'INVALID' | 'DUPLICATE';
  employee?: EmployeeImportReadyData;
  errorCodes: string[];
}

const FORMULA_PREFIX = /^[\s\u0000-\u001f]*[=+\-@]/u;

export class EmployeeImportFileError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'EmployeeImportFileError';
  }
}

function normalizedName(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').normalize('NFKC').toLocaleLowerCase('tr-TR');
}

function mappedCell(row: EmployeeImportSourceRow, mapping: EmployeeImportMapping, field: EmployeeImportField): string {
  const index = mapping[field];
  return index === undefined ? '' : row.cells[index] ?? '';
}

function parseFte(value: string): number {
  const source = value.trim();
  if (!/^(?:0|1|0?[.,]\d{1,2}|1[.,]0{1,2})$/u.test(source)) throw new Error('FTE_INVALID');
  const parsed = Number(source.replace(',', '.'));
  assertValidFte(parsed);
  return parsed;
}

function parseSkills(value: string): string[] {
  if (!value.trim()) return [];
  return normalizeSkillLabelsForEmployee(value.split(/[;,]/u).filter((part) => part.trim()));
}

function duplicateSet(names: string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const name of names) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
}

export function validateEmployeeImportRows(
  sourceRows: readonly EmployeeImportSourceRow[],
  mapping: EmployeeImportMapping,
  workspaceEmployees: readonly EmployeeImportWorkspaceEmployee[],
  departments: readonly EmployeeImportDepartment[],
): EmployeeImportRowResult[] {
  const nonblank = sourceRows.filter((row) => row.cells.some((cell) => cell.trim() !== ''));
  const names = nonblank.map((row) => normalizedName(mappedCell(row, mapping, 'fullName')));
  const duplicateNamesInFile = duplicateSet(names);
  const existingNames = new Set(workspaceEmployees.map(({ fullName }) => normalizedName(fullName)));
  const departmentIdsByName = new Map<string, string[]>();
  for (const department of departments) {
    const key = normalizedName(department.name);
    departmentIdsByName.set(key, [...(departmentIdsByName.get(key) ?? []), department.id]);
  }

  return nonblank.map((row) => {
    const errors = new Set<string>();
    const name = mappedCell(row, mapping, 'fullName').trim().replace(/\s+/gu, ' ');
    const normalized = normalizedName(name);
    const duplicateCodes: string[] = [];
    if (duplicateNamesInFile.has(normalized)) duplicateCodes.push('DUPLICATE_IN_FILE');
    if (existingNames.has(normalized)) duplicateCodes.push('DUPLICATE_IN_WORKSPACE');

    if (row.formulaColumns?.length) errors.add('FORMULA_CELL_NOT_ALLOWED');

    const values = ['fullName', 'profession', 'skills', 'fte', 'department'] as const;
    for (const field of values) {
      const value = mappedCell(row, mapping, field);
      if (value && FORMULA_PREFIX.test(value)) errors.add('FORMULA_LIKE_VALUE');
    }

    let fullName = name;
    if (fullName.length < 2 || fullName.length > 120) errors.add('FULL_NAME_INVALID');

    const professionValue = mappedCell(row, mapping, 'profession').trim().toUpperCase();
    let profession: EmployeeImportProfession | undefined;
    if (EMPLOYEE_IMPORT_PROFESSIONS.includes(professionValue as EmployeeImportProfession)) profession = professionValue as EmployeeImportProfession;
    else errors.add('PROFESSION_INVALID');

    let skills: string[] = [];
    try { skills = parseSkills(mappedCell(row, mapping, 'skills')); } catch { errors.add('SKILLS_INVALID'); }

    let fte = 1;
    try { fte = mapping.fte === undefined ? 1 : parseFte(mappedCell(row, mapping, 'fte')); } catch { errors.add('FTE_INVALID'); }

    const departmentValue = mappedCell(row, mapping, 'department').trim();
    const departmentMatches = departmentValue ? departmentIdsByName.get(normalizedName(departmentValue)) ?? [] : [];
    const departmentId = departmentMatches.length === 1 ? departmentMatches[0] : undefined;
    if (departmentValue && departmentMatches.length === 0) errors.add('DEPARTMENT_NOT_FOUND');
    if (departmentMatches.length > 1) errors.add('DEPARTMENT_AMBIGUOUS');

    if (duplicateCodes.length) return { sourceRow: row.sourceRow, status: 'DUPLICATE', errorCodes: duplicateCodes.sort() };
    if (errors.size) return { sourceRow: row.sourceRow, status: 'INVALID', errorCodes: [...errors].sort() };
    return {
      sourceRow: row.sourceRow,
      status: 'READY',
      employee: { fullName, profession: profession!, skills, fte, ...(departmentId ? { departmentId } : {}) },
      errorCodes: [],
    };
  });
}
