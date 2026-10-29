import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min, Validate, ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';

const leaveTypes = ['ANNUAL', 'PERSONAL', 'UNPAID', 'OTHER'] as const;
const leaveStatuses = ['REQUESTED', 'APPROVED', 'REJECTED'] as const;
const availabilityKinds = ['UNAVAILABLE', 'PREFERENCE'] as const;
const preferenceCodes = ['DAY', 'NIGHT', 'WEEKEND'] as const;
const EXPLICIT_TIMEZONE_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;

function IsZonedDateTime(): PropertyDecorator {
  return (target, propertyKey) => {
    IsDateString({ strict: true, strictSeparator: true })(target, propertyKey);
    Matches(EXPLICIT_TIMEZONE_SUFFIX, { message: 'DATE_TIMEZONE_REQUIRED' })(target, propertyKey);
  };
}

export class PeriodQueryDto {
  @IsZonedDateTime()
  from!: string;

  @IsZonedDateTime()
  to!: string;

  @IsOptional()
  @IsUUID('4')
  employeeId?: string;
}

export class LeaveListQueryDto extends PeriodQueryDto {
  @IsOptional()
  @IsIn(leaveStatuses)
  status?: typeof leaveStatuses[number];
}

export class AvailabilityListQueryDto extends PeriodQueryDto {
  @IsOptional()
  @IsIn(availabilityKinds)
  kind?: typeof availabilityKinds[number];
}

export class CreateLeaveRequestDto {
  @IsUUID('4')
  employeeId!: string;

  @IsZonedDateTime()
  startsAt!: string;

  @IsZonedDateTime()
  endsAt!: string;

  @IsIn(leaveTypes)
  leaveType!: typeof leaveTypes[number];
}

export class LeaveDecisionDto {
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';
}

@ValidatorConstraint({ name: 'availabilityPreferenceFields', async: false })
class AvailabilityPreferenceFieldsConstraint implements ValidatorConstraintInterface {
  validate(kind: unknown, args: ValidationArguments): boolean {
    const value = args.object as CreateAvailabilityDto;
    if (kind === 'UNAVAILABLE') return value.preferenceCode === undefined && value.weight === undefined;
    if (kind !== 'PREFERENCE') return true;
    return preferenceCodes.includes(value.preferenceCode as typeof preferenceCodes[number])
      && Number.isInteger(value.weight) && value.weight! >= 1 && value.weight! <= 5;
  }

  defaultMessage(): string { return 'AVAILABILITY_PREFERENCE_INVALID'; }
}

export class CreateAvailabilityDto {
  @IsUUID('4')
  employeeId!: string;

  @IsZonedDateTime()
  startsAt!: string;

  @IsZonedDateTime()
  endsAt!: string;

  @IsIn(availabilityKinds)
  @Validate(AvailabilityPreferenceFieldsConstraint)
  kind!: typeof availabilityKinds[number];

  @IsOptional()
  @IsIn(preferenceCodes)
  preferenceCode?: typeof preferenceCodes[number];

  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  weight?: number;
}
