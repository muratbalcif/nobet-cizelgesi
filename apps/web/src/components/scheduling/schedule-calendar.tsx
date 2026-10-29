'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import {
  calendarMonthDates,
  calendarWeekDates,
  filterCalendarItems,
  groupCalendarItemsByLocalDate,
  revisionStatusLabel,
  ScheduleCalendarItem,
  ScheduleCalendarResponse,
  verificationStatusLabel,
} from './schedule-calendar-types';

const weekdays = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const months = Array.from({ length: 12 }, (_, index) => index + 1);

function currentLocalDate(timeZone: string): string {
  try {
    const values = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const get = (key: string) => values.find(({ type }) => type === key)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function localDateLabel(value: string): string {
  return new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00.000Z`));
}

function localTime(value: string, timeZone: string): string {
  try { return new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(value)); }
  catch { return '—'; }
}

function professionLabel(value: string): string {
  return value === 'NURSE' ? 'Hemşire' : value === 'DOCTOR' ? 'Doktor' : value === 'MIDWIFE' ? 'Ebe' : value === 'TECHNICIAN' ? 'Teknisyen' : 'Diğer';
}

export function ScheduleCalendar({ workspaceId, timezone }: { workspaceId: string; timezone: string }) {
  const today = currentLocalDate(timezone);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [activeDate, setActiveDate] = useState(today);
  const [view, setView] = useState<'month' | 'week'>('month');
  const [employeeId, setEmployeeId] = useState('');
  const [shiftTypeId, setShiftTypeId] = useState('');
  const [data, setData] = useState<ScheduleCalendarResponse>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiProblemError>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void webApi<ScheduleCalendarResponse>(`/workspaces/${workspaceId}/schedules/calendar?year=${year}&month=${month}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, year, month, attempt]);

  const moveMonth = useCallback((delta: number) => {
    const next = new Date(Date.UTC(year, month - 1 + delta, 1));
    const nextYear = next.getUTCFullYear();
    const nextMonth = next.getUTCMonth() + 1;
    const nextDate = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
    setYear(nextYear); setMonth(nextMonth); setActiveDate(nextDate);
  }, [year, month]);
  const moveWeek = useCallback((delta: number) => {
    const current = new Date(`${activeDate}T00:00:00.000Z`);
    current.setUTCDate(current.getUTCDate() + delta * 7);
    const nextDate = current.toISOString().slice(0, 10);
    setActiveDate(nextDate);
    setYear(current.getUTCFullYear());
    setMonth(current.getUTCMonth() + 1);
  }, [activeDate]);

  const monthDates = useMemo(() => calendarMonthDates(year, month, timezone), [year, month, timezone]);
  const dates = view === 'month' ? monthDates : calendarWeekDates(activeDate);
  const items = data?.items ?? [];
  const filtered = useMemo(() => filterCalendarItems(items, employeeId || null, shiftTypeId || null), [items, employeeId, shiftTypeId]);
  const byDate = useMemo(() => groupCalendarItemsByLocalDate(filtered), [filtered]);
  const employees = useMemo(() => uniqueBy(items.flatMap(({ assignments }) => assignments.map((assignment) => ({ id: assignment.employeeId, name: assignment.fullName }))), ({ id }) => id), [items]);
  const shiftTypes = useMemo(() => uniqueBy(items.map(({ shiftTypeId: id, shiftTypeName: name }) => ({ id, name })), ({ id }) => id), [items]);
  const monthLabel = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)));
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  if (loading && !data) return <LoadingState label="Nöbet çizelgesi yükleniyor" />;
  if (error && !data) return <ErrorState message="Nöbet çizelgesi alınamadı. Bağlantıyı kontrol edip yeniden deneyin." correlationId={error.correlationId} onRetry={retry} />;

  return <section className="space-y-6">
    <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
      <div><p className="text-sm font-semibold text-teal-800">BİRİM PLANLAMASI</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Nöbet çizelgesi</h1><p className="mt-2 max-w-2xl text-slate-600">Aylık ve haftalık nöbetleri, kadro durumunu ve çizelge revizyonlarını görüntüleyin.</p><p className="mt-2 text-sm text-slate-500">Birim saat dilimi: <span className="font-medium text-slate-700">{data?.timezone ?? timezone}</span></p></div>
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2">
        <button type="button" aria-label={view === 'week' ? 'Önceki hafta' : 'Önceki ay'} onClick={() => view === 'week' ? moveWeek(-1) : moveMonth(-1)} className="grid size-10 place-items-center rounded-lg border border-slate-300 text-lg">‹</button>
        <label className="sr-only" htmlFor="calendar-month">Ay</label><select id="calendar-month" aria-label="Ay" value={month} onChange={(event) => { const value = Number(event.target.value); setMonth(value); setActiveDate(`${year}-${String(value).padStart(2, '0')}-01`); }} className="min-h-10 rounded-lg border border-slate-300 bg-white px-2 capitalize">
          {months.map((value) => <option key={value} value={value}>{new Intl.DateTimeFormat('tr-TR', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, value - 1, 1)))}</option>)}
        </select>
        <label className="sr-only" htmlFor="calendar-year">Yıl</label><select id="calendar-year" aria-label="Yıl" value={year} onChange={(event) => { const value = Number(event.target.value); setYear(value); setActiveDate(`${value}-${String(month).padStart(2, '0')}-01`); }} className="min-h-10 rounded-lg border border-slate-300 bg-white px-2">
          {Array.from({ length: 11 }, (_, index) => year - 5 + index).map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <button type="button" aria-label={view === 'week' ? 'Sonraki hafta' : 'Sonraki ay'} onClick={() => view === 'week' ? moveWeek(1) : moveMonth(1)} className="grid size-10 place-items-center rounded-lg border border-slate-300 text-lg">›</button>
      </div>
    </header>

    {error && data ? <ErrorState message="Nöbet çizelgesi yenilenemedi. Gösterilen veriler son başarılı yüklemedendir." correlationId={error.correlationId} onRetry={retry} /> : null}

    <section aria-label="Çizelge filtreleri" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_auto] xl:items-end">
      <label className="text-sm font-medium text-slate-700">Personel filtresi<select aria-label="Personel filtresi" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Tüm personel</option>{employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="text-sm font-medium text-slate-700">Vardiya filtresi<select aria-label="Vardiya filtresi" value={shiftTypeId} onChange={(event) => setShiftTypeId(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Tüm vardiyalar</option>{shiftTypes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <div className="flex gap-2" aria-label="Takvim görünümü">
        <button type="button" aria-label="Aylık görünüm" aria-pressed={view === 'month'} onClick={() => setView('month')} className={`min-h-11 flex-1 rounded-lg border px-3 text-sm font-semibold xl:flex-none ${view === 'month' ? 'border-teal-800 bg-teal-800 text-white' : 'border-slate-300 bg-white text-slate-800'}`}>Ay</button>
        <button type="button" aria-label="Haftalık görünüm" aria-pressed={view === 'week'} onClick={() => setView('week')} className={`min-h-11 flex-1 rounded-lg border px-3 text-sm font-semibold xl:flex-none ${view === 'week' ? 'border-teal-800 bg-teal-800 text-white' : 'border-slate-300 bg-white text-slate-800'}`}>Hafta</button>
      </div>
    </section>

    <div className="flex flex-wrap items-end justify-between gap-2"><h2 className="text-xl font-semibold capitalize text-slate-950" aria-live="polite">{view === 'month' ? monthLabel : `${localDateLabel(dates[0] ?? activeDate)} – ${localDateLabel(dates.at(-1) ?? activeDate)}`}</h2><p className="text-sm text-slate-500">{filtered.length} vardiya · {loading ? 'Güncelleniyor…' : 'Güncel görünüm'}</p></div>
    {items.length === 0 && !loading ? <EmptyState title="Bu ay için nöbet kaydı yok" description="Seçilen dönem için bir çizelge revizyonunda vardiya bulunmuyor." /> : null}

    {items.length > 0 ? <section role="grid" aria-label={view === 'month' ? 'Aylık nöbet görünümü' : 'Haftalık nöbet görünümü'} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">{weekdays.map((day) => <div key={day} className="px-0.5 py-2 text-center text-[10px] font-semibold text-slate-600 sm:px-3 sm:py-3 sm:text-xs">{day}</div>)}</div>
      <div className="grid grid-cols-7">{dates.map((date) => {
        const dateItems = byDate.get(date) ?? [];
        const inMonth = date.startsWith(`${year}-${String(month).padStart(2, '0')}-`);
        return <div role="gridcell" key={date} aria-label={`${localDateLabel(date)}${dateItems.length ? `, ${dateItems.length} vardiya` : ', vardiya yok'}`} className={`min-h-28 min-w-0 border-b border-r border-slate-100 p-1 sm:min-h-40 sm:p-2 ${view === 'month' && !inMonth ? 'bg-slate-50 text-slate-400' : 'bg-white'}`}>
          <button type="button" onClick={() => setActiveDate(date)} aria-label={`${localDateLabel(date)} seç`} className={`grid size-7 place-items-center rounded-full text-xs font-semibold sm:size-8 sm:text-sm ${activeDate === date ? 'bg-teal-800 text-white' : 'text-slate-900 hover:bg-slate-100'}`}>{Number(date.slice(-2))}</button>
          <ul className="mt-1 space-y-1">{dateItems.map((item) => <li key={item.shiftId}>
            <CalendarShiftCard item={item} timezone={data?.timezone ?? timezone} />
          </li>)}</ul>
        </div>;
      })}</div>
    </section> : null}
  </section>;
}

function CalendarShiftCard({ item, timezone }: { item: ScheduleCalendarItem; timezone: string }) {
  return <article aria-label={`${item.shiftTypeName}, ${item.scheduleName}`} className="min-w-0 rounded-lg border border-slate-200 bg-white p-1.5 text-[10px] shadow-sm sm:p-2 sm:text-xs">
    <p className="truncate font-semibold text-slate-950" title={item.shiftTypeName}>{item.shiftTypeName}</p>
    <p className="mt-0.5 truncate text-slate-600">{localTime(item.startsAt, timezone)}–{localTime(item.endsAt, timezone)}</p>
    <span className={`mt-1 inline-block max-w-full truncate rounded-full px-1.5 py-0.5 font-semibold ${item.revisionStatus === 'PUBLISHED' ? 'bg-emerald-50 text-emerald-800' : item.revisionStatus === 'DRAFT' ? 'bg-amber-50 text-amber-900' : 'bg-sky-50 text-sky-900'}`}>{revisionStatusLabel(item.revisionStatus)}</span>
    {item.assignments.map((assignment) => <p key={assignment.employeeId} className="mt-1 truncate text-slate-700" title={`${assignment.fullName}, ${professionLabel(assignment.profession)}`}>{assignment.fullName}</p>)}
    {item.openCount > 0 ? <p className="mt-1 rounded bg-rose-50 px-1 py-1 font-semibold text-rose-800">Açık kadro: {item.openCount}</p> : null}
    {item.warningCodes.includes('UNVERIFIED_EXTERNAL') ? <p className="mt-1 break-words rounded bg-amber-50 px-1 py-1 font-semibold text-amber-900">{verificationStatusLabel('UNVERIFIED_EXTERNAL')}</p> : null}
  </article>;
}

function uniqueBy<T>(values: T[], key: (value: T) => string): T[] {
  const seen = new Set<string>();
  return values.filter((value) => { const id = key(value); if (seen.has(id)) return false; seen.add(id); return true; });
}
