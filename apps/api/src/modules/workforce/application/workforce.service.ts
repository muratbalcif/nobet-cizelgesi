import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { assertValidFte, normalizeSkillLabelsForEmployee, parseEmployeePage } from '../domain/employee-data';
import { EmployeeImportFileError, EmployeeImportMapping, EmployeeImportSourceRow, ParsedEmployeeFile, validateEmployeeImportRows } from '../domain/employee-import';
import { EMPLOYEE_IMPORT_PARSER, EmployeeImportFile, EmployeeImportParser } from './employee-import-parser.port';
import { EmployeeAuditContext, EmployeeImportAuditContext, EmployeeImportResult, EmployeeInput, EmployeeListQuery, EmployeePatch, WORKFORCE_PERSISTENCE, WorkforcePersistence } from './workforce-persistence.port';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';

@Injectable()
export class WorkforceService {
  constructor(
    @Inject(WORKFORCE_PERSISTENCE) private readonly workforce: WorkforcePersistence,
    @Inject(EMPLOYEE_IMPORT_PARSER) private readonly importParser: EmployeeImportParser,
  ) {}

  create(actor: ActorContext, workspaceId: string, input: EmployeeInput, request: RequestContext) {
    return this.workforce.create(workspaceId, this.normalize(input), this.audit(actor, request));
  }

  list(workspaceId: string, query: EmployeeListQuery) {
    try {
      return this.workforce.list(workspaceId, { ...query, skillCode: query.skillCode ? normalizeSkillLabelsForEmployee([query.skillCode])[0] : undefined, ...parseEmployeePage(query.page, query.pageSize) });
    } catch {
      throw new BadRequestException('EMPLOYEE_QUERY_INVALID');
    }
  }

  async find(workspaceId: string, employeeId: string) {
    const result = await this.workforce.find(workspaceId, employeeId);
    if (!result) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
    return result;
  }

  update(actor: ActorContext, workspaceId: string, employeeId: string, patch: EmployeePatch, request: RequestContext) {
    if (!Object.keys(patch).length) throw new BadRequestException('EMPLOYEE_PATCH_EMPTY');
    return this.workforce.update(workspaceId, employeeId, this.normalizePatch(patch), this.audit(actor, request));
  }

  setActive(actor: ActorContext, workspaceId: string, employeeId: string, active: boolean, request: RequestContext) {
    return this.workforce.setActive(workspaceId, employeeId, active, this.audit(actor, request));
  }

  async parseImportFile(file: EmployeeImportFile): Promise<ParsedEmployeeFile> {
    try {
      return await this.importParser.parse(file);
    } catch (error) {
      if (error instanceof EmployeeImportFileError) throw new BadRequestException(error.code);
      throw new BadRequestException('IMPORT_FILE_INVALID');
    }
  }

  async previewImport(workspaceId: string, file: ParsedEmployeeFile, mapping: EmployeeImportMapping) {
    const snapshot = await this.workforce.getImportSnapshot(workspaceId);
    const rows = validateEmployeeImportRows(file.rows, mapping, snapshot.employees, snapshot.departments);
    return {
      headers: file.headers,
      sampleRows: file.rows.slice(0, 10).map(({ sourceRow, cells, formulaColumns }) => ({ sourceRow, cells, ...(formulaColumns ? { formulaColumns } : {}) })),
      formulaCells: file.formulaCells,
      totalRows: file.rows.length,
      summary: {
        ready: rows.filter(({ status }) => status === 'READY').length,
        invalid: rows.filter(({ status }) => status === 'INVALID').length,
        duplicate: rows.filter(({ status }) => status === 'DUPLICATE').length,
      },
      rows,
    };
  }

  importEmployees(
    actor: ActorContext,
    workspaceId: string,
    file: ParsedEmployeeFile,
    source: EmployeeImportFile,
    mapping: EmployeeImportMapping,
    idempotencyKey: string,
    request: RequestContext,
  ): Promise<EmployeeImportResult> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(idempotencyKey)) {
      throw new BadRequestException('IDEMPOTENCY_KEY_INVALID');
    }
    const normalizedMapping = Object.fromEntries(Object.entries(mapping).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)));
    const contentHash = createHash('sha256').update(source.buffer).update('\0').update(JSON.stringify(normalizedMapping)).digest('hex');
    const audit: EmployeeImportAuditContext = {
      actorId: actor.userId,
      correlationId: request.correlationId,
      requestId: request.requestId,
    };
    return this.workforce.commitImport(workspaceId, actor.userId, idempotencyKey, contentHash, file.rows as readonly EmployeeImportSourceRow[], mapping, audit);
  }

  private normalize(input: EmployeeInput): EmployeeInput {
    const fte = input.fte ?? 1;
    try {
      assertValidFte(fte);
      return { ...input, fullName: this.normalizeName(input.fullName), skills: normalizeSkillLabelsForEmployee(input.skills ?? []), fte };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('EMPLOYEE_DATA_INVALID');
    }
  }

  private normalizeName(value: string): string {
    const name = value.trim();
    if (name.length < 2 || name.length > 120) throw new BadRequestException('EMPLOYEE_NAME_INVALID');
    return name;
  }

  private normalizePatch(patch: EmployeePatch): EmployeePatch {
    const normalized = { ...patch };
    try {
      if (normalized.fullName !== undefined) normalized.fullName = this.normalizeName(normalized.fullName);
      if (normalized.skills !== undefined) normalized.skills = normalizeSkillLabelsForEmployee(normalized.skills);
      if (normalized.fte !== undefined) assertValidFte(normalized.fte);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('EMPLOYEE_DATA_INVALID');
    }
    return normalized;
  }

  private audit(actor: ActorContext, request: RequestContext): EmployeeAuditContext {
    return { actorId: actor.userId, correlationId: request.correlationId, requestId: request.requestId, eventId: randomUUID() };
  }
}
