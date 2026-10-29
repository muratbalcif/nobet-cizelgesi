import type { Prisma } from '@prisma/client';
export type ScheduleExportPaper = 'A4' | 'A3';
export type ScheduleExportLayout = 'detail' | 'matrix';

export interface ScheduleExportOptions {
  readonly paper: ScheduleExportPaper;
  readonly layout: ScheduleExportLayout;
}

export interface ScheduleExportSnapshot {
  readonly workspaceId: string;
  readonly scheduleId: string;
  readonly revisionId: string;
  readonly revisionVersion: number;
  readonly workspace: { readonly name: string; readonly unitName: string; readonly timezone: string };
  readonly schedule: { readonly name: string; readonly startDate: string; readonly endDate: string; readonly departmentName: string };
  /** Active staff in the scheduled department; included so zero-duty staff are visible in reports. */
  readonly personnel?: readonly { readonly id: string; readonly fullName: string; readonly profession: string }[];
  readonly revision: { readonly revisionNumber: number; readonly status: string; readonly createdAt: string; readonly publishedAt: string | null; readonly rulesetVersionId: string | null; readonly generationJobId: string | null; readonly snapshotHash: string | null };
  readonly shifts: readonly {
    readonly id: string;
    readonly startsAt: string;
    readonly endsAt: string;
    readonly localDate: string;
    readonly shiftName: string;
    readonly period: string | null;
    readonly requiredCount: number;
    readonly warningCodes: readonly string[];
    readonly assignments: readonly { readonly employeeId: string; readonly fullName: string; readonly profession: string }[];
  }[];
  readonly temporaryStaffing: readonly {
    readonly displayName: string;
    readonly sourceUnitLabel: string;
    readonly startsAt: string;
    readonly endsAt: string;
    readonly status: string;
  }[];
}

export interface ScheduleExportSnapshotQuery {
  load(workspaceId: string, scheduleId: string, revisionId: string, tx?: Prisma.TransactionClient): Promise<ScheduleExportSnapshot>;
}

export interface SchedulePdfRenderer {
  render(snapshot: ScheduleExportSnapshot, options: ScheduleExportOptions): Promise<Buffer>;
}

export interface ScheduleXlsxRenderer {
  render(snapshot: ScheduleExportSnapshot): Promise<Buffer>;
}

export interface ScheduleExportAudit {
  record(input: {
    readonly actorId: string;
    readonly workspaceId: string;
    readonly scheduleId: string;
    readonly revisionId: string;
    readonly revisionVersion: number;
    readonly format: 'pdf' | 'xlsx';
    readonly paper?: ScheduleExportPaper;
    readonly layout?: ScheduleExportLayout;
    readonly correlationId: string;
    readonly requestId: string;
    readonly fileSha256: string;
    readonly fileBytes: number;
    readonly publishedOnly: boolean;
  }): Promise<void>;
}

export const SCHEDULE_EXPORT_SNAPSHOT_QUERY = 'SCHEDULE_EXPORT_SNAPSHOT_QUERY';
export const SCHEDULE_PDF_RENDERER = 'SCHEDULE_PDF_RENDERER';
export const SCHEDULE_XLSX_RENDERER = 'SCHEDULE_XLSX_RENDERER';
export const SCHEDULE_EXPORT_AUDIT = 'SCHEDULE_EXPORT_AUDIT';
