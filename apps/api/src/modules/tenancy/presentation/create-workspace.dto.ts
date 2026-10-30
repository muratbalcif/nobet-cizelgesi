import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsTimeZone, Length } from 'class-validator';

export class CreateWorkspaceDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsOptional()
  @IsString()
  @Length(2, 120)
  hospitalName?: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsOptional()
  @IsString()
  @Length(2, 120)
  organizationName?: string;

  @IsOptional()
  @IsString()
  @Length(2, 64)
  industryCode?: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Length(2, 120)
  unitName!: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsOptional()
  @IsString()
  @Length(1, 100)
  @IsTimeZone()
  timezone!: string;
}
