import { Type } from 'class-transformer';
import { isUUID, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface, Validate } from 'class-validator';
import { ScheduleAssignmentOperation } from '../domain/schedule-assignment';
import { ScheduleRevisionStatus } from '../domain/schedule-status';

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateScheduleDto {
  @IsUUID() departmentId!: string;
  @IsString() @MinLength(2) @MaxLength(100) name!: string;
  @Matches(LOCAL_DATE) startDate!: string;
  @Matches(LOCAL_DATE) endDate!: string;
}

export class ForkScheduleRevisionDto {
  @IsUUID() sourceRevisionId!: string;
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expectedVersion!: number;
}

export class PrepareScheduleShiftsDto {
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expectedVersion!: number;
}

export class UpdateScheduleRevisionDto {
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expectedVersion!: number;
  @Matches(LOCAL_DATE) startDate!: string;
  @Matches(LOCAL_DATE) endDate!: string;
}

export class TransitionScheduleRevisionDto {
  @IsInt() @Min(1) expectedVersion!: number;
  @IsString() @IsIn(['DRAFT', 'GENERATING', 'READY'] satisfies ScheduleRevisionStatus[]) status!: Exclude<ScheduleRevisionStatus, 'ARCHIVED' | 'PUBLISHED'>;
}

export class PublishScheduleRevisionDto {
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expectedVersion!: number;
  @IsUUID('4') idempotencyKey!: string;
}

@ValidatorConstraint({ name: 'assignmentOperationFields', async: false })
class AssignmentOperationFieldsConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const input = args.object as Partial<AssignmentCommandDto>;
    const employeeProvided = typeof input.employeeId === 'string' && isUUID(input.employeeId);
    const replacementProvided = typeof input.replacementEmployeeId === 'string' && isUUID(input.replacementEmployeeId);
    const sourceShiftProvided = typeof input.sourceAssignmentShiftId === 'string' && isUUID(input.sourceAssignmentShiftId);
    if (!employeeProvided) return false;
    if (input.operation === 'SWAP') return replacementProvided && sourceShiftProvided && input.sourceAssignmentShiftId !== input.shiftId && input.employeeId !== input.replacementEmployeeId;
    if (input.operation === 'MOVE') return !replacementProvided && sourceShiftProvided && input.sourceAssignmentShiftId !== input.shiftId;
    if (input.operation === 'REPLACE') return replacementProvided && input.employeeId !== input.replacementEmployeeId && input.sourceAssignmentShiftId === undefined;
    if (input.operation === 'ASSIGN' || input.operation === 'REMOVE') return input.replacementEmployeeId === undefined && input.sourceAssignmentShiftId === undefined;
    return false;
  }

  defaultMessage(args: ValidationArguments): string {
    const input = args.object as Partial<AssignmentCommandDto>;
    if (input.operation === 'REPLACE' && input.employeeId === input.replacementEmployeeId) return 'SCHEDULE_ASSIGNMENT_REPLACEMENT_MUST_DIFFER';
    return 'SCHEDULE_ASSIGNMENT_FIELDS_INVALID';
  }
}

export class AssignmentCommandDto {
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expectedVersion!: number;
  @IsString() @IsIn(['ASSIGN', 'MOVE', 'REMOVE', 'REPLACE', 'SWAP']) @Validate(AssignmentOperationFieldsConstraint) operation!: ScheduleAssignmentOperation;
  @IsUUID() shiftId!: string;
  @IsUUID() employeeId!: string;
  @IsOptional() @IsUUID() replacementEmployeeId?: string;
  @IsOptional() @IsUUID() sourceAssignmentShiftId?: string;
}

export class ClearRevisionAssignmentsDto {
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expectedVersion!: number;
}

export class ClearRevisionShiftsDto {
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expectedVersion!: number;
}

export class ClearScheduleCalendarDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(12) month!: number;
}

export class ScheduleRevisionPageDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

@ValidatorConstraint({ name: 'revisionPairDistinct', async: false })
class RevisionPairDistinctConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    const input = args.object as Partial<CompareScheduleRevisionsDto>;
    return typeof value === 'string' && typeof input.baseRevisionId === 'string' && value !== input.baseRevisionId;
  }

  defaultMessage(): string { return 'SCHEDULE_REVISION_COMPARE_PAIR_INVALID'; }
}

export class CompareScheduleRevisionsDto {
  @IsUUID() baseRevisionId!: string;
  @IsUUID() @Validate(RevisionPairDistinctConstraint) targetRevisionId!: string;
}
