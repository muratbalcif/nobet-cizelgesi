import { ParsedEmployeeFile } from '../domain/employee-import';

export interface EmployeeImportFile {
  name: string;
  mimeType?: string;
  buffer: Buffer;
}

export interface EmployeeImportParser {
  parse(file: EmployeeImportFile): Promise<ParsedEmployeeFile>;
}

export const EMPLOYEE_IMPORT_PARSER = 'EMPLOYEE_IMPORT_PARSER';
