import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min, IsUUID } from 'class-validator';

const dayTypes = ['WEEKDAY', 'WEEKEND', 'HOLIDAY'] as const;
const professions = ['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'] as const;
const periods = ['DAY', 'NIGHT'] as const;

export class CreateShiftTypeDto {
  @IsString()
  @Length(2, 24)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
  code!: string;

  @IsString()
  @Length(2, 80)
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1439)
  startMinute!: number;

  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(1440)
  durationMinutes!: number;

  @IsIn(periods)
  period!: typeof periods[number];
}

export class UpdateShiftTypeDto extends CreateShiftTypeDto {}

export class SetActiveDto {
  @IsBoolean()
  active!: boolean;
}

export class CreateShiftNeedRuleDto {
  @IsUUID('4')
  shiftTypeId!: string;

  @IsIn(dayTypes)
  dayType!: typeof dayTypes[number];

  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7)
  weekday?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99)
  requiredCount!: number;

  @IsOptional()
  @IsIn(professions)
  profession?: typeof professions[number];

  @IsOptional()
  @IsUUID('4')
  jobCategoryId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  @Matches(/^[\p{L}\p{N}][\p{L}\p{N} .,:/_&()+-]*$/u)
  requiredSkillCode?: string;
}

export class UpdateShiftNeedRuleDto extends CreateShiftNeedRuleDto {}

export class CreateWorkspaceHolidayDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true, strictSeparator: true })
  date!: string;

  @IsString()
  @Length(2, 100)
  name!: string;
}

export class UpdateWorkspaceHolidayDto extends CreateWorkspaceHolidayDto {}

export class ShiftPlanRangeDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true, strictSeparator: true })
  from!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true, strictSeparator: true })
  to!: string;
}
