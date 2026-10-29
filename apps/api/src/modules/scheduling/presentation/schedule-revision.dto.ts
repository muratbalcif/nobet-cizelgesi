import { Type } from 'class-transformer';
import { IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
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
}

export class ScheduleRevisionPageDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
