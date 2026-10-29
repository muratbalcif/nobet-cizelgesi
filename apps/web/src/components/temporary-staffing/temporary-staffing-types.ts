export type TemporaryStaffingStatus = 'UNVERIFIED_EXTERNAL' | 'MANUALLY_CONFIRMED' | 'CANCELLED';
export type TemporaryStaffingReason = 'EMERGENCY_COVER' | 'SURGE_COVER' | 'OTHER';

export interface TemporaryStaffingRequestRecord {
  id: string;
  externalPersonId: string;
  sourceUnitLabel: string;
  startsAt: string;
  endsAt: string;
  reason: TemporaryStaffingReason;
  status: TemporaryStaffingStatus;
  manuallyConfirmedBy: string | null;
  manuallyConfirmedAt: string | null;
  verificationWarning: string;
}

export interface ExternalPersonRecord {
  id: string;
  displayName: string;
  requests: TemporaryStaffingRequestRecord[];
}

export interface TemporaryPeopleResponse {
  items: ExternalPersonRecord[];
}

export function temporaryStatusLabel(status: TemporaryStaffingStatus): string {
  return status === 'UNVERIFIED_EXTERNAL' ? 'UNVERIFIED_EXTERNAL'
    : status === 'MANUALLY_CONFIRMED' ? 'Manuel doğrulandı' : 'İptal edildi';
}

export function temporarySafetyWarning(status: TemporaryStaffingStatus): string {
  const manual = status === 'MANUALLY_CONFIRMED' ? 'Birim içinde manuel olarak doğrulandı; ' : '';
  return `${status === 'UNVERIFIED_EXTERNAL' ? 'UNVERIFIED_EXTERNAL: ' : manual}kaynak birim onayı, yetkinlikler, dinlenme süresi ve diğer birimin çizelgesiyle çakışmalar doğrulanmamıştır.`;
}

export function localDateTimeToIso(value: string, timeZone: string): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/u.exec(value);
  if (!match) return undefined;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return undefined;
  const target = Date.UTC(year, month - 1, day, hour, minute);
  const calendar = new Date(target);
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return undefined;
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    let candidate = target;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map(({ type, value: part }) => [type, part]));
      const represented = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
      const difference = target - represented;
      candidate += difference;
      if (difference === 0) break;
    }
    const parts = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map(({ type, value: part }) => [type, part]));
    if (Number(parts.year) !== year || Number(parts.month) !== month || Number(parts.day) !== day
      || Number(parts.hour) !== hour || Number(parts.minute) !== minute) return undefined;
    return new Date(candidate).toISOString();
  } catch {
    return undefined;
  }
}

export function formatTemporaryPeriod(startsAt: string, endsAt: string, timeZone: string): string {
  const formatter = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone });
  return `${formatter.format(new Date(startsAt))} – ${formatter.format(new Date(endsAt))}`;
}

export function temporaryReasonLabel(reason: TemporaryStaffingReason): string {
  return reason === 'EMERGENCY_COVER' ? 'Acil destek' : reason === 'SURGE_COVER' ? 'Yoğunluk desteği' : 'Diğer';
}
