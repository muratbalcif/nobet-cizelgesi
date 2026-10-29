const SKILL_LABEL_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} .,:/_&()+-]{0,63}$/u;

export function normalizeSkillLabel(value: string): string | undefined {
  const trimmed = value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  const normalized = /^[A-Za-z0-9:_-]+$/u.test(trimmed) ? trimmed.toUpperCase() : trimmed.toLocaleUpperCase('tr-TR');
  return SKILL_LABEL_PATTERN.test(normalized) ? normalized : undefined;
}

export function displaySkillLabel(value: string): string {
  if (!value.includes(' ')) return value;
  return value.toLocaleLowerCase('tr-TR').replace(/(^|\s)\p{L}/gu, (letter) => letter.toLocaleUpperCase('tr-TR'));
}
