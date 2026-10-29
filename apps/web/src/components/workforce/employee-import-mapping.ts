export type ImportField = 'fullName' | 'profession' | 'skills' | 'fte' | 'department';
export type ImportMapping = Partial<Record<ImportField, number>>;

export function canPreviewImport(mapping: ImportMapping): boolean {
  const values = Object.values(mapping).filter((value): value is number => value !== undefined);
  return mapping.fullName !== undefined && mapping.profession !== undefined && new Set(values).size === values.length;
}
