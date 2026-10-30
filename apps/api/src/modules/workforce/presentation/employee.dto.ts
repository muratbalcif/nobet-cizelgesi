import { Profession } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export class CreateEmployeeDto {
  @IsString() @MinLength(2) @MaxLength(120) fullName!: string;
  @IsOptional() @IsIn(Object.values(Profession)) profession?: Profession;
  @IsOptional() @IsUUID() jobCategoryId?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) skills?: string[];
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1) fte?: number;
  @IsOptional() @IsUUID() departmentId?: string;
}

export class UpdateEmployeeDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) fullName?: string;
  @IsOptional() @IsIn(Object.values(Profession)) profession?: Profession;
  @IsOptional() @IsUUID() jobCategoryId?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) skills?: string[];
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1) fte?: number;
  @IsOptional() @IsUUID() departmentId?: string;
}

export class ListEmployeesDto {
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @IsIn(Object.values(Profession)) profession?: Profession;
  @IsOptional() @IsUUID() jobCategoryId?: string;
  @IsOptional() @IsString() @MaxLength(64) skillCode?: string;
  @IsOptional() @IsIn(['true', 'false']) active?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
