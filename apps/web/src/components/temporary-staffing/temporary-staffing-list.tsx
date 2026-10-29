'use client';

import { useCallback, useEffect, useState } from 'react';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import { ExternalPersonRecord, TemporaryPeopleResponse, TemporaryStaffingReason, TemporaryStaffingRequestRecord, formatTemporaryPeriod, localDateTimeToIso, temporaryReasonLabel, temporarySafetyWarning, temporaryStatusLabel } from './temporary-staffing-types';

const reasons: Array<{ value: TemporaryStaffingReason; label: string }> = [
  { value: 'EMERGENCY_COVER', label: 'Acil destek' },
  { value: 'SURGE_COVER', label: 'Yoğunluk desteği' },
  { value: 'OTHER', label: 'Diğer' },
];

function safeError(error: unknown): string {
  if (!(error instanceof ApiProblemError)) return 'İşlem tamamlanamadı. Bağlantınızı kontrol edip yeniden deneyin.';
  if (error.code === 'TEMPORARY_PERIOD_INVALID') return 'Başlangıç ve bitişi kontrol edin; bitiş daha sonra ve aralık en fazla 93 gün olmalı.';
  if (error.code === 'TEMPORARY_REQUEST_TRANSITION_INVALID') return 'Bu talep artık doğrulanamaz veya iptal edilemez.';
  if (error.code === 'EXTERNAL_PERSON_NOT_FOUND') return 'Geçici personel kaydı bu birimde bulunamadı.';
  return 'İşlem tamamlanamadı. Bilgileri kontrol edip yeniden deneyin.';
}

interface RequestFormValues {
  sourceUnitLabel: string;
  startsAt: string;
  endsAt: string;
  reason: TemporaryStaffingReason;
}

function requestPayload(values: RequestFormValues, timeZone: string) {
  const startsAt = localDateTimeToIso(values.startsAt, timeZone);
  const endsAt = localDateTimeToIso(values.endsAt, timeZone);
  if (!startsAt || !endsAt || new Date(endsAt) <= new Date(startsAt)) return undefined;
  return { sourceUnitLabel: values.sourceUnitLabel, startsAt, endsAt, reason: values.reason };
}

function RequestFields({ values, onChange, timeZone }: {
  values: RequestFormValues;
  onChange(values: RequestFormValues): void;
  timeZone: string;
}) {
  return <div className="grid gap-3 sm:grid-cols-2">
    <label className="text-sm font-medium text-slate-700 sm:col-span-2">Kaynak birim etiketi<input required minLength={2} maxLength={120} value={values.sourceUnitLabel} onChange={(event) => onChange({ ...values, sourceUnitLabel: event.target.value })} placeholder="Örn. Yoğun Bakım B" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
    <label className="text-sm font-medium text-slate-700">Başlangıç ({timeZone})<input required type="datetime-local" value={values.startsAt} onChange={(event) => onChange({ ...values, startsAt: event.target.value })} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
    <label className="text-sm font-medium text-slate-700">Bitiş ({timeZone})<input required type="datetime-local" value={values.endsAt} onChange={(event) => onChange({ ...values, endsAt: event.target.value })} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
    <label className="text-sm font-medium text-slate-700 sm:col-span-2">Neden<select value={values.reason} onChange={(event) => onChange({ ...values, reason: event.target.value as TemporaryStaffingReason })} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">{reasons.map((reason) => <option key={reason.value} value={reason.value}>{reason.label}</option>)}</select></label>
  </div>;
}

const emptyRequest = (): RequestFormValues => ({ sourceUnitLabel: '', startsAt: '', endsAt: '', reason: 'EMERGENCY_COVER' });

export function TemporaryStaffingList({ workspaceId, timeZone, canManage }: { workspaceId: string; timeZone: string; canManage: boolean }) {
  const [people, setPeople] = useState<ExternalPersonRecord[]>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiProblemError>();
  const [mutationError, setMutationError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [newRequest, setNewRequest] = useState<RequestFormValues>(emptyRequest());
  const [requestForPerson, setRequestForPerson] = useState<string>();
  const [requestValues, setRequestValues] = useState<RequestFormValues>(emptyRequest());

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void webApi<TemporaryPeopleResponse>(`/workspaces/${workspaceId}/temporary-staffing/people`, { signal: controller.signal })
      .then((response) => { if (!controller.signal.aborted) setPeople(response.items); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE')); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, attempt]);

  async function post(path: string, body?: unknown) {
    return webApi(path, {
      method: 'POST',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  }

  async function createPerson(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMutationError(undefined);
    const period = requestPayload(newRequest, timeZone);
    if (!period || displayName.trim().length < 2) { setMutationError('Adı ve birim saat dilimine göre geçerli tarih aralığını kontrol edin.'); return; }
    setSaving(true);
    try {
      await post(`/workspaces/${workspaceId}/temporary-staffing/people`, { displayName: displayName.trim(), ...period });
      setDisplayName(''); setNewRequest(emptyRequest()); reload();
    } catch (cause) { setMutationError(safeError(cause)); }
    finally { setSaving(false); }
  }

  async function createRequest(event: React.FormEvent<HTMLFormElement>, personId: string) {
    event.preventDefault(); setMutationError(undefined);
    const period = requestPayload(requestValues, timeZone);
    if (!period) { setMutationError('Kaynak birim etiketini ve geçerli tarih aralığını kontrol edin.'); return; }
    setSaving(true);
    try {
      await post(`/workspaces/${workspaceId}/temporary-staffing/people/${personId}/requests`, period);
      setRequestForPerson(undefined); setRequestValues(emptyRequest()); reload();
    } catch (cause) { setMutationError(safeError(cause)); }
    finally { setSaving(false); }
  }

  async function transition(request: TemporaryStaffingRequestRecord, action: 'confirm' | 'cancel') {
    setSaving(true); setMutationError(undefined);
    try {
      await post(`/workspaces/${workspaceId}/temporary-staffing/requests/${request.id}/${action}`);
      reload();
    } catch (cause) { setMutationError(safeError(cause)); }
    finally { setSaving(false); }
  }

  if (loading && !people) return <LoadingState label="Geçici personel kayıtları yükleniyor" />;
  if (error && !people) return <ErrorState message="Geçici personel listesi alınamadı. Bağlantınızı kontrol edip yeniden deneyin." correlationId={error.correlationId} onRetry={reload} />;

  return <section className="space-y-6">
    <header><p className="text-sm font-semibold text-amber-800">AYRI VE SINIRLI KAYIT</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Geçici personel</h1><p className="mt-2 max-w-3xl text-slate-600">Bu kayıtlar birimin kendi personelinden ayrı tutulur. Kaynak birimin personel listesi, izinleri veya çizelgesi görüntülenmez.</p></header>
    <aside role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><strong>Doğrulama sınırı:</strong> Kaynak birim adı yalnızca girdiğiniz etikettir. Manuel doğrulama kaynak birim onayı, yetkinlik, dinlenme süresi veya başka birimin çizelgesiyle çakışma kontrolü yapmaz.</aside>
    {error && people ? <ErrorState message="Liste yenilenemedi; son yüklenen kayıtlar gösteriliyor." correlationId={error.correlationId} onRetry={reload} /> : null}
    {mutationError ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{mutationError}</p> : null}
    {!canManage ? <p className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">Salt okunur görünüm. Geçici personel talebi oluşturma, doğrulama ve iptal yetkiniz yok.</p> : null}

    {canManage ? <form onSubmit={(event) => void createPerson(event)} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
      <div><h2 className="text-lg font-semibold text-slate-950">Geçici personel kaydı oluştur</h2><p className="mt-1 text-sm text-slate-600">Yalnızca bu çalışma alanında kullanılacak asgari kişi bilgisini girin.</p></div>
      <label className="block max-w-xl text-sm font-medium text-slate-700">Ad soyad<input required minLength={2} maxLength={120} value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
      <RequestFields values={newRequest} onChange={setNewRequest} timeZone={timeZone} />
      <button type="submit" disabled={saving} className="min-h-10 rounded-lg bg-amber-800 px-4 font-semibold text-white disabled:opacity-50">{saving ? 'Kaydediliyor…' : 'Geçici personel ve talep ekle'}</button>
    </form> : null}

    {!people?.length ? <EmptyState title="Geçici personel kaydı yok" description="Acil destek için birim içinde ayrı ve uyarılı bir geçici personel talebi oluşturabilirsiniz." /> : <ul className="space-y-4">{people.map((person) => <li key={person.id} className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Geçici personel · ana birim personelinden ayrı</p><h2 className="mt-1 text-lg font-semibold text-slate-950">{person.displayName}</h2></div>{canManage ? <button type="button" disabled={saving} onClick={() => { setRequestForPerson(requestForPerson === person.id ? undefined : person.id); setRequestValues(emptyRequest()); }} className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-medium">Bu kişi için yeni dönem</button> : null}</div>
      {requestForPerson === person.id && canManage ? <form onSubmit={(event) => void createRequest(event, person.id)} className="mt-4 space-y-3 rounded-xl bg-slate-50 p-4"><h3 className="font-medium">Yeni geçici çalışma talebi</h3><RequestFields values={requestValues} onChange={setRequestValues} timeZone={timeZone} /><button type="submit" disabled={saving} className="min-h-9 rounded-lg bg-amber-800 px-3 text-sm font-semibold text-white">Talep ekle</button></form> : null}
      <ul className="mt-4 divide-y divide-slate-100">{person.requests.map((request) => <li key={request.id} className="py-4 first:pt-0 last:pb-0">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-medium text-slate-900">{request.sourceUnitLabel} · {temporaryReasonLabel(request.reason)}</p><p className="mt-1 text-sm text-slate-600">{formatTemporaryPeriod(request.startsAt, request.endsAt, timeZone)} · {timeZone}</p></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${request.status === 'UNVERIFIED_EXTERNAL' ? 'bg-amber-100 text-amber-950' : request.status === 'MANUALLY_CONFIRMED' ? 'bg-sky-100 text-sky-950' : 'bg-slate-100 text-slate-700'}`}>{temporaryStatusLabel(request.status)}</span></div>
        <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{temporarySafetyWarning(request.status)}</p>
        {canManage && request.status !== 'CANCELLED' ? <div className="mt-3 flex flex-wrap gap-2">{request.status === 'UNVERIFIED_EXTERNAL' ? <button type="button" disabled={saving} onClick={() => void transition(request, 'confirm')} className="min-h-9 rounded-lg bg-slate-900 px-3 text-sm font-medium text-white">Birim içinde manuel doğrula</button> : null}<button type="button" disabled={saving} onClick={() => void transition(request, 'cancel')} className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-800">Talebi iptal et</button></div> : null}
      </li>)}</ul>
    </li>)}</ul>}
    <p className="text-xs text-slate-500">Geçici personel bu aşamada solver, nöbet ataması veya dışa aktarılan çizelgeye eklenmez.</p>
  </section>;
}
