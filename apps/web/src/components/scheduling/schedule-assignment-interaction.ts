import { ScheduleCalendarItem } from './schedule-calendar-types';

export type AssignmentDropCommand = {
  operation: 'ASSIGN' | 'MOVE' | 'SWAP' | 'REMOVE' | 'REPLACE';
  shiftId: string;
  employeeId: string;
  replacementEmployeeId?: string;
  sourceAssignmentShiftId?: string;
};

export function assignmentCommandForDrop(target: ScheduleCalendarItem, employeeId: string, sourceShiftId: string | null): AssignmentDropCommand {
  if (sourceShiftId && sourceShiftId !== target.shiftId) {
    const targetEmployee = target.assignments[0]?.employeeId;
    if (!targetEmployee) return { operation: 'MOVE', shiftId: target.shiftId, employeeId, sourceAssignmentShiftId: sourceShiftId };
    return { operation: 'SWAP', shiftId: target.shiftId, employeeId: targetEmployee, replacementEmployeeId: employeeId, sourceAssignmentShiftId: sourceShiftId };
  }
  return { operation: 'ASSIGN', shiftId: target.shiftId, employeeId };
}

export function assignmentPreviewLabel(employeeName: string, target: ScheduleCalendarItem, command: AssignmentDropCommand): string {
  if (command.operation === 'SWAP') {
    const targetName = target.assignments.find(({ employeeId }) => employeeId === command.employeeId)?.fullName ?? 'Atanmış personel';
    return `${employeeName} ↔ ${targetName} · değişim önizlemesi`;
  }
  if (command.operation === 'MOVE') return `${employeeName} → ${target.shiftTypeName} · taşıma önizlemesi`;
  if (command.operation === 'REMOVE') return `${employeeName} ← ${target.shiftTypeName} · kaldırma önizlemesi`;
  if (command.operation === 'REPLACE') return `${employeeName} → ${target.shiftTypeName} · değiştirme önizlemesi`;
  return `${employeeName} → ${target.shiftTypeName} · atama önizlemesi`;
}
