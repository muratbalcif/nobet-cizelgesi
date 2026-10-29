export type ScheduleAssignmentOperation = 'ASSIGN' | 'MOVE' | 'REMOVE' | 'REPLACE' | 'SWAP';

export interface ScheduleAssignmentCommand {
  readonly expectedVersion: number;
  readonly operation: ScheduleAssignmentOperation;
  readonly shiftId: string;
  readonly employeeId: string;
  readonly replacementEmployeeId?: string;
  readonly sourceAssignmentShiftId?: string;
}

export type ScheduleAssignmentValidationErrorCode =
  | 'SCHEDULE_REVISION_VERSION_INVALID'
  | 'SCHEDULE_ASSIGNMENT_OPERATION_INVALID'
  | 'SCHEDULE_ASSIGNMENT_SHIFT_REQUIRED'
  | 'SCHEDULE_ASSIGNMENT_EMPLOYEE_REQUIRED'
  | 'SCHEDULE_ASSIGNMENT_UNEXPECTED_REPLACEMENT'
  | 'SCHEDULE_ASSIGNMENT_REPLACEMENT_REQUIRED'
  | 'SCHEDULE_ASSIGNMENT_REPLACEMENT_MUST_DIFFER'
  | 'SCHEDULE_ASSIGNMENT_SWAP_SOURCE_REQUIRED'
  | 'SCHEDULE_ASSIGNMENT_SWAP_TARGET_INVALID'
  | 'SCHEDULE_ASSIGNMENT_UNEXPECTED_SOURCE';

export class ScheduleAssignmentCommandError extends Error {
  constructor(readonly code: ScheduleAssignmentValidationErrorCode) {
    super(code);
    this.name = 'ScheduleAssignmentCommandError';
  }
}

/** Validates only command invariants; tenant, employee and shift checks belong to persistence. */
export function assertAssignmentCommand(command: ScheduleAssignmentCommand): void {
  if (!Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 1) {
    throw new ScheduleAssignmentCommandError('SCHEDULE_REVISION_VERSION_INVALID');
  }
  if (!['ASSIGN', 'MOVE', 'REMOVE', 'REPLACE', 'SWAP'].includes(command.operation)) {
    throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_OPERATION_INVALID');
  }
  if (typeof command.shiftId !== 'string' || command.shiftId.trim().length === 0) {
    throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_SHIFT_REQUIRED');
  }
  if (typeof command.employeeId !== 'string' || command.employeeId.trim().length === 0) {
    throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_EMPLOYEE_REQUIRED');
  }

  if (command.operation === 'MOVE') {
    if (typeof command.sourceAssignmentShiftId !== 'string' || command.sourceAssignmentShiftId.trim().length === 0) {
      throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_SWAP_SOURCE_REQUIRED');
    }
    if (command.sourceAssignmentShiftId === command.shiftId) {
      throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_SWAP_TARGET_INVALID');
    }
    if (command.replacementEmployeeId !== undefined) {
      throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_UNEXPECTED_REPLACEMENT');
    }
    return;
  }

  if (command.operation === 'REPLACE' || command.operation === 'SWAP') {
    if (typeof command.replacementEmployeeId !== 'string' || command.replacementEmployeeId.trim().length === 0) {
      throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_REPLACEMENT_REQUIRED');
    }
    if (command.employeeId === command.replacementEmployeeId) {
      throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_REPLACEMENT_MUST_DIFFER');
    }
    if (command.operation === 'SWAP') {
      if (typeof command.sourceAssignmentShiftId !== 'string' || command.sourceAssignmentShiftId.trim().length === 0) {
        throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_SWAP_SOURCE_REQUIRED');
      }
      if (command.sourceAssignmentShiftId === command.shiftId) {
        throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_SWAP_TARGET_INVALID');
      }
    } else if (command.sourceAssignmentShiftId !== undefined) {
      throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_UNEXPECTED_SOURCE');
    }
    return;
  }

  if (command.replacementEmployeeId !== undefined || command.sourceAssignmentShiftId !== undefined) {
    throw new ScheduleAssignmentCommandError('SCHEDULE_ASSIGNMENT_UNEXPECTED_REPLACEMENT');
  }
}
