'use client';

import { ScheduleCalendarHoliday, ScheduleCalendarItem } from './schedule-calendar-types';
import { calendarDayMarkers, shiftPeriodLabel, unverifiedWarningLabel } from './schedule-calendar-presenters';

function dayLabel(date: string): string {
  return new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00.000Z`));
}

export function ScheduleCalendarMobile({
  date, holidays, items, timezone, onDateChange, onDayMove,
}: {
  date: string;
  holidays: ScheduleCalendarHoliday[];
  items: ScheduleCalendarItem[];
  timezone: string;
  onDateChange: (date: string) => void;
  onDayMove: (delta: number) => void;
}) {
  const markers = calendarDayMarkers(date, holidays);
  return <section className="space-y-3 md:hidden" aria-label="Günlük nöbet listesi">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
      <button type="button" aria-label="Önceki gün" onClick={() => onDayMove(-1)} className="min-h-11 rounded-lg border border-slate-300 px-3 font-semibold text-slate-900">Önceki gün</button>
      <label className="text-sm font-medium text-slate-800">Görüntülenecek gün<input type="date" aria-label="Görüntülenecek gün" value={date} onChange={(event) => onDateChange(event.target.value)} className="mt-1 block min-h-11 max-w-full rounded-lg border border-slate-300 bg-white px-2 text-slate-900" /></label>
      <button type="button" aria-label="Sonraki gün" onClick={() => onDayMove(1)} className="min-h-11 rounded-lg border border-slate-300 px-3 font-semibold text-slate-900">Sonraki gün</button>
    </div>
    <h3 className="text-lg font-semibold capitalize text-slate-950" aria-live="polite">{dayLabel(date)}</h3>
    {markers.labels.length ? <div className="flex flex-wrap gap-2" aria-label="Gün işaretleri">{markers.labels.map((label) => <span key={label} className={`rounded-full px-2.5 py-1 text-xs font-semibold ${markers.holidayName && label.startsWith('Tatil:') ? 'bg-amber-100 text-amber-950' : 'bg-slate-200 text-slate-900'}`}>{label}</span>)}</div> : null}
    {items.length ? <ul className="space-y-3">{items.map((item) => <li key={item.shiftId}><article aria-label={`${item.shiftTypeName}, ${item.scheduleName}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2"><h4 className="font-semibold text-slate-950">{item.shiftTypeName}</h4><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-800">{item.revisionStatus === 'PUBLISHED' ? 'Yayımlandı' : item.revisionStatus === 'DRAFT' ? 'Taslak' : item.revisionStatus === 'READY' ? 'Hazır' : 'Oluşturuluyor'}</span></div>
      <p className="mt-1 text-sm text-slate-700">{formatTime(item.startsAt, timezone)}–{formatTime(item.endsAt, timezone)}</p>
      {item.shiftPeriod === 'NIGHT' ? <p className="mt-2 rounded bg-indigo-100 px-2 py-1 text-sm font-semibold text-indigo-950">Gece vardiyası</p> : null}
      <ul className="mt-2 space-y-1">{item.assignments.map((assignment) => <li key={assignment.employeeId} className="text-sm text-slate-800">{assignment.fullName}</li>)}</ul>
      {item.openCount > 0 ? <p className="mt-2 rounded bg-rose-100 px-2 py-1 text-sm font-semibold text-rose-950">Açık kadro: {item.openCount}</p> : null}
      {item.warningCodes.map((code) => { const label = unverifiedWarningLabel(code); return label ? <p key={code} className="mt-2 rounded bg-amber-100 px-2 py-1 text-sm font-semibold text-amber-950">{label}</p> : null; })}
    </article></li>)}</ul> : <p className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-700">Bu gün için nöbet kaydı yok.</p>}
  </section>;
}

function formatTime(value: string, timezone: string): string {
  try { return new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(value)); }
  catch { return '—'; }
}
