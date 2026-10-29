const SKILL_LABEL_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} .,:/_&()+-]{0,63}$/u;

export function normalizeSkillLabel(value: string): string {
  const trimmed = value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  const normalized = /^[A-Za-z0-9:_-]+$/u.test(trimmed) ? trimmed.toUpperCase() : trimmed.toLocaleUpperCase('tr-TR');
  if (!SKILL_LABEL_PATTERN.test(normalized)) throw new Error('INVALID_SKILL_LABEL');
  return normalized;
}

export function normalizeSkillLabels(values: readonly string[]): string[] {
  return [...new Set(values.map(normalizeSkillLabel))].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}
