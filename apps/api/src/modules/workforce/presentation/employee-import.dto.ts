import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IsInt, IsOptional, Max, Min, validateSync } from 'class-validator';
import { EmployeeImportField, EmployeeImportMapping } from '../domain/employee-import';

export class EmployeeImportMappingDto implements EmployeeImportMapping {
  @IsInt() @Min(0) @Max(63) fullName!: number;
  @IsInt() @Min(0) @Max(63) profession!: number;
  @IsOptional() @IsInt() @Min(0) @Max(63) skills?: number;
  @IsOptional() @IsInt() @Min(0) @Max(63) fte?: number;
  @IsOptional() @IsInt() @Min(0) @Max(63) department?: number;
}

const allowedFields: readonly EmployeeImportField[] = ['fullName', 'profession', 'skills', 'fte', 'department'];

export function parseEmployeeImportMapping(value: string, headerCount: number): EmployeeImportMapping {
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new BadRequestException('IMPORT_MAPPING_INVALID'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new BadRequestException('IMPORT_MAPPING_INVALID');
  const keys = Object.keys(parsed);
  if (keys.some((key) => !allowedFields.includes(key as EmployeeImportField))) throw new BadRequestException('IMPORT_MAPPING_INVALID');
  const mapping = plainToInstance(EmployeeImportMappingDto, parsed);
  if (validateSync(mapping, { whitelist: true, forbidNonWhitelisted: true }).length) throw new BadRequestException('IMPORT_MAPPING_INVALID');
  const indices = Object.values(mapping).filter((index): index is number => index !== undefined);
  if (mapping.fullName === undefined || mapping.profession === undefined || indices.some((index) => index >= headerCount)
    || new Set(indices).size !== indices.length) {
    throw new BadRequestException('IMPORT_MAPPING_INVALID');
  }
  return mapping;
}
