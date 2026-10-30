'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import {
  calendarMonthDates,
  calendarWeekDates,
  normalizeCalendarResponse,
  filterCalendarItems,
  groupCalendarItemsByLocalDate,
  revisionStatusLabel,
  ScheduleCalendarItem,
  ScheduleCalendarResponse,
  verificationStatusLabel,
} from './schedule-calendar-types';
import { calendarDayMarkers } from './schedule-calendar-presenters';
import { SchedulePersonnelMatrix } from './schedule-personnel-matrix';
import { ScheduleCalendarMobile } from './schedule-calendar-mobile';
import { ScheduleAssignmentEditor, ScheduleAssignmentEmployeePool } from './schedule-assignment-editor';
import { ScheduleRevisionHistory } from './revision-history';
import { ScheduleGenerationPanel } from './schedule-generation-panel';
import { useSession } from '@/components/auth/session-provider';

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
  const { workspaces } = useSession();
  const role = workspaces.find(({ id }) => id === workspaceId)?.role ?? 'VIEWER';
  const today = currentLocalDate(timezone);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [activeDate, setActiveDate] = useState(today);
  const [view, setView] = useState<'month' | 'week' | 'matrix'>('matrix');
  const [employeeId, setEmployeeId] = useState('');
  const [shiftTypeId, setShiftTypeId] = useState('');
  const [data, setData] = useState<ScheduleCalendarResponse>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiProblemError>();
  const [attempt, setAttempt] = useState(0);
  const [exportRevisionId, setExportRevisionId] = useState('');
  const [exportPaper, setExportPaper] = useState<'A4' | 'A3'>('A3');
  const [exportLayout, setExportLayout] = useState<'detail' | 'matrix'>('matrix');
  const [exportingFormat, setExportingFormat] = useState<'pdf' | 'xlsx' | ''>('');
  const [exportingRevisionId, setExportingRevisionId] = useState('');
  const [exportError, setExportError] = useState('');
  const [dropIntent, setDropIntent] = useState<{ shiftId: string; employeeId: string; sourceShiftId: string | null } | null>(null);
  const [preview, setPreview] = useState<{ shiftId: string; label: string } | null>(null);
  const [clearMonthConfirm, setClearMonthConfirm] = useState(false);
  const [clearMonthBusy, setClearMonthBusy] = useState(false);
  const [clearMonthError, setClearMonthError] = useState('');
  const [clearMonthMessage, setClearMonthMessage] = useState('');

  const monthDates = useMemo(() => calendarMonthDates(year, month, timezone), [year, month, timezone]);
  const dates = useMemo(() => view === 'week' ? calendarWeekDates(activeDate) : monthDates, [view, monthDates, activeDate]);
  const matrixDates = useMemo(() => Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, index) => `${year}-${String(month).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}`), [year, month]);
  const dateButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    const requestDates = view === 'week' ? dates : [`${year}-${String(month).padStart(2, '0')}-01`];
    const requestedMonths = [...new Map(requestDates.map((date) => {
      const dateYear = Number(date.slice(0, 4));
      const dateMonth = Number(date.slice(5, 7));
      return [`${dateYear}-${dateMonth}`, { year: dateYear, month: dateMonth }];
    })).values()];
    void Promise.all(requestedMonths.map(({ year: requestedYear, month: requestedMonth }) =>
      webApi<ScheduleCalendarResponse>(`/workspaces/${workspaceId}/schedules/calendar?year=${requestedYear}&month=${requestedMonth}`, { signal: controller.signal })))
      .then((results) => {
        if (!controller.signal.aborted) {
          const normalized = results.map(normalizeCalendarResponse);
          const primary = normalized.find((result) => result.year === year && result.month === month) ?? normalized[0];
          const uniqueItems = new Map(normalized.flatMap((result) => result.items).map((item) => [item.shiftId, item]));
          const uniqueSchedules = new Map(normalized.flatMap((result) => result.schedules).map((schedule) => [schedule.scheduleId, schedule]));
          setData({ ...primary, schedules: [...uniqueSchedules.values()], items: [...uniqueItems.values()].sort((left, right) => left.localDate.localeCompare(right.localDate) || left.startsAt.localeCompare(right.startsAt)) });
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, year, month, view, activeDate, dates, attempt]);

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

  const changeActiveDate = useCallback((date: string, focus = false) => {
    const parsed = new Date(`${date}T00:00:00.000Z`);
    setActiveDate(date);
    setYear(parsed.getUTCFullYear());
    setMonth(parsed.getUTCMonth() + 1);
    if (focus) requestAnimationFrame(() => dateButtonRefs.current.get(date)?.focus());
  }, []);
  const items = data?.items ?? [];
  const filtered = useMemo(() => filterCalendarItems(items, employeeId || null, shiftTypeId || null), [items, employeeId, shiftTypeId]);
  const byDate = useMemo(() => groupCalendarItemsByLocalDate(filtered), [filtered]);
  const employees = useMemo(() => uniqueBy([
    ...(data?.personnel ?? []).map(({ id, fullName }) => ({ id, name: fullName })),
    ...items.flatMap(({ assignments }) => assignments.map((assignment) => ({ id: assignment.employeeId, name: assignment.fullName }))),
  ], ({ id }) => id), [data?.personnel, items]);
  const monthDutyCounts = useMemo(() => {
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
    const counts = new Map(employees.map((person) => [person.id, { ...person, count: 0 }]));
    for (const item of items) {
      if (!item.localDate.startsWith(monthPrefix)) continue;
      for (const assignment of item.assignments) {
        const current = counts.get(assignment.employeeId) ?? { id: assignment.employeeId, name: assignment.fullName, count: 0 };
        current.count++;
        counts.set(assignment.employeeId, current);
      }
    }
    return [...counts.values()].sort((left, right) => left.name.localeCompare(right.name, 'tr'));
  }, [employees, items, year, month]);
  const shiftTypes = useMemo(() => uniqueBy(items.map(({ shiftTypeId: id, shiftTypeName: name }) => ({ id, name })), ({ id }) => id), [items]);
  const monthLabel = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)));
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const moveDay = useCallback((delta: number) => {
    const next = new Date(`${activeDate}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + delta);
    changeActiveDate(next.toISOString().slice(0, 10));
  }, [activeDate, changeActiveDate]);
  const canEdit = role === 'OWNER' || role === 'SCHEDULER';
  const hasClearableShifts = items.some((item) => ['DRAFT', 'READY', 'GENERATING'].includes(item.revisionStatus));
  const exportSchedules = data?.schedules ?? [];
  const selectedExportSchedule = exportSchedules.find(({ revisionId }) => revisionId === exportRevisionId) ?? exportSchedules[0];
  const downloadExport = useCallback(async (format: 'pdf' | 'xlsx', revisionId?: string, scheduleId?: string) => {
    const schedule = exportSchedules.find((item) => item.scheduleId === scheduleId) ?? selectedExportSchedule;
    const targetRevisionId = revisionId ?? selectedExportSchedule?.revisionId;
    if (!canEdit || !schedule || !targetRevisionId) return;
    setExportingFormat(format);
    setExportingRevisionId(targetRevisionId);
    setExportError('');
    try {
      const query = format === 'pdf' ? `?${new URLSearchParams({ paper: exportPaper, layout: exportLayout })}` : '';
      const path = `/api/backend/workspaces/${workspaceId}/schedules/${schedule.scheduleId}/revisions/${targetRevisionId}/${format}${query}`;
      const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
      if (response.status === 401) {
        window.location.assign(`/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`);
        return;
      }
      if (!response.ok) throw new Error('SCHEDULE_EXPORT_FAILED');
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/u)?.[1] ?? `nobet-cizelgesi.${format}`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setExportError('Dışa aktarma tamamlanamadı. Yeniden deneyin.');
    } finally { setExportingFormat(''); setExportingRevisionId(''); }
  }, [canEdit, exportLayout, exportPaper, exportSchedules, selectedExportSchedule, workspaceId]);
  const onDropEmployee = useCallback((target: ScheduleCalendarItem, event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (!canEdit || target.revisionStatus === 'PUBLISHED' || target.revisionStatus === 'GENERATING' || target.revisionStatus === 'ARCHIVED'
      || target.warningCodes.includes('UNVERIFIED_EXTERNAL')) return;
    try {
      const raw = event.dataTransfer.getData('application/x-nobet-employee') || event.dataTransfer.getData('text/plain');
      const payload = JSON.parse(raw) as { employeeId?: unknown; sourceShiftId?: unknown };
      if (typeof payload.employeeId !== 'string') return;
      const sourceShiftId = typeof payload.sourceShiftId === 'string' ? payload.sourceShiftId : null;
      if (sourceShiftId === target.shiftId) return;
      if (sourceShiftId) {
        const source = items.find((item) => item.shiftId === sourceShiftId);
        if (!source || source.revisionId !== target.revisionId || source.scheduleId !== target.scheduleId) return;
      }
      setDropIntent({ shiftId: target.shiftId, employeeId: payload.employeeId, sourceShiftId });
    } catch { /* Ignore data not created by this calendar. */ }
  }, [canEdit, items]);
  const onAssignmentPreviewChange = useCallback((shiftId: string | null, label?: string) => {
    setPreview(shiftId ? { shiftId, label: label ?? '' } : null);
  }, []);

  async function clearSelectedMonth() {
    if (!clearMonthConfirm || !canEdit || clearMonthBusy) return;
    setClearMonthBusy(true); setClearMonthError(''); setClearMonthMessage('');
    try {
      const result = await webApi<{
        shiftsRemoved: number; assignmentsRemoved: number; generationJobsCancelled: number;
        publishedPreserved: number; archivedPreserved: number;
      }>(`/workspaces/${workspaceId}/schedules/calendar/clear`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ year, month }),
      });
      setClearMonthConfirm(false);
      setClearMonthMessage(`${result.shiftsRemoved} vardiya ve ${result.assignmentsRemoved} atama temizlendi. Yayımlanmış çizelgeler korunuyor${result.generationJobsCancelled ? ` · ${result.generationJobsCancelled} üretim işi iptal edildi` : ''}.`);
      retry();
    } catch (cause) {
      setClearMonthConfirm(false);
      setClearMonthError(cause instanceof ApiProblemError
        ? `Tüm vardiyalar temizlenemedi (${cause.code}).${cause.correlationId ? ` Destek kodu: ${cause.correlationId}` : ''}`
        : 'Tüm vardiyalar temizlenemedi. Çizelge değişmedi; güncel veriyi yeniden yükleyin.');
    } finally { setClearMonthBusy(false); }
  }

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

    <ScheduleGenerationPanel workspaceId={workspaceId} year={year} month={month} canGenerate={canEdit} onGenerated={retry} />

    {canEdit && hasClearableShifts ? <section aria-label="Seçili ayın vardiyalarını temizle" className="space-y-3 rounded-xl border border-rose-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold text-slate-950">Seçili ayda tekrar eden vardiyalar mı var?</h2><p className="mt-1 text-sm text-slate-700">“Tümünü temizle”, bu ayın yayımlanmamış tüm çizelgelerindeki vardiya ve atamaları kaldırır. Yayımlanmış ve arşivlenmiş çizelgeler ile eski revizyonlar korunur.</p></div>
        <button type="button" disabled={clearMonthBusy || loading} onClick={() => { setClearMonthConfirm(true); setClearMonthError(''); setClearMonthMessage(''); }} className="min-h-10 rounded-lg border border-rose-500 px-4 font-semibold text-rose-900 hover:bg-rose-50 disabled:opacity-50">Tümünü temizle</button>
      </div>
      {clearMonthConfirm ? <div className="rounded-lg border border-rose-300 bg-rose-50 p-3" role="alertdialog" aria-label="Tüm ay vardiyalarını temizle" aria-modal="false"><p className="font-semibold text-rose-950">{monthLabel} dönemindeki yayımlanmamış vardiyalar kaldırılacak.</p><p className="mt-1 text-sm text-rose-900">Bu işlem aynı dönemdeki yinelenen çizelge kartlarını da takvimden kaldırır. Yayımlanmış ve arşivlenmiş çizelgelere dokunulmaz.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={clearMonthBusy} onClick={() => void clearSelectedMonth()} className="min-h-10 rounded-lg bg-rose-900 px-4 font-semibold text-white disabled:opacity-50">{clearMonthBusy ? 'Temizleniyor…' : 'Evet, tümünü temizle'}</button><button type="button" disabled={clearMonthBusy} onClick={() => setClearMonthConfirm(false)} className="min-h-10 rounded-lg border border-slate-400 px-4 font-semibold text-slate-800">Vazgeç</button></div></div> : null}
      {clearMonthError ? <p role="alert" className="text-sm font-medium text-rose-800">{clearMonthError}</p> : null}
      {clearMonthMessage ? <p role="status" className="text-sm font-medium text-emerald-800">{clearMonthMessage}</p> : null}
    </section> : null}

    <section aria-label="Çizelge filtreleri" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_auto] xl:items-end">
      <label className="text-sm font-medium text-slate-700">Personel filtresi<select aria-label="Personel filtresi" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Tüm personel</option>{employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="text-sm font-medium text-slate-700">Vardiya filtresi<select aria-label="Vardiya filtresi" value={shiftTypeId} onChange={(event) => setShiftTypeId(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Tüm vardiyalar</option>{shiftTypes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <div className="flex gap-2" aria-label="Takvim görünümü">
        <button type="button" aria-label="Aylık görünüm" aria-pressed={view === 'month'} onClick={() => setView('month')} className={`min-h-11 flex-1 rounded-lg border px-3 text-sm font-semibold xl:flex-none ${view === 'month' ? 'border-teal-800 bg-teal-800 text-white' : 'border-slate-300 bg-white text-slate-800'}`}>Ay</button>
        <button type="button" aria-label="Haftalık görünüm" aria-pressed={view === 'week'} onClick={() => setView('week')} className={`min-h-11 flex-1 rounded-lg border px-3 text-sm font-semibold xl:flex-none ${view === 'week' ? 'border-teal-800 bg-teal-800 text-white' : 'border-slate-300 bg-white text-slate-800'}`}>Hafta</button>
        <button type="button" aria-label="Personel matrisi" aria-pressed={view === 'matrix'} onClick={() => setView('matrix')} className={`min-h-11 flex-1 rounded-lg border px-3 text-sm font-semibold xl:flex-none ${view === 'matrix' ? 'border-teal-800 bg-teal-800 text-white' : 'border-slate-300 bg-white text-slate-800'}`}>Personel matrisi</button>
      </div>
    </section>

    <section aria-label="Personel nöbet sayıları" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
      <div><h2 className="font-semibold text-slate-950">Personel nöbet sayıları</h2><p className="mt-1 text-sm text-slate-600">{monthLabel} dönemindeki çizelge atamalarına göre; her vardiya ataması bir nöbet sayılır.</p></div>
      {monthDutyCounts.length ? <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{monthDutyCounts.map((person) => <li key={person.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2"><span className="min-w-0 truncate text-sm font-medium text-slate-800">{person.name}</span><span className="shrink-0 rounded-full bg-teal-100 px-2.5 py-1 text-sm font-semibold tabular-nums text-teal-950">{person.count} nöbet</span></li>)}</ul> : <p className="text-sm text-slate-600">Personel listesi bulunmuyor.</p>}
    </section>

    {canEdit && exportSchedules.length > 0 ? <section aria-label="PDF ve Excel dışa aktarma" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-[minmax(14rem,1fr)_8rem_12rem_auto_auto] xl:items-end">
      <label className="text-sm font-medium text-slate-700">Çizelge revizyonu<select aria-label="Dışa aktarma revizyonu" value={selectedExportSchedule?.revisionId ?? ''} onChange={(event) => setExportRevisionId(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">{exportSchedules.map((schedule) => <option key={schedule.revisionId} value={schedule.revisionId}>{schedule.scheduleName} · Revizyon {schedule.revisionNumber} · {revisionStatusLabel(schedule.revisionStatus)}</option>)}</select></label>
      <label className="text-sm font-medium text-slate-700">Kağıt<select aria-label="PDF kağıt boyutu" value={exportPaper} onChange={(event) => setExportPaper(event.target.value as 'A4' | 'A3')} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="A4">A4 yatay</option><option value="A3">A3 yatay</option></select></label>
      <label className="text-sm font-medium text-slate-700">Düzen<select aria-label="PDF düzeni" value={exportLayout} onChange={(event) => setExportLayout(event.target.value as 'detail' | 'matrix')} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="detail">Vardiya ayrıntıları</option><option value="matrix">Personel matrisi</option></select></label>
      <button type="button" onClick={() => void downloadExport('pdf')} disabled={Boolean(exportingFormat) || !selectedExportSchedule} className="min-h-11 rounded-lg bg-teal-800 px-4 font-semibold text-white hover:bg-teal-900 disabled:cursor-wait disabled:opacity-60">{exportingFormat === 'pdf' ? 'PDF hazırlanıyor…' : 'PDF indir'}</button>
      <button type="button" onClick={() => void downloadExport('xlsx')} disabled={Boolean(exportingFormat) || !selectedExportSchedule} className="min-h-11 rounded-lg border border-teal-800 px-4 font-semibold text-teal-900 hover:bg-teal-50 disabled:cursor-wait disabled:opacity-60">{exportingFormat === 'xlsx' ? 'Excel hazırlanıyor…' : 'Excel indir'}</button>
      {exportError ? <p role="alert" className="text-sm text-rose-700 sm:col-span-2 xl:col-span-4">{exportError}</p> : null}
    </section> : null}

    <div className="flex flex-wrap items-end justify-between gap-2"><h2 className="text-xl font-semibold capitalize text-slate-950" aria-live="polite">{view === 'week' ? `${localDateLabel(dates[0] ?? activeDate)} – ${localDateLabel(dates.at(-1) ?? activeDate)}` : monthLabel}</h2><p className="text-sm text-slate-600">{filtered.length} vardiya · {loading ? 'Güncelleniyor…' : 'Güncel görünüm'}</p></div>
    {items.length === 0 && !loading ? <EmptyState title="Bu ay için nöbet kaydı yok" description="Seçilen dönem için bir çizelge revizyonunda vardiya bulunmuyor." /> : null}
    {data ? <ScheduleAssignmentEmployeePool role={role} items={items} personnel={data.personnel ?? []} /> : null}

    {view === 'matrix' && data ? <SchedulePersonnelMatrix dates={matrixDates} selectedDate={activeDate} personnel={data.personnel ?? []} holidays={data.holidays ?? []} items={filtered} countItems={items} timezone={data.timezone ?? timezone} onDateChange={(value) => changeActiveDate(value)} onDayMove={moveDay} /> : null}

    {view !== 'matrix' && items.length > 0 ? <section role="grid" aria-rowcount={Math.ceil(dates.length / 7) + 1} aria-colcount={7} aria-label={view === 'month' ? 'Aylık nöbet görünümü' : 'Haftalık nöbet görünümü'} onKeyDown={(event) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement) || !target.dataset.calendarDate) return;
      const date = target.dataset.calendarDate;
      let offset: number | null = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' ? -7 : event.key === 'ArrowDown' ? 7 : null;
      if (event.key === 'Home' || event.key === 'End') {
        const current = new Date(`${date}T00:00:00.000Z`);
        const mondayOffset = (current.getUTCDay() + 6) % 7;
        offset = event.key === 'Home' ? -mondayOffset : 6 - mondayOffset;
      }
      if (offset === null) return;
      event.preventDefault();
      const next = new Date(`${date}T00:00:00.000Z`);
      next.setUTCDate(next.getUTCDate() + offset);
      changeActiveDate(next.toISOString().slice(0, 10), true);
    }} className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block">
      <div role="row" aria-rowindex={1} className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">{weekdays.map((day, index) => <div role="columnheader" aria-colindex={index + 1} key={day} className="px-0.5 py-2 text-center text-[10px] font-semibold text-slate-600 sm:px-3 sm:py-3 sm:text-xs">{day}</div>)}</div>
      {Array.from({ length: Math.ceil(dates.length / 7) }, (_, rowIndex) => <div role="row" aria-rowindex={rowIndex + 2} key={`week-${rowIndex}`} className="grid grid-cols-7">{dates.slice(rowIndex * 7, rowIndex * 7 + 7).map((date, colIndex) => {
        const dateItems = byDate.get(date) ?? [];
        const markers = calendarDayMarkers(date, data?.holidays ?? []);
        const inMonth = date.startsWith(`${year}-${String(month).padStart(2, '0')}-`);
        return <div role="gridcell" aria-colindex={colIndex + 1} key={date} aria-label={`${localDateLabel(date)}${markers.labels.length ? `, ${markers.labels.join(', ')}` : ''}${dateItems.length ? `, ${dateItems.length} vardiya` : ', vardiya yok'}`} className={`min-h-28 min-w-0 border-b border-r border-slate-100 p-1 sm:min-h-40 sm:p-2 ${view === 'month' && !inMonth ? 'bg-slate-50 text-slate-400' : markers.holidayName ? 'bg-amber-50' : markers.weekend ? 'bg-slate-50' : 'bg-white'}`}>
          <button ref={(element) => { if (element) dateButtonRefs.current.set(date, element); else dateButtonRefs.current.delete(date); }} type="button" data-calendar-date={date} tabIndex={activeDate === date ? 0 : -1} onClick={() => changeActiveDate(date)} aria-label={`${localDateLabel(date)} seç`} className={`grid size-7 place-items-center rounded-full text-xs font-semibold sm:size-8 sm:text-sm ${activeDate === date ? 'bg-teal-800 text-white' : 'text-slate-900 hover:bg-slate-100'}`}>{Number(date.slice(-2))}</button>
          {markers.labels.map((label) => <span key={label} title={label} className={`mt-1 block truncate rounded px-1 py-0.5 text-[9px] font-semibold sm:text-[10px] ${label.startsWith('Tatil:') ? 'bg-amber-100 text-amber-950' : 'bg-slate-200 text-slate-900'}`}>{label}</span>)}
          <ul className="mt-1 space-y-1">{dateItems.map((item) => <li key={item.shiftId}>
            <CalendarShiftCard item={item} timezone={data?.timezone ?? timezone} editable={canEdit} previewLabel={preview?.shiftId === item.shiftId ? preview.label : undefined}
              onDropEmployee={(event) => onDropEmployee(item, event)}
              onDragAssignment={(event, employeeId) => { const payload = JSON.stringify({ employeeId, sourceShiftId: item.shiftId }); event.dataTransfer.setData('application/x-nobet-employee', payload); event.dataTransfer.setData('text/plain', payload); event.dataTransfer.effectAllowed = 'move'; }} />
          </li>)}</ul>
        </div>;
      })}</div>)}
    </section> : null}
    {view !== 'matrix' ? <ScheduleCalendarMobile date={activeDate} holidays={data?.holidays ?? []} items={byDate.get(activeDate) ?? []} timezone={data?.timezone ?? timezone} onDateChange={(value) => { if (value) changeActiveDate(value); }} onDayMove={moveDay} /> : null}
    {data ? <ScheduleAssignmentEditor workspaceId={workspaceId} role={role} items={items} personnel={data.personnel ?? []} dropIntent={dropIntent}
      onPreviewChange={onAssignmentPreviewChange} onChanged={retry} /> : null}
    {data ? <ScheduleRevisionHistory workspaceId={workspaceId} role={role} schedules={data.schedules ?? []}
      unverifiedExternalScheduleIds={uniqueBy(items.filter((item) => item.warningCodes.includes('UNVERIFIED_EXTERNAL')), ({ scheduleId }) => scheduleId).map(({ scheduleId }) => scheduleId)}
      onExportRevision={(format, revisionId, scheduleId) => void downloadExport(format, revisionId, scheduleId)} exportingRevisionKey={exportingFormat ? `${exportingFormat}:${exportingRevisionId}` : ''} onChanged={retry} /> : null}
  </section>;
}

function CalendarShiftCard({ item, timezone, editable, previewLabel, onDropEmployee, onDragAssignment }: {
  item: ScheduleCalendarItem; timezone: string; editable: boolean; previewLabel?: string;
  onDropEmployee(event: React.DragEvent<HTMLElement>): void;
  onDragAssignment(event: React.DragEvent<HTMLElement>, employeeId: string): void;
}) {
  const canAcceptDrop = editable && item.revisionStatus !== 'PUBLISHED' && item.revisionStatus !== 'GENERATING' && item.revisionStatus !== 'ARCHIVED' && !item.warningCodes.includes('UNVERIFIED_EXTERNAL');
  return <article aria-label={`${item.shiftTypeName}, ${item.scheduleName}`} onDragOver={(event) => { if (canAcceptDrop) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }} onDrop={canAcceptDrop ? onDropEmployee : undefined}
    className={`min-w-0 rounded-lg border p-1.5 text-[10px] shadow-sm sm:p-2 sm:text-xs ${previewLabel ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-200' : 'border-slate-200 bg-white'}`}>
    <p className="truncate font-semibold text-slate-950" title={item.shiftTypeName}>{item.shiftTypeName}</p>
    <p className="mt-0.5 truncate text-slate-600">{localTime(item.startsAt, timezone)}–{localTime(item.endsAt, timezone)}</p>
    <span className={`mt-1 inline-block max-w-full truncate rounded-full px-1.5 py-0.5 font-semibold ${item.revisionStatus === 'PUBLISHED' ? 'bg-emerald-50 text-emerald-800' : item.revisionStatus === 'DRAFT' ? 'bg-amber-50 text-amber-900' : 'bg-sky-50 text-sky-900'}`}>{revisionStatusLabel(item.revisionStatus)}</span>
    {item.shiftPeriod ? <p className={`mt-1 rounded px-1 py-0.5 font-semibold ${item.shiftPeriod === 'NIGHT' ? 'bg-indigo-100 text-indigo-950' : 'bg-slate-100 text-slate-800'}`}>{item.shiftPeriod === 'NIGHT' ? 'Gece vardiyası' : 'Gündüz vardiyası'}</p> : null}
    {item.assignments.map((assignment) => <p key={assignment.employeeId} draggable={canAcceptDrop} onDragStart={canAcceptDrop ? (event) => onDragAssignment(event, assignment.employeeId) : undefined}
      className={`mt-1 truncate text-slate-700 ${canAcceptDrop ? 'cursor-grab active:cursor-grabbing' : ''}`} title={`${assignment.fullName}, ${professionLabel(assignment.profession)}`}>{assignment.fullName}</p>)}
    {previewLabel ? <p className="mt-1 rounded bg-sky-100 px-1 py-1 font-semibold text-sky-950" aria-label="Atama önizlemesi">{previewLabel}</p> : null}
    {item.openCount > 0 ? <p className="mt-1 rounded bg-rose-50 px-1 py-1 font-semibold text-rose-800">Açık kadro: {item.openCount}</p> : null}
    {item.warningCodes.includes('UNVERIFIED_EXTERNAL') ? <p title="UNVERIFIED_EXTERNAL: Kaynak birimden doğrulama yapılmadı." className="mt-1 break-words rounded bg-amber-50 px-1 py-1 font-semibold text-amber-900">{verificationStatusLabel('UNVERIFIED_EXTERNAL')}</p> : null}
  </article>;
}

function uniqueBy<T>(values: T[], key: (value: T) => string): T[] {
  const seen = new Set<string>();
  return values.filter((value) => { const id = key(value); if (seen.has(id)) return false; seen.add(id); return true; });
}
