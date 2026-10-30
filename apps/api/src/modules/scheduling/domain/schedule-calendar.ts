export interface CalendarSolverIdentity {
  readonly jobId: string;
  readonly tenantId: string;
  readonly scheduleId: string;
  readonly revisionId: string;
  readonly snapshotHash: string;
  readonly rulesetVersionId: string;
}

export interface CalendarSolverProjection {
  readonly assignments: readonly { readonly employeeId: string; readonly shiftId: string }[];
  readonly warningCodes: readonly string[];
}

/** The revision version advances for generation, READY validation, and publication. */
export function solverProjectionVersionMatches(
  sourceRevisionVersion: number,
  revisionVersion: number,
  revisionStatus: 'DRAFT' | 'GENERATING' | 'READY' | 'PUBLISHED' | 'ARCHIVED',
): boolean {
  const offset = revisionStatus === 'GENERATING' ? 1 : revisionStatus === 'READY' ? 2 : revisionStatus === 'PUBLISHED' ? 3 : 0;
  return offset > 0 && sourceRevisionVersion + offset === revisionVersion;
}

/** A broad UTC query window; local dates are filtered after converting with the workspace IANA timezone. */
export function monthSearchWindow(year: number, month: number): { from: Date; until: Date } {
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('SCHEDULE_CALENDAR_RANGE_INVALID');
  }
  const from = new Date(Date.UTC(year, month - 1, 1) - 36 * 60 * 60 * 1000);
  const until = new Date(Date.UTC(year, month, 1) + 36 * 60 * 60 * 1000);
  return { from, until };
}

export function localCalendarDate(value: Date | string, timeZone: string): string {
  const instant = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(instant.getTime())) throw new Error('SCHEDULE_CALENDAR_INSTANT_INVALID');
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant);
  } catch {
    throw new Error('SCHEDULE_CALENDAR_TIMEZONE_INVALID');
  }
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  const year = get('year');
  const month = get('month');
  const day = get('day');
  if (!year || !month || !day) throw new Error('SCHEDULE_CALENDAR_LOCAL_DATE_INVALID');
  return `${year}-${month}-${day}`;
}

/** Returns assignments only after the API-side independent validation attestation matches the saved job identity. */
export function verifiedSolverAssignments(
  value: unknown,
  expected: CalendarSolverIdentity,
): CalendarSolverProjection | undefined {
  if (!isRecord(value) || !['1.0', '2.0'].includes(String(value.schemaVersion))
    || (value.status !== 'OPTIMAL' && value.status !== 'FEASIBLE')) return undefined;
  if (Object.entries(expected).some(([key, expectedValue]) => value[key] !== expectedValue)) return undefined;
  const attestation = value.independentValidation;
  if (!isRecord(attestation) || attestation.valid !== true || attestation.validatorVersion !== '1'
    || !['NOT_PRESENT', 'UNVERIFIED'].includes(String(attestation.crossUnitTemporaryStaffing))
    || !Array.isArray(attestation.violations) || attestation.violations.length !== 0
    || !Array.isArray(attestation.warnings) || !attestation.warnings.every((warning) => typeof warning === 'string')) return undefined;
  if (!Array.isArray(value.assignments)) return undefined;

  const seen = new Set<string>();
  const assignments: Array<{ employeeId: string; shiftId: string }> = [];
  for (const item of value.assignments) {
    if (!isRecord(item) || typeof item.employeeId !== 'string' || !item.employeeId.trim()
      || typeof item.shiftId !== 'string' || !item.shiftId.trim()) return undefined;
    const key = `${item.employeeId}\0${item.shiftId}`;
    if (seen.has(key)) return undefined;
    seen.add(key);
    assignments.push({ employeeId: item.employeeId, shiftId: item.shiftId });
  }

  return { assignments, warningCodes: attestation.warnings as string[] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function verifiedGenericSolverAssignments(
  value: unknown,
  expected: Omit<CalendarSolverIdentity,'rulesetVersionId'> & {ruleProfileVersionId:string},
): CalendarSolverProjection | undefined {
  if (!isRecord(value) || value.schemaVersion!=='3.0'
    || (value.status!=='OPTIMAL' && value.status!=='FEASIBLE'))return undefined;
  if (Object.entries(expected).some(([key,wanted])=>value[key]!==wanted))return undefined;
  const proof=value.independentValidation;
  if(!isRecord(proof)||proof.valid!==true||proof.validatorVersion!=='3'
    ||proof.crossUnitTemporaryStaffing!=='NOT_PRESENT'
    ||!Array.isArray(proof.violations)||proof.violations.length!==0
    ||!Array.isArray(proof.warnings)||proof.warnings.length!==0
    ||!Array.isArray(value.assignments))return undefined;
  const assigned=new Set<string>(),assignments: {employeeId:string;shiftId:string}[]=[];
  for(const item of value.assignments){
    if(!isRecord(item)||typeof item.employeeId!=='string'||!item.employeeId
      ||typeof item.shiftId!=='string'||!item.shiftId)return undefined;
    const key=item.employeeId+'|'+item.shiftId;
    if(assigned.has(key))return undefined;
    assigned.add(key);assignments.push({employeeId:item.employeeId,shiftId:item.shiftId});
  }
  return {assignments,warningCodes:[]};
}
