import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class GenerateScheduleDto {
  @IsUUID('4') revisionId!: string;
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expectedVersion!: number;
  @IsUUID('4') idempotencyKey!: string;
}
