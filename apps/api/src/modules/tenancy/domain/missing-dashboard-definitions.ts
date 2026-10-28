export interface DashboardDefinitionCounts {
  departments: number;
  employees: number;
  shiftTypes: number;
  rules: number;
}

export type MissingDashboardDefinition = keyof DashboardDefinitionCounts;

/** A definition is missing when the workspace has no usable row for that setup area. */
export function missingDashboardDefinitions(
  counts: DashboardDefinitionCounts,
): MissingDashboardDefinition[] {
  return (Object.keys(counts) as MissingDashboardDefinition[]).filter((key) => counts[key] === 0);
}
