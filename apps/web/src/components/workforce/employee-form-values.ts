export function parseEmployeeFte(value: string): number | undefined {
  const normalized = value.trim().replace(',', '.');
  if (!/^(?:0|1)(?:\.\d{1,2})?$/.test(normalized)) return undefined;
  const result = Number(normalized);
  return Number.isFinite(result) && result >= 0.01 && result <= 1 ? result : undefined;
}
