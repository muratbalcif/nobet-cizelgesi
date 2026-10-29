import { Type } from 'class-transformer';
import { IsArray, IsIn, IsInt, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';

const professions = ['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'] as const;

export class RuleFairnessWeightsDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  weekend!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  night!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  holiday!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  preference!: number;
}

export class RequiredQualificationDto {
  @IsIn(professions)
  profession!: typeof professions[number];

  @IsString()
  @Length(1, 64)
  @Matches(/^[\p{L}\p{N}][\p{L}\p{N} .,:/_&()+-]*$/u)
  skillCode!: string;
}

export class CreateRuleSetVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(4320)
  minimumRestMinutes!: number;

  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(10080)
  maximumWorkMinutesPerRolling7Days!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(14)
  maximumConsecutiveShiftDays!: number;

  @ValidateNested()
  @Type(() => RuleFairnessWeightsDto)
  fairnessWeights!: RuleFairnessWeightsDto;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequiredQualificationDto)
  requiredQualifications!: RequiredQualificationDto[];
}
