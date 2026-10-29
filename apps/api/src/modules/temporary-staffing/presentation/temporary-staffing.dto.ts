import { IsDateString, IsIn, IsString, Length, Matches } from 'class-validator';

const OFFSET_DATE_TIME = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const reasons = ['EMERGENCY_COVER', 'SURGE_COVER', 'OTHER'] as const;

export class CreateTemporaryRequestDto {
  @IsString()
  @Length(2, 120)
  sourceUnitLabel!: string;

  @IsString()
  @Matches(OFFSET_DATE_TIME)
  @IsDateString({ strict: true, strictSeparator: true })
  startsAt!: string;

  @IsString()
  @Matches(OFFSET_DATE_TIME)
  @IsDateString({ strict: true, strictSeparator: true })
  endsAt!: string;

  @IsIn(reasons)
  reason!: typeof reasons[number];
}

export class CreateExternalPersonRequestDto extends CreateTemporaryRequestDto {
  @IsString()
  @Length(2, 120)
  displayName!: string;
}
