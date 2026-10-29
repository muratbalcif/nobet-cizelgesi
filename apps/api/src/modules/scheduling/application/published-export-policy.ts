import { NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ScheduleExportSnapshot } from '../application/schedule-export.port';

/** Fail closed. Only the schedule's CURRENT published revision may be shared. */
export function requireCurrentPublishedExport(
  snapshot: ScheduleExportSnapshot,
  currentPublishedRevisionId: string | null,
): void {
  if (!currentPublishedRevisionId ||
    currentPublishedRevisionId !== snapshot.revisionId ||
    snapshot.revision.status !== 'PUBLISHED' ||
    !snapshot.revision.publishedAt) {
    throw new NotFoundException('PUBLISHED_SCHEDULE_NOT_FOUND');
  }
}

export function exportDigest(buffer: Buffer): { sha256: string; bytes: number } {
  return { sha256: createHash('sha256').update(buffer).digest('hex'), bytes: buffer.byteLength };
}
