import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class CreateWorkspaceDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Length(2, 120)
  hospitalName!: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Length(2, 120)
  unitName!: string;
}
