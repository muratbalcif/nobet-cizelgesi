import { ApiProblemError } from '@/shared/api/api-error';

export type LeaveType = 'ANNUAL' | 'PERSONAL' | 'UNPAID' | 'OTHER';
export type LeaveStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED';
export type AvailabilityKind = 'UNAVAILABLE' | 'PREFERENCE';
export type PreferenceCode = 'DAY' | 'NIGHT' | 'WEEKEND';

export interface LeaveRequestRecord {
  id: string;
  employeeId: string;
  employee: { id: string; fullName: string };
  startsAt: string;
  endsAt: string;
  leaveType: LeaveType;
  status: LeaveStatus;
}

export interface AvailabilityRecord {
  id: string;
  employeeId: string;
  employee: { id: string; fullName: string };
  startsAt: string;
  endsAt: string;
  kind: AvailabilityKind;
  preferenceCode: PreferenceCode | null;
  weight: number | null;
}

export interface AvailabilityEmployee {
  id: string;
  fullName: string;
  active: boolean;
}

export function monthRange(year: number, month: number): { from: string; to: string } {
  return {
    from: new Date(Date.UTC(year, month, 1)).toISOString(),
    to: new Date(Date.UTC(year, month + 1, 1)).toISOString(),
  };
}

export function calendarGridDays(year: number, month: number): Date[] {
  const first = new Date(Date.UTC(year, month, 1));
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const start = Date.UTC(year, month, 1 - mondayOffset);
  return Array.from({ length: 42 }, (_, index) => new Date(start + index * 24 * 60 * 60 * 1000));
}

export function isPeriodOnUtcDay(period: { startsAt: string; endsAt: string }, day: Date): boolean {
  const dayStart = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  const dayEnd = dayStart + 24 * 60 * 60 * 1000;
  const startsAt = new Date(period.startsAt).getTime();
  const endsAt = new Date(period.endsAt).getTime();
  return Number.isFinite(startsAt) && Number.isFinite(endsAt) && startsAt < dayEnd && dayStart < endsAt;
}

export function leaveStatusLabel(status: LeaveStatus): string {
  return status === 'REQUESTED' ? 'Onay bekliyor' : status === 'APPROVED' ? 'Onaylandı' : 'Reddedildi';
}

export function leaveTypeLabel(type: LeaveType): string {
  return type === 'ANNUAL' ? 'Yıllık izin' : type === 'PERSONAL' ? 'Mazeret izni' : type === 'UNPAID' ? 'Ücretsiz izin' : 'Diğer izin';
}

export function availabilityErrorMessage(error: unknown): string {
  if (!(error instanceof ApiProblemError)) return 'İşlem tamamlanamadı. Bağlantınızı kontrol edip yeniden deneyin.';
  if (error.code === 'LEAVE_PERIOD_CONFLICT') return 'Bu tarih aralığında aynı personelin başka bir izin kaydı var.';
  if (error.code === 'AVAILABILITY_PERIOD_CONFLICT') return 'Bu tarih aralığı için aynı türde uygunluk kaydı zaten var.';
  if (error.code === 'EMPLOYEE_NOT_FOUND') return 'Personel bulunamadı veya bu birimde aktif değil.';
  if (error.code === 'AVAILABILITY_RANGE_TOO_LONG') return 'Tarih aralığı 93 günden uzun olamaz.';
  return 'İşlem tamamlanamadı. Bilgileri kontrol edip yeniden deneyin.';
}

export function dateInputPeriod(from: string, through: string): { startsAt: string; endsAt: string } | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(from) || !/^\d{4}-\d{2}-\d{2}$/u.test(through)) return undefined;
  const startsAt = new Date(`${from}T00:00:00.000Z`);
  const inclusiveEnd = new Date(`${through}T00:00:00.000Z`);
  if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(inclusiveEnd.getTime()) || inclusiveEnd < startsAt) return undefined;
  return { startsAt: startsAt.toISOString(), endsAt: new Date(inclusiveEnd.getTime() + 24 * 60 * 60 * 1000).toISOString() };
}
