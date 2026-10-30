'use client';

import { useEffect, useMemo, useState } from 'react';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';
import { ScheduleCalendarItem, ScheduleCalendarPersonnel } from './schedule-calendar-types';
import { assignmentCommandForDrop, assignmentPreviewLabel, AssignmentDropCommand } from './schedule-assignment-interaction';

type Role = 'OWNER' | 'SCHEDULER' | 'VIEWER';
type Preview = AssignmentDropCommand & { sourceShiftId: string | null; employeeName: string; label: string };

export function ScheduleAssignmentEditor({
  workspaceId, role, items, personnel, onChanged, onPreviewChange,
  dropIntent,
}: {
  workspaceId: string;
  role: Role;
  items: ScheduleCalendarItem[];
  personnel: ScheduleCalendarPersonnel[];
  onChanged(): void;
  onPreviewChange?(shiftId: string | null, label?: string): void;
  dropIntent?: { shiftId: string; employeeId: string; sourceShiftId: string | null } | null;
}) {
  const [shiftId, setShiftId] = useState(items.find((item) => item.revisionStatus === 'DRAFT' || item.revisionStatus === 'READY')?.shiftId ?? items[0]?.shiftId ?? '');
  const [employeeId, setEmployeeId] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [clearAllPreview, setClearAllPreview] = useState(false);
  const [clearShiftsPreview, setClearShiftsPreview] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canEdit = role === 'OWNER' || role === 'SCHEDULER';
  const employees = useMemo(() => {
    const byId = new Map(personnel.map((person) => [person.id, person]));
    for (const item of items) for (const assignment of item.assignments) {
      if (!byId.has(assignment.employeeId)) byId.set(assignment.employeeId, { id: assignment.employeeId, fullName: assignment.fullName, active: true });
    }
    return [...byId.values()].filter(({ active }) => active);
  }, [items, personnel]);
  const selectedShift = items.find((item) => item.shiftId === shiftId) ?? items[0];
  const selectedRevisionHasExternalWarning = selectedShift
    ? items.some((item) => item.revisionId === selectedShift.revisionId && item.warningCodes.includes('UNVERIFIED_EXTERNAL'))
    : false;
  const selectedRevisionHasAssignments = selectedShift
    ? items.some((item) => item.revisionId === selectedShift.revisionId && item.assignments.length > 0)
    : false;
  const selectedRevisionHasShifts = selectedShift
    ? items.some((item) => item.revisionId === selectedShift.revisionId)
    : false;
  const locked = !selectedShift || selectedShift.revisionStatus === 'PUBLISHED' || selectedShift.revisionStatus === 'ARCHIVED'
    || selectedShift.revisionStatus === 'GENERATING' || selectedRevisionHasExternalWarning;

  useEffect(() => {
    if (items.some((item) => item.shiftId === shiftId)) return;
    setShiftId(items.find((item) => item.revisionStatus === 'DRAFT' || item.revisionStatus === 'READY')?.shiftId ?? items[0]?.shiftId ?? '');
    setPreview(undefined);
    setClearAllPreview(false);
    setClearShiftsPreview(false);
    onPreviewChange?.(null);
  }, [items, shiftId, onPreviewChange]);

  useEffect(() => {
    if (!dropIntent) return;
    const target = items.find((item) => item.shiftId === dropIntent.shiftId);
    const person = employees.find(({ id }) => id === dropIntent.employeeId);
    if (!target || !person || target.revisionStatus === 'PUBLISHED' || target.revisionStatus === 'GENERATING'
      || target.revisionStatus === 'ARCHIVED' || target.warningCodes.includes('UNVERIFIED_EXTERNAL')) return;
    setShiftId(target.shiftId); setEmployeeId(person.id);
    const command = assignmentCommandForDrop(target, person.id, dropIntent.sourceShiftId);
    setProposed(command, dropIntent.sourceShiftId, person.fullName, target);
    // The intent is an event from a drop. Replaying it on data refresh would reopen a stale preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropIntent]);

  function setProposed(command: AssignmentDropCommand, sourceShiftId: string | null, name: string, target: ScheduleCalendarItem) {
    const next = { ...command, sourceShiftId, employeeName: name, label: assignmentPreviewLabel(name, target, command) };
    setPreview(next); setClearAllPreview(false); setClearShiftsPreview(false); setError(''); setMessage(''); onPreviewChange?.(target.shiftId, next.label);
  }

  function proposeFromForm() {
    if (!selectedShift || !employeeId || locked) return;
    const current = selectedShift.assignments.find(({ employeeId: assigned }) => assigned === employeeId);
    if (current) {
      const command: AssignmentDropCommand = { operation: 'REMOVE', shiftId: selectedShift.shiftId, employeeId };
      setProposed(command, null, current.fullName, selectedShift);
      return;
    }
    const source = items.find((item) => item.assignments.some(({ employeeId: assigned }) => assigned === employeeId));
    if (source && source.shiftId !== selectedShift.shiftId && selectedShift.assignments.length) {
      const command = assignmentCommandForDrop(selectedShift, employeeId, source.shiftId);
      setProposed(command, source.shiftId, employees.find(({ id }) => id === employeeId)?.fullName ?? 'Personel', selectedShift);
      return;
    }
    if (selectedShift.assignments.length >= selectedShift.requiredCount) {
      const command: AssignmentDropCommand = { operation: 'REPLACE', shiftId: selectedShift.shiftId, employeeId: selectedShift.assignments[0].employeeId, replacementEmployeeId: employeeId };
      setProposed(command, null, employees.find(({ id }) => id === employeeId)?.fullName ?? 'Personel', selectedShift);
      return;
    }
    const command = assignmentCommandForDrop(selectedShift, employeeId, source?.shiftId ?? null);
    setProposed(command, source?.shiftId ?? null, employees.find(({ id }) => id === employeeId)?.fullName ?? 'Personel', selectedShift);
  }

  async function confirm() {
    if (!preview || !selectedShift || busy) return;
    if (selectedShift.warningCodes.includes('UNVERIFIED_EXTERNAL')) {
      setPreview(undefined); onPreviewChange?.(null); setError('Kaynak birimden doğrulanmamış görevlendirme içeren çizelge düzenlenemez.'); return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      await webApi(`/workspaces/${workspaceId}/schedules/${selectedShift.scheduleId}/revisions/${selectedShift.revisionId}/assignments`, {
          method: 'PATCH', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...preview, expectedVersion: selectedShift.revisionVersion, sourceShiftId: undefined, employeeName: undefined, label: undefined }),
        });
      setPreview(undefined); onPreviewChange?.(null); setMessage(selectedShift.revisionStatus === 'PUBLISHED' ? 'Yeni taslak oluşturuldu. Güncel revizyon yükleniyor.' : 'Değişiklik sunucu tarafından doğrulanıp kaydedildi.');
      onChanged();
    } catch (cause) {
      setPreview(undefined); onPreviewChange?.(null);
      setError(cause instanceof ApiProblemError && cause.status === 409
        ? cause.code === 'SCHEDULE_REVISION_VERSION_CONFLICT' || cause.code === 'SCHEDULE_REVISION_IMMUTABLE'
          ? 'Çizelge siz düzenlerken değişti. Güncel veriyi yükleyip yeniden deneyin.'
          : cause.code === 'EMPLOYEE_SHIFT_OVERLAP'
            ? 'Personelin başka bir vardiyasıyla çakışıyor. Çizelge değişmedi.'
            : cause.code === 'SCHEDULE_ASSIGNMENT_CAPACITY_EXCEEDED'
              ? 'Bu vardiyadaki tüm yerler dolu. Önce bir atamayı kaldırın.'
              : cause.code === 'SCHEDULE_SHIFT_QUALIFICATION_INVALID'
                ? 'Bu vardiya için gereken yetkinliğe sahip bir personel seçin.'
                : 'Bu atama çalışma kurallarına uymuyor. Çizelge değişmedi.'
        : cause instanceof ApiProblemError && cause.code === 'SCHEDULE_UNVERIFIED_EXTERNAL_EDIT_LOCKED'
          ? 'Doğrulanmamış dış görevlendirme nedeniyle bu revizyon düzenlenemiyor.'
          : 'Atama doğrulanamadı; çizelge değişmedi. Güncel veriyi yükleyip yeniden deneyin.');
    } finally { setBusy(false); }
  }

  async function confirmClearAll() {
    if (!clearAllPreview || !selectedShift || busy) return;
    if (locked) { setClearAllPreview(false); setError('Bu vardiya düzenlemeye kapalı.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      await webApi(`/workspaces/${workspaceId}/schedules/${selectedShift.scheduleId}/revisions/${selectedShift.revisionId}/assignments/clear`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: selectedShift.revisionVersion }),
      });
      setClearAllPreview(false); setClearShiftsPreview(false); setMessage('Çizelgedeki tüm personel atamaları temizlendi.'); onChanged();
    } catch (cause) {
      setClearAllPreview(false);
      setError(cause instanceof ApiProblemError && cause.status === 409
        ? cause.code === 'SCHEDULE_REVISION_VERSION_CONFLICT' || cause.code === 'SCHEDULE_REVISION_IMMUTABLE'
          ? 'Çizelge siz düzenlerken değişti. Güncel veriyi yükleyip yeniden deneyin.'
          : 'Atamalar temizlenemedi; çizelge değişmedi.'
        : 'Atamalar temizlenemedi; çizelge değişmedi. Güncel veriyi yükleyip yeniden deneyin.');
    } finally { setBusy(false); }
  }

  async function confirmClearShifts() {
    if (!clearShiftsPreview || !selectedShift || busy) return;
    if (locked) { setClearShiftsPreview(false); setError('Bu çizelge revizyonu düzenlemeye kapalı.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      await webApi(`/workspaces/${workspaceId}/schedules/${selectedShift.scheduleId}/revisions/${selectedShift.revisionId}/shifts/clear`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: selectedShift.revisionVersion }),
      });
      setClearShiftsPreview(false); setClearAllPreview(false); setPreview(undefined);
      setMessage('Çizelgedeki vardiyalar ve bu vardiyalara bağlı atamalar temizlendi. Günlük ihtiyaç kuralları korundu.'); onChanged();
    } catch (cause) {
      setClearShiftsPreview(false);
      setError(cause instanceof ApiProblemError
        ? cause.code === 'SCHEDULE_REVISION_VERSION_CONFLICT' || cause.code === 'SCHEDULE_REVISION_IMMUTABLE'
          ? 'Çizelge siz düzenlerken değişti veya yayımlanmış. Güncel veriyi yükleyip yeniden deneyin.'
          : cause.code === 'SCHEDULE_SHIFTS_EMPTY'
            ? 'Bu revizyonda temizlenecek vardiya kalmamış. Güncel veriyi yükleyin.'
            : `Vardiyalar temizlenemedi (${cause.code}); işlem geri alındı.${cause.correlationId ? ` Destek kodu: ${cause.correlationId}` : ''}`
        : 'Vardiyalar temizlenemedi; işlem geri alındı. Güncel veriyi yükleyip yeniden deneyin.');
    } finally { setBusy(false); }
  }

  async function forkPublished() {
    if (!selectedShift || selectedShift.revisionStatus !== 'PUBLISHED' || busy || selectedShift.warningCodes.includes('UNVERIFIED_EXTERNAL')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await webApi(`/workspaces/${workspaceId}/schedules/${selectedShift.scheduleId}/revisions`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceRevisionId: selectedShift.revisionId, expectedVersion: selectedShift.revisionVersion }),
      });
      setMessage('Yayımlanmış çizelge değiştirilmedi; yeni taslak oluşturuldu.'); onChanged();
    } catch (cause) {
      setError(cause instanceof ApiProblemError && cause.status === 409 ? 'Yayımlanmış revizyon değişti. Güncel veriyi yükleyip yeniden deneyin.' : 'Yeni taslak oluşturulamadı.');
    } finally { setBusy(false); }
  }

  if (!canEdit || !items.length) return null;
  const isPublished = selectedShift?.revisionStatus === 'PUBLISHED';
  return <section aria-label="Nöbet atama düzenleme" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
    <div><h2 className="text-lg font-semibold text-slate-950">Atamayı düzenle</h2><p className="mt-1 text-sm text-slate-600">Bir personeli vardiyaya sürükleyin veya aşağıdaki seçimleri kullanın. Değişiklik, sunucu doğrulayana kadar kaydedilmez.</p></div>
    {items.some((item) => item.warningCodes.includes('UNVERIFIED_EXTERNAL')) ? <p className="rounded-lg bg-amber-50 p-3 text-sm font-medium text-amber-950">Doğrulanmamış dış görevlendirme içeren revizyonda değişiklik kilitlidir.</p> : null}
    {isPublished ? <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700"><p>Yayımlanmış çizelge değiştirilemez; düzenleme yeni taslakta yapılır.</p><button type="button" disabled={busy || selectedShift?.warningCodes.includes('UNVERIFIED_EXTERNAL')} onClick={() => void forkPublished()} className="mt-3 min-h-10 rounded-lg bg-teal-800 px-4 font-semibold text-white disabled:opacity-50">{busy ? 'Taslak oluşturuluyor…' : 'Yeni taslak oluştur ve düzenle'}</button></div> : null}
    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <label className="text-sm font-medium text-slate-700">Vardiya<select aria-label="Düzenlenecek vardiya" value={selectedShift?.shiftId ?? ''} onChange={(event) => { setShiftId(event.target.value); setPreview(undefined); setClearAllPreview(false); setClearShiftsPreview(false); onPreviewChange?.(null); }} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">{items.map((item) => <option key={item.shiftId} value={item.shiftId}>{item.localDate} · {item.shiftTypeName} · {item.assignments.length}/{item.requiredCount}</option>)}</select></label>
      <label className="text-sm font-medium text-slate-700">Personel<select aria-label="Taşınacak personel" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Personel seçin</option>{employees.map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}</select></label>
      <button type="button" disabled={!employeeId || locked} onClick={proposeFromForm} className="min-h-11 rounded-lg border border-slate-400 px-4 font-semibold text-slate-800 disabled:cursor-not-allowed disabled:opacity-50">Önizlemeyi göster</button>
    </div>
    {selectedShift?.assignments.length ? <fieldset className="rounded-lg border border-slate-200 p-3" disabled={busy || locked}>
      <legend className="px-1 text-sm font-semibold text-slate-800">Bu vardiyadaki atamalar</legend>
      <ul className="space-y-2">{selectedShift.assignments.map((assignment) => <li key={assignment.employeeId} className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-slate-700">{assignment.fullName}</span>
        <button type="button" aria-label={`${assignment.fullName} atamasını temizle`} onClick={() => {
          setEmployeeId(assignment.employeeId);
          setProposed({ operation: 'REMOVE', shiftId: selectedShift.shiftId, employeeId: assignment.employeeId }, null, assignment.fullName, selectedShift);
        }} className="min-h-9 rounded-lg border border-rose-300 px-3 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50">Atamayı temizle</button>
      </li>)}</ul>
    </fieldset> : null}
    {selectedRevisionHasAssignments || selectedRevisionHasShifts ? <div className="flex flex-wrap gap-2">
      {selectedRevisionHasAssignments ? <button type="button" disabled={busy || locked} onClick={() => { setPreview(undefined); setClearShiftsPreview(false); setClearAllPreview(true); setError(''); setMessage(''); onPreviewChange?.(null); }} className="min-h-10 rounded-lg border border-rose-300 px-4 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50">Atamaları temizle</button> : null}
      {selectedRevisionHasShifts ? <button type="button" disabled={busy || locked} onClick={() => { setPreview(undefined); setClearAllPreview(false); setClearShiftsPreview(true); setError(''); setMessage(''); onPreviewChange?.(null); }} className="min-h-10 rounded-lg border border-rose-500 px-4 text-sm font-semibold text-rose-900 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50">Vardiyaları temizle</button> : null}
    </div> : null}
    {clearAllPreview && selectedShift ? <div className="rounded-xl border border-rose-300 bg-rose-50 p-3" aria-live="polite"><p className="font-semibold text-rose-950">Bu çizelge revizyonundaki tüm personel atamaları kaldırılacak.</p><p className="mt-1 text-sm text-rose-900">Vardiyalar ve günlük ihtiyaç kuralları kalır; yalnızca personel atamaları temizlenir. İşlem tek seferde kaydedilir.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy || locked} onClick={() => void confirmClearAll()} className="min-h-10 rounded-lg bg-rose-800 px-4 font-semibold text-white disabled:opacity-50">{busy ? 'Temizleniyor…' : 'Atamaları temizle ve kaydet'}</button><button type="button" disabled={busy} onClick={() => setClearAllPreview(false)} className="min-h-10 rounded-lg border border-slate-400 px-4 font-semibold text-slate-800">Vazgeç</button></div></div> : null}
    {clearShiftsPreview && selectedShift ? <div className="rounded-xl border border-rose-400 bg-rose-50 p-3" aria-live="polite"><p className="font-semibold text-rose-950">Bu revizyondaki tüm vardiyalar ve bağlı personel atamaları kaldırılacak.</p><p className="mt-1 text-sm text-rose-900">Günlük ihtiyaç kuralları ve eski revizyonlar korunur. Yayımlanmış çizelgeler temizlenemez.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy || locked} onClick={() => void confirmClearShifts()} className="min-h-10 rounded-lg bg-rose-900 px-4 font-semibold text-white disabled:opacity-50">{busy ? 'Temizleniyor…' : 'Vardiyaları temizle ve kaydet'}</button><button type="button" disabled={busy} onClick={() => setClearShiftsPreview(false)} className="min-h-10 rounded-lg border border-slate-400 px-4 font-semibold text-slate-800">Vazgeç</button></div></div> : null}
    {preview ? <div className="rounded-xl border border-sky-300 bg-sky-50 p-3" aria-live="polite"><p className="font-semibold text-sky-950">Önizleme: {preview.label}</p><p className="mt-1 text-sm text-sky-900">Bu değişiklik henüz kaydedilmedi. Sunucu vardiya kurallarını ve güncel sürümü doğrulayacak.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void confirm()} className="min-h-10 rounded-lg bg-teal-800 px-4 font-semibold text-white disabled:opacity-50">{busy ? 'Doğrulanıyor…' : 'Değişikliği doğrula ve kaydet'}</button><button type="button" disabled={busy} onClick={() => { setPreview(undefined); onPreviewChange?.(null); }} className="min-h-10 rounded-lg border border-slate-400 px-4 font-semibold text-slate-800">Önizlemeyi geri al</button></div></div> : null}
    {error ? <div role="alert" className="rounded-lg bg-rose-50 p-3 text-sm font-medium text-rose-900">{error} <button type="button" onClick={onChanged} className="ml-1 underline">Güncel veriyi yükle</button></div> : null}
    {message ? <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-900">{message}</p> : null}
  </section>;
}

export function ScheduleAssignmentEmployeePool({ role, items, personnel }: {
  role: Role;
  items: ScheduleCalendarItem[];
  personnel: ScheduleCalendarPersonnel[];
}) {
  const canEdit = role === 'OWNER' || role === 'SCHEDULER';
  const hasEditableRevision = items.some((item) => (item.revisionStatus === 'DRAFT' || item.revisionStatus === 'READY')
    && !item.warningCodes.includes('UNVERIFIED_EXTERNAL'));
  if (!canEdit || !hasEditableRevision || personnel.length === 0) return null;
  return <section aria-label="Vardiyaya sürüklenecek personel" className="rounded-xl border border-slate-200 bg-white p-3">
    <p className="text-sm font-semibold text-slate-800">Atama için personel</p>
    <p className="mt-1 text-xs text-slate-600">Personeli bir taslak vardiya kartına sürükleyin; klavye ve dokunmatik kullanım için aşağıdaki seçim alanını kullanın.</p>
    <div className="mt-2 flex flex-wrap gap-2">{personnel.filter(({ active }) => active).map((person) => <span key={person.id} draggable onDragStart={(event) => {
      const payload = JSON.stringify({ employeeId: person.id, sourceShiftId: null });
      event.dataTransfer.setData('application/x-nobet-employee', payload); event.dataTransfer.setData('text/plain', payload); event.dataTransfer.effectAllowed = 'copyMove';
    }} className="grid min-h-10 cursor-grab place-items-center rounded-full border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 active:cursor-grabbing">{person.fullName}</span>)}</div>
  </section>;
}
