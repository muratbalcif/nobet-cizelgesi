export interface RevisionDiffAssignment {
  readonly employeeId: string;
  readonly source: string;
}

export interface RevisionDiffShift {
  readonly id: string;
  readonly logicalShiftId?: string;
  readonly shiftTypeId: string;
  readonly startsAt: Date | string;
  readonly endsAt: Date | string;
  readonly requiredCount: number;
  readonly requiredSkillCode: string | null;
  readonly assignments: readonly RevisionDiffAssignment[];
}

export interface RevisionDiffSnapshot {
  readonly shifts: readonly RevisionDiffShift[];
}

export interface ScheduleRevisionDiff {
  readonly shifts: {
    readonly added: readonly { shiftId: string }[];
    readonly removed: readonly { shiftId: string }[];
    readonly changed: readonly { shiftId: string; fields: readonly string[] }[];
  };
  readonly assignments: {
    readonly added: readonly { shiftId: string; employeeId: string; source: string }[];
    readonly removed: readonly { shiftId: string; employeeId: string; source: string }[];
    readonly changed: readonly { shiftId: string; employeeId: string; fromSource: string; toSource: string }[];
  };
  readonly summary: {
    readonly addedShifts: number;
    readonly removedShifts: number;
    readonly changedShifts: number;
    readonly addedAssignments: number;
    readonly removedAssignments: number;
    readonly changedAssignments: number;
    readonly totalChanges: number;
  };
}

const shiftFields = ['shiftTypeId', 'startsAt', 'endsAt', 'requiredCount', 'requiredSkillCode'] as const;

export function compareScheduleRevisions(base: RevisionDiffSnapshot, target: RevisionDiffSnapshot): ScheduleRevisionDiff {
  const baseShifts = new Map(base.shifts.map((shift) => [shift.logicalShiftId ?? shift.id, shift]));
  const targetShifts = new Map(target.shifts.map((shift) => [shift.logicalShiftId ?? shift.id, shift]));
  const addedShifts = [...targetShifts.entries()].filter(([key]) => !baseShifts.has(key)).map(([, shift]) => ({ shiftId: shift.id })).sort(compareShift);
  const removedShifts = [...baseShifts.entries()].filter(([key]) => !targetShifts.has(key)).map(([, shift]) => ({ shiftId: shift.id })).sort(compareShift);
  const changedShifts = [...baseShifts.keys()].filter((key) => targetShifts.has(key)).sort().flatMap((key) => {
    const before = baseShifts.get(key)!;
    const after = targetShifts.get(key)!;
    const fields = shiftFields.filter((field) => normalize(before[field]) !== normalize(after[field]));
    return fields.length ? [{ shiftId: after.id, fields }] : [];
  });

  const baseAssignments = assignmentMap(base.shifts);
  const targetAssignments = assignmentMap(target.shifts);
  const addedAssignments: { shiftId: string; employeeId: string; source: string }[] = [];
  const removedAssignments: { shiftId: string; employeeId: string; source: string }[] = [];
  const changedAssignments: { shiftId: string; employeeId: string; fromSource: string; toSource: string }[] = [];
  for (const [key, assignment] of targetAssignments) {
    const before = baseAssignments.get(key);
    if (!before) addedAssignments.push(assignment);
    else if (before.source !== assignment.source) changedAssignments.push({ ...assignment, fromSource: before.source, toSource: assignment.source });
  }
  for (const [key, assignment] of baseAssignments) if (!targetAssignments.has(key)) removedAssignments.push(assignment);
  addedAssignments.sort(compareAssignment);
  removedAssignments.sort(compareAssignment);
  changedAssignments.sort(compareAssignment);

  const summary = {
    addedShifts: addedShifts.length,
    removedShifts: removedShifts.length,
    changedShifts: changedShifts.length,
    addedAssignments: addedAssignments.length,
    removedAssignments: removedAssignments.length,
    changedAssignments: changedAssignments.length,
    totalChanges: addedShifts.length + removedShifts.length + changedShifts.length
      + addedAssignments.length + removedAssignments.length + changedAssignments.length,
  };
  return {
    shifts: { added: addedShifts, removed: removedShifts, changed: changedShifts },
    assignments: { added: addedAssignments, removed: removedAssignments, changed: changedAssignments },
    summary,
  };
}

function assignmentMap(shifts: readonly RevisionDiffShift[]) {
  const values = new Map<string, { shiftId: string; employeeId: string; source: string }>();
  for (const shift of shifts) for (const assignment of shift.assignments) {
    const lineageId = shift.logicalShiftId ?? shift.id;
    values.set(`${lineageId}\u0000${assignment.employeeId}`, { shiftId: shift.id, employeeId: assignment.employeeId, source: assignment.source });
  }
  return values;
}

function compareShift(a: { shiftId: string }, b: { shiftId: string }): number {
  return a.shiftId.localeCompare(b.shiftId);
}

function compareAssignment(a: { shiftId: string; employeeId: string }, b: { shiftId: string; employeeId: string }): number {
  return a.shiftId.localeCompare(b.shiftId) || a.employeeId.localeCompare(b.employeeId);
}

function normalize(value: Date | string | number | null): string | number | null {
  return value instanceof Date ? value.toISOString() : value;
}
