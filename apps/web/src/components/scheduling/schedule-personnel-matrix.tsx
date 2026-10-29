'use client';

import { ScheduleCalendarHoliday, ScheduleCalendarItem, ScheduleCalendarPersonnel } from './schedule-calendar-types';
import { buildPersonnelMatrixRows, calendarDayMarkers, shiftPeriodLabel, unverifiedWarningLabel } from './schedule-calendar-presenters';

function dateHeading(date: string): string {
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00.000Z`));
}

export function SchedulePersonnelMatrix({
  dates, personnel, holidays, items, timezone,
}: {
  dates: string[];
  personnel: ScheduleCalendarPersonnel[];
  holidays: ScheduleCalendarHoliday[];
  items: ScheduleCalendarItem[];
  timezone: string;
}) {
  const rows = buildPersonnelMatrixRows(personnel, dates, items);
  return <>
    <div className="hidden max-w-full overflow-x-auto rounded-2xl border border-slate-200 bg-white md:block" role="region" aria-label="Personel matrisi yatay kaydırma" tabIndex={0}>
      <table className="min-w-max border-separate border-spacing-0 text-left" aria-label="Personel matrisi">
        <thead><tr>
          <th scope="col" className="sticky left-0 z-20 min-w-48 border-b border-r border-slate-200 bg-slate-50 p-3 text-sm font-semibold text-slate-800">Personel</th>
          {dates.map((date) => {
            const markers = calendarDayMarkers(date, holidays);
            const headerText = `${dateHeading(date)}${markers.labels.length ? `, ${markers.labels.join(', ')}` : ''}`;
            return <th key={date} scope="col" aria-label={headerText} title={headerText}
              className={`min-w-40 max-w-48 border-b border-r border-slate-200 p-2 align-top text-xs font-semibold text-slate-900 ${markers.holidayName ? 'bg-amber-100' : markers.weekend ? 'bg-slate-100' : 'bg-slate-50'}`}>
              <span className="block">{dateHeading(date)}</span>
              {markers.labels.map((label) => <span key={label} className="mt-1 block rounded bg-white px-1.5 py-1 text-[11px] font-semibold text-slate-800">{label}</span>)}
            </th>;
          })}
        </tr></thead>
        <tbody>{rows.map(({ personnel: person, shiftsByDate }) => <tr key={person.id}>
          <th scope="row" className="sticky left-0 z-10 border-b border-r border-slate-200 bg-white p-3 text-sm font-semibold text-slate-900">{person.fullName}</th>
          {dates.map((date) => <td key={date} className="max-w-48 border-b border-r border-slate-100 p-2 align-top">
            <div className="space-y-2">{(shiftsByDate[date] ?? []).map((item) => <article key={item.shiftId} aria-label={`${item.shiftTypeName}, ${item.scheduleName}`} className="rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-900 shadow-sm">
              <p className="font-semibold">{item.shiftTypeName}</p>
              <p className="mt-1 text-slate-700">{formatTime(item.startsAt, timezone)}–{formatTime(item.endsAt, timezone)}</p>
              {item.shiftPeriod === 'NIGHT' ? <span className="mt-1 block rounded bg-indigo-100 px-1.5 py-1 font-semibold text-indigo-950">Gece vardiyası</span> : null}
              {item.revisionStatus ? <span className="mt-1 block rounded bg-slate-100 px-1.5 py-1 font-semibold text-slate-800">{item.revisionStatus === 'PUBLISHED' ? 'Yayımlandı' : item.revisionStatus === 'DRAFT' ? 'Taslak' : item.revisionStatus === 'READY' ? 'Hazır' : 'Oluşturuluyor'}</span> : null}
              {item.warningCodes.map((code) => { const label = unverifiedWarningLabel(code); return label ? <span key={code} className="mt-1 block rounded bg-amber-100 px-1.5 py-1 font-semibold text-amber-950">{label}</span> : null; })}
              {item.openCount > 0 ? <span className="mt-1 block rounded bg-rose-100 px-1.5 py-1 font-semibold text-rose-950">Açık kadro: {item.openCount}</span> : null}
            </article>)}</div>
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="space-y-3 md:hidden" role="region" aria-label="Günlük personel listesi">
      {rows.map(({ personnel: person, shiftsByDate }) => <article key={person.id} className="rounded-xl border border-slate-200 bg-white p-3">
        <h3 className="font-semibold text-slate-950">{person.fullName}</h3>
        <div className="mt-2 space-y-2">{(shiftsByDate[dates[0] ?? ''] ?? []).length ? shiftsByDate[dates[0] ?? ''].map((item) => <div key={item.shiftId} className="rounded-lg bg-slate-50 p-2 text-sm text-slate-900">
          <p className="font-semibold">{item.shiftTypeName}</p><p className="text-slate-700">{formatTime(item.startsAt, timezone)}–{formatTime(item.endsAt, timezone)}</p>
          {shiftPeriodLabel(item.shiftPeriod) ? <p className="mt-1 font-semibold text-indigo-950">{shiftPeriodLabel(item.shiftPeriod)}</p> : null}
          {item.warningCodes.map((code) => { const label = unverifiedWarningLabel(code); return label ? <p key={code} className="mt-1 font-semibold text-amber-950">{label}</p> : null; })}
        </div>) : <p className="text-sm text-slate-600">Atama yok</p>}</div>
      </article>)}
    </div>
  </>;
}

function formatTime(value: string, timezone: string): string {
  try { return new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(value)); }
  catch { return '—'; }
}
