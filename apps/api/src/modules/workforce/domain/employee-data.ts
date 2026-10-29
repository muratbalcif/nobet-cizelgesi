const SKILL_CODE_PATTERN = /^[A-Z0-9][A-Z0-9:_-]{0,63}$/;

export interface EmployeePage {
  page: number;
  pageSize: number;
  skip: number;
}

export function normalizeSkillCodes(values: readonly string[]): string[] {
  const normalized = values.map((value) => value.trim().toUpperCase());
  if (normalized.some((value) => !SKILL_CODE_PATTERN.test(value))) {
    throw new Error('INVALID_SKILL_CODE');
  }
  return [...new Set(normalized)].sort((left, right) => left.localeCompare(right, 'en'));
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
