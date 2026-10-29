export type TemporaryStaffingStatus = 'UNVERIFIED_EXTERNAL' | 'MANUALLY_CONFIRMED' | 'CANCELLED';

export interface TemporaryPeriod {
  readonly startsAt: Date;
  readonly endsAt: Date;
}

const MAX_PERIOD_MS = 93 * 24 * 60 * 60 * 1000;
const OFFSET_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export function validateTemporaryPeriod(startsAt: string, endsAt: string): TemporaryPeriod {
  const start = parseOffsetDateTime(startsAt);
  const end = parseOffsetDateTime(endsAt);
  if (end <= start || end - start > MAX_PERIOD_MS) throw new Error('TEMPORARY_PERIOD_INVALID');
  return { startsAt: new Date(start), endsAt: new Date(end) };
}

export function canTransitionTemporaryRequest(current: TemporaryStaffingStatus, next: TemporaryStaffingStatus): boolean {
  if (current === 'UNVERIFIED_EXTERNAL') return next === 'MANUALLY_CONFIRMED' || next === 'CANCELLED';
  if (current === 'MANUALLY_CONFIRMED') return next === 'CANCELLED';
  return false;
}

export function temporaryVerificationWarning(status: TemporaryStaffingStatus): string {
  if (status === 'UNVERIFIED_EXTERNAL') {
    return 'UNVERIFIED_EXTERNAL: Bu geçici personelin kaynak birim onayı, yetkinlikleri, dinlenme süresi veya diğer birimin çizelgesiyle çakışmaları doğrulanmamıştır.';
  }
  if (status === 'MANUALLY_CONFIRMED') {
    return 'Birim içinde manuel olarak doğrulandı; bu işlem kaynak birim onayı, yetkinlikleri, dinlenme süresini veya diğer birimin çizelgesiyle çakışmaları doğrulamaz.';
  }
  return 'İptal edilmiş geçici personel talebi; kaynak birim veya dış çizelge kontrolleri doğrulanmamıştır.';
}

function parseOffsetDateTime(value: string): number {
  const match = OFFSET_DATE_TIME.exec(value);
  if (!match) throw new Error('TEMPORARY_PERIOD_INVALID');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) {
    throw new Error('TEMPORARY_PERIOD_INVALID');
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error('TEMPORARY_PERIOD_INVALID');
  return timestamp;
}
