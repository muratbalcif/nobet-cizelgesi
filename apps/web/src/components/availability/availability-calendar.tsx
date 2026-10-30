'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import { FeedbackState } from '@/components/ui/feedback-state';
import { EmployeePage } from '@/components/workforce/employee-types';
import {
  AvailabilityEmployee,
  AvailabilityRecord,
  LeaveRequestRecord,
  LeaveType,
  availabilityErrorMessage,
  calendarGridDays,
  dateInputPeriod,
  isPeriodOnUtcDay,
  leaveStatusLabel,
  leaveTypeLabel,
  monthRange,
} from './availability-types';

const weekdays = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const leaveTypes: { value: LeaveType; label: string }[] = [
  { value: 'ANNUAL', label: 'Yıllık izin' },
  { value: 'PERSONAL', label: 'Mazeret izni' },
  { value: 'UNPAID', label: 'Ücretsiz izin' },
  { value: 'OTHER', label: 'Diğer izin' },
];

type EntryKind = 'LEAVE' | 'UNAVAILABLE' | 'PREFERENCE';

function localDate(value: string): string {
  return new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value));
}

function eventSummary(leaves: LeaveRequestRecord[], records: AvailabilityRecord[], day: Date): string[] {
  return [
    ...leaves.filter((entry) => isPeriodOnUtcDay(entry, day)).map((entry) => `${entry.employee.fullName} · ${leaveTypeLabel(entry.leaveType)} · ${leaveStatusLabel(entry.status)}`),
    ...records.filter((entry) => isPeriodOnUtcDay(entry, day)).map((entry) => entry.kind === 'UNAVAILABLE'
      ? `${entry.employee.fullName} · Uygun değil`
      : `${entry.employee.fullName} · ${entry.preferenceCode} tercihi`),
  ];
}

export function AvailabilityCalendar({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth());
  const [leaves, setLeaves] = useState<LeaveRequestRecord[]>();
  const [records, setRecords] = useState<AvailabilityRecord[]>();
  const [employees, setEmployees] = useState<AvailabilityEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiProblemError>();
  const [attempt, setAttempt] = useState(0);
  const [mutationError, setMutationError] = useState<string>();
  const [successMessage, setSuccessMessage] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [recordKind, setRecordKind] = useState<EntryKind>('LEAVE');
  const [employeeId, setEmployeeId] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [leaveType, setLeaveType] = useState<LeaveType>('ANNUAL');
  const [preferenceCode, setPreferenceCode] = useState<'DAY' | 'NIGHT' | 'WEEKEND'>('DAY');
  const [weight, setWeight] = useState('3');
  const [pendingId, setPendingId] = useState<string>();
  const [entryOpen, setEntryOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState('');
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);
  const startDateInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);
  savingRef.current = saving;

  const range = useMemo(() => monthRange(year, month), [year, month]);
  const days = useMemo(() => calendarGridDays(year, month), [year, month]);
  const monthLabel = useMemo(() => new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month, 1))), [year, month]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    const suffix = `?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
    const requests: [Promise<LeaveRequestRecord[]>, Promise<AvailabilityRecord[]>] = [
      webApi(`/workspaces/${workspaceId}/leave-requests${suffix}`, { signal: controller.signal }),
      webApi(`/workspaces/${workspaceId}/availability${suffix}`, { signal: controller.signal }),
    ];
    const employeeRequest = canManage
      ? webApi<EmployeePage>(`/workspaces/${workspaceId}/employees?active=true&page=1&pageSize=100`, { signal: controller.signal }).then((page) => page.items)
      : Promise.resolve([] as AvailabilityEmployee[]);
    void Promise.all([...requests, employeeRequest]).then(([nextLeaves, nextRecords, nextEmployees]) => {
      if (controller.signal.aborted) return;
      setLeaves(nextLeaves);
      setRecords(nextRecords);
      setEmployees(nextEmployees as AvailabilityEmployee[]);
      setEmployeeId((current) => nextEmployees.some((employee) => employee.id === current) ? current : nextEmployees[0]?.id ?? '');
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, range.from, range.to, canManage, attempt]);

  useEffect(() => {
    if (!entryOpen) {
      if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
      returnFocusRef.current = null;
      return;
    }
    startDateInputRef.current?.focus();
    function keepDialogKeyboardAccess(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (!savingRef.current) setEntryOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', keepDialogKeyboardAccess);
    return () => document.removeEventListener('keydown', keepDialogKeyboardAccess);
  }, [entryOpen]);

  function moveMonth(delta: number) {
    const next = new Date(Date.UTC(year, month + delta, 1));
    setYear(next.getUTCFullYear());
    setMonth(next.getUTCMonth());
  }

  function openEntry(day: Date) {
    if (!canManage) return;
    returnFocusRef.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    const selected = day.toISOString().slice(0, 10);
    if (day.getUTCFullYear() !== year || day.getUTCMonth() !== month) {
      setYear(day.getUTCFullYear());
      setMonth(day.getUTCMonth());
    }
    setSelectedDate(selected);
    setStartsOn(selected);
    setEndsOn(selected);
    setRecordKind('LEAVE');
    setLeaveType('ANNUAL');
    setMutationError(undefined);
    setSuccessMessage(undefined);
    setEntryOpen(true);
  }

  function closeEntry() {
    if (saving) return;
    setEntryOpen(false);
    setMutationError(undefined);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMutationError(undefined);
    const period = dateInputPeriod(startsOn, endsOn);
    if (!period || !employeeId) {
      setMutationError('Personel ve geçerli tarih aralığı seçin.');
      return;
    }
    setSaving(true);
    try {
      if (recordKind === 'LEAVE') {
        await webApi(`/workspaces/${workspaceId}/leave-requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ employeeId, ...period, leaveType }) });
      } else {
        await webApi(`/workspaces/${workspaceId}/availability`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ employeeId, ...period, kind: recordKind, ...(recordKind === 'PREFERENCE' ? { preferenceCode, weight: Number(weight) } : {}) }),
        });
      }
      setStartsOn('');
      setEndsOn('');
      setEntryOpen(false);
      setSuccessMessage('Kayıt başarıyla eklendi. İzin talepleri onay bekler; uygunluk kayıtları takvimde gösterilir.');
      reload();
    } catch (cause) {
      setMutationError(availabilityErrorMessage(cause));
    } finally { setSaving(false); }
  }

  async function decideLeave(leave: LeaveRequestRecord, status: 'APPROVED' | 'REJECTED') {
    setPendingId(leave.id);
    setMutationError(undefined);
    try {
      await webApi(`/workspaces/${workspaceId}/leave-requests/${leave.id}/decision`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) });
      reload();
    } catch (cause) { setMutationError(availabilityErrorMessage(cause)); }
    finally { setPendingId(undefined); }
  }

  async function removeAvailability(record: AvailabilityRecord) {
    setPendingId(record.id);
    setMutationError(undefined);
    try {
      await webApi(`/workspaces/${workspaceId}/availability/${record.id}`, { method: 'DELETE' });
      reload();
    } catch (cause) { setMutationError(availabilityErrorMessage(cause)); }
    finally { setPendingId(undefined); }
  }

  if (loading && !leaves) return <LoadingState label="İzin ve uygunluk takvimi yükleniyor" />;
  if (error && !leaves) return <ErrorState message="İzin ve uygunluk kayıtları alınamadı." correlationId={error.correlationId} onRetry={reload} />;
  const leaveRows = leaves ?? [];
  const availabilityRows = records ?? [];

  return <section className="space-y-7">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-sm font-semibold text-teal-800">BİRİM PLANLAMASI</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">İzin ve uygunluk</h1><p className="mt-2 max-w-2xl text-slate-600">Takvimden bir güne dokunarak izin, mazeret veya nöbet tercihi ekleyin.</p></div>
      <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-2 sm:justify-start"><button type="button" aria-label="Önceki ay" onClick={() => moveMonth(-1)} className="min-h-10 min-w-10 rounded-lg border border-slate-300 font-semibold">‹</button><h2 aria-live="polite" className="min-w-36 text-center font-semibold capitalize text-slate-900">{monthLabel}</h2><button type="button" aria-label="Sonraki ay" onClick={() => moveMonth(1)} className="min-h-10 min-w-10 rounded-lg border border-slate-300 font-semibold">›</button></div>
    </header>

    {error && leaves ? <ErrorState message="Takvim yenilenemedi. Gösterilen kayıtlar son başarılı yüklemedendir." correlationId={error.correlationId} onRetry={reload} /> : null}
    {mutationError ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{mutationError}</p> : null}
    {successMessage ? <FeedbackState kind="success" message={successMessage} /> : null}

    {canManage ? <p className="text-sm text-slate-600">Kayıt eklemek için takvimde bir tarih seçin. Başlangıç ve bitiş tarihi otomatik doldurulur.</p> : null}
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">{weekdays.map((weekday) => <div key={weekday} className="px-1 py-3 text-center text-xs font-semibold text-slate-600 sm:px-3">{weekday}</div>)}</div>
      <div className="grid grid-cols-7">{days.map((day) => {
        const inMonth = day.getUTCMonth() === month;
        const entries = eventSummary(leaveRows, availabilityRows, day);
        return <div key={day.toISOString()} aria-label={`${day.toLocaleDateString('tr-TR', { timeZone: 'UTC' })}${entries.length ? `, ${entries.length} kayıt` : ''}`} className={`min-h-20 border-b border-r border-slate-100 p-1 sm:min-h-28 sm:p-2 ${inMonth ? 'bg-white' : 'bg-slate-50 text-slate-400'}`}>
          {canManage ? <button type="button" aria-label={`${day.toLocaleDateString('tr-TR', { timeZone: 'UTC' })} için kayıt ekle`} onClick={() => openEntry(day)} className={`flex min-h-14 w-full flex-col items-start rounded-lg p-1 text-left hover:bg-teal-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700 sm:min-h-16 ${selectedDate === day.toISOString().slice(0, 10) ? 'bg-teal-50' : ''}`}>
            <span className={`grid size-7 place-items-center rounded-full text-xs font-semibold sm:size-8 sm:text-sm ${inMonth ? 'text-slate-900' : 'text-slate-500'}`}>{day.getUTCDate()}</span>
            <span className="mt-1 hidden text-[10px] font-semibold text-teal-800 sm:inline">+ Kayıt ekle</span>
          </button> : <span className={`grid size-7 place-items-center rounded-full text-xs font-semibold sm:size-8 sm:text-sm ${inMonth ? 'text-slate-900' : 'text-slate-400'}`}>{day.getUTCDate()}</span>}
          <ul className="mt-1 space-y-1">{entries.slice(0, 2).map((entry, index) => <li key={`${entry}-${index}`} title={entry} className="truncate rounded bg-teal-50 px-1 py-1 text-[10px] leading-3 text-teal-950 sm:px-1.5 sm:text-xs">{entry}</li>)}</ul>
          {entries.length > 2 ? <span className="text-[10px] text-slate-500">+{entries.length - 2} kayıt</span> : null}
        </div>;
      })}</div>
    </div>

    {canManage && entryOpen ? <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEntry(); }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="new-availability-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div><h2 id="new-availability-title" className="text-xl font-semibold text-slate-950">İzin veya mazeret ekle</h2><p className="mt-1 text-sm text-slate-600">Seçilen gün: {selectedDate ? localDate(`${selectedDate}T00:00:00.000Z`) : '—'}</p></div>
        <button type="button" aria-label="Pencereyi kapat" disabled={saving} onClick={closeEntry} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Kapat</button>
      </div>
      {mutationError ? <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{mutationError}</p> : null}
      <form onSubmit={(event) => void submit(event)} className="grid gap-4 sm:grid-cols-2">
      <p className="sm:col-span-2 text-sm text-slate-600">İzinler önce talep olarak kaydedilir; onaylanan izinler ve uygun olunmayan günler çizelgelemede dikkate alınır.</p>
      {employees.length === 0 ? <p className="sm:col-span-2 lg:col-span-4 text-sm text-slate-600">Kayıt eklemek için önce aktif personel oluşturun.</p> : <>
        <label className="text-sm font-medium text-slate-700">Personel
          <select aria-label="Personel" required value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select>
        </label>
        <label className="text-sm font-medium text-slate-700">Kayıt türü
          <select aria-label="Kayıt türü" value={recordKind} onChange={(event) => setRecordKind(event.target.value as EntryKind)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="LEAVE">İzin talebi</option><option value="UNAVAILABLE">Nöbet tutamayacağı gün</option><option value="PREFERENCE">Vardiya tercihi</option></select>
        </label>
        {recordKind === 'LEAVE' ? <label className="text-sm font-medium text-slate-700">İzin türü
          <select aria-label="İzin türü" value={leaveType} onChange={(event) => setLeaveType(event.target.value as LeaveType)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">{leaveTypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
        </label> : null}
        {recordKind === 'PREFERENCE' ? <>
          <label className="text-sm font-medium text-slate-700">Vardiya tercihi
            <select aria-label="Vardiya tercihi" value={preferenceCode} onChange={(event) => setPreferenceCode(event.target.value as typeof preferenceCode)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="DAY">Gündüz</option><option value="NIGHT">Gece</option><option value="WEEKEND">Hafta sonu</option></select>
          </label>
          <label className="text-sm font-medium text-slate-700">Tercih ağırlığı (1–5)
            <select aria-label="Tercih ağırlığı (1–5)" value={weight} onChange={(event) => setWeight(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">{[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}</select>
          </label>
        </> : null}
        <label className="text-sm font-medium text-slate-700">Başlangıç tarihi
          <input ref={startDateInputRef} aria-label="Başlangıç tarihi" required type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 px-3" />
        </label>
        <label className="text-sm font-medium text-slate-700">Bitiş tarihi
          <input aria-label="Bitiş tarihi" required type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 px-3" />
        </label>
        <div className="flex items-end"><button type="submit" disabled={saving} className="min-h-11 w-full rounded-xl bg-teal-800 px-5 font-semibold text-white disabled:opacity-60">{saving ? 'Kaydediliyor…' : 'Kaydı ekle'}</button></div>
      </>}
      </form>
      </section>
    </div> : !canManage ? <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">Salt okunur görünüm. İzin veya uygunluk kaydı eklemek ve izinleri karara bağlamak için birim yöneticisine başvurun.</p> : null}

    {leaveRows.length === 0 && availabilityRows.length === 0 ? <EmptyState title="Bu ay için kayıt yok" description="İzin, uygun olunmayan gün veya vardiya tercihi eklendiğinde takvimde görünür." /> : <div className="grid gap-6 lg:grid-cols-2">
      <section aria-labelledby="leave-list-title" className="space-y-3"><h2 id="leave-list-title" className="text-lg font-semibold text-slate-950">İzin talepleri</h2>{leaveRows.map((leave) => <article key={leave.id} className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-900">{leave.employee.fullName} · {leaveTypeLabel(leave.leaveType)}</h3><p className="mt-1 text-sm text-slate-600">{localDate(leave.startsAt)} – {localDate(new Date(new Date(leave.endsAt).getTime() - 1).toISOString())}</p></div>{leave.status === 'REQUESTED' ? <FeedbackState kind="pending" message={leaveStatusLabel(leave.status)} compact /> : <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${leave.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{leaveStatusLabel(leave.status)}</span>}</div>
        {canManage && leave.status === 'REQUESTED' ? <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => void decideLeave(leave, 'APPROVED')} disabled={pendingId === leave.id} className="min-h-10 rounded-lg bg-teal-800 px-4 text-sm font-semibold text-white">İzni onayla</button><button type="button" onClick={() => void decideLeave(leave, 'REJECTED')} disabled={pendingId === leave.id} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-800">Reddet</button></div> : null}</article>)}</section>
      <section aria-labelledby="availability-list-title" className="space-y-3"><h2 id="availability-list-title" className="text-lg font-semibold text-slate-950">Uygunluk kayıtları</h2>{availabilityRows.map((record) => <article key={record.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"><div><h3 className="font-semibold text-slate-900">{record.employee.fullName} · {record.kind === 'UNAVAILABLE' ? 'Nöbet tutamaz' : `${record.preferenceCode} tercihi (${record.weight}/5)`}</h3><p className="mt-1 text-sm text-slate-600">{localDate(record.startsAt)} – {localDate(new Date(new Date(record.endsAt).getTime() - 1).toISOString())}</p></div>{canManage ? <button type="button" onClick={() => void removeAvailability(record)} disabled={pendingId === record.id} className="min-h-10 rounded-lg border border-rose-300 px-3 text-sm font-semibold text-rose-800">Kaydı kaldır</button> : null}</article>)}</section>
    </div>}
  </section>;
}
