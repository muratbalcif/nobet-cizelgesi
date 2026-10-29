import { normalizeSkillLabels } from '../../../shared/domain/skill-label';
export { normalizeSkillLabels } from '../../../shared/domain/skill-label';

export interface EmployeePage {
  page: number;
  pageSize: number;
  skip: number;
}

export function normalizeSkillLabelsForEmployee(values: readonly string[]): string[] {
  return normalizeSkillLabels(values);
}

export function assertValidFte(value: number): void {
  if (!Number.isFinite(value) || value < 0.01 || value > 1 || Number(value.toFixed(2)) !== value) {
    throw new Error('INVALID_FTE');
  }
}

export function parseEmployeePage(page: number, pageSize: number): EmployeePage {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new Error('INVALID_PAGINATION');
  }
  return { page, pageSize, skip: (page - 1) * pageSize };
}
