'use client';

import { useEffect, useMemo, useState } from 'react';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';
import { revisionStatusLabel, ScheduleCalendarSchedule } from './schedule-calendar-types';
import { RevisionChangeSummary, revisionChangeSummary } from './revision-history-presenters';

type Role = 'OWNER' | 'SCHEDULER' | 'VIEWER';
type Revision = {
  id: string; scheduleId: string; revisionNumber: number; parentRevisionId: string | null;
  status: 'DRAFT' | 'GENERATING' | 'READY' | 'PUBLISHED' | 'ARCHIVED'; version: number;
  startDate: string; endDate: string; rulesetVersionId: string | null;
  createdBy: string | null; updatedBy: string | null; createdAt: string; updatedAt: string; publishedAt: string | null;
  snapshotHash: string | null; generationJobId: string | null; changeSummary: RevisionChangeSummary;
};
type RevisionPage = { items: Revision[]; pagination: { page: number; pageSize: number; totalItems: number; totalPages: number } };
type RevisionComparison = {
  baseRevision: Revision; targetRevision: Revision;
  shifts: {
    added: Array<{ shiftId: string }>;
    removed: Array<{ shiftId: string }>;
    changed: Array<{ shiftId: string; fields: string[] }>;
  };
  assignments: {
    added: Array<{ shiftId: string; employeeId: string; source: string }>;
    removed: Array<{ shiftId: string; employeeId: string; source: string }>;
    changed: Array<{ shiftId: string; employeeId: string; fromSource: string; toSource: string }>;
  };
  summary: RevisionChangeSummary;
};

export function ScheduleRevisionHistory({
  workspaceId, role, schedules, unverifiedExternalScheduleIds, onExportRevision, exportingRevisionKey, onChanged,
}: {
  workspaceId: string;
  role: Role;
  schedules: ScheduleCalendarSchedule[];
  unverifiedExternalScheduleIds: string[];
  onExportRevision(format: 'pdf' | 'xlsx', revisionId: string, scheduleId: string): void;
  exportingRevisionKey: string;
  onChanged(): void;
}) {
  const [scheduleId, setScheduleId] = useState(schedules[0]?.scheduleId ?? '');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState<RevisionPage>();
  const [baseRevisionId, setBaseRevisionId] = useState('');
  const [targetRevisionId, setTargetRevisionId] = useState('');
  const [comparison, setComparison] = useState<RevisionComparison>();
  const [loading, setLoading] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const canEdit = role === 'OWNER' || role === 'SCHEDULER';
  const selectedSchedule = schedules.find((schedule) => schedule.scheduleId === scheduleId);
  const latestPublished = useMemo(() => history?.items.find(({ status }) => status === 'PUBLISHED'), [history]);
  const unverifiedExternal = unverifiedExternalScheduleIds.includes(scheduleId);

  useEffect(() => {
    if (schedules.some((schedule) => schedule.scheduleId === scheduleId)) return;
    setScheduleId(schedules[0]?.scheduleId ?? '');
  }, [schedules, scheduleId]);

  useEffect(() => {
    if (!scheduleId) { setHistory(undefined); setComparison(undefined); return; }
    const controller = new AbortController();
    setLoading(true); setError(''); setComparison(undefined);
    void webApi<RevisionPage>(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions?page=${page}&pageSize=100`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setHistory(result);
        setTargetRevisionId(result.items[0]?.id ?? '');
        const published = result.items.find((revision) => revision.status === 'PUBLISHED');
        const comparisonBase = result.items.find((revision) => revision.id !== result.items[0]?.id && revision.status === 'PUBLISHED')
          ?? result.items.find((revision) => revision.id !== result.items[0]?.id);
        setBaseRevisionId(comparisonBase?.id ?? published?.id ?? '');
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof ApiProblemError ? 'Revizyon geçmişi yüklenemedi.' : 'Revizyon geçmişine şu anda ulaşılamıyor.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, scheduleId, page, attempt]);

  async function compare() {
    if (!scheduleId || !baseRevisionId || !targetRevisionId || baseRevisionId === targetRevisionId || comparing) return;
    setComparing(true); setError(''); setNotice('');
    try {
      const result = await webApi<RevisionComparison>(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/compare?baseRevisionId=${encodeURIComponent(baseRevisionId)}&targetRevisionId=${encodeURIComponent(targetRevisionId)}`);
      setComparison(result);
    } catch {
      setComparison(undefined); setError('Revizyonlar karşılaştırılamadı; kayıtlar değiştirilmedi.');
    } finally { setComparing(false); }
  }

  async function copyPublished() {
    if (!scheduleId || !latestPublished || !canEdit || copying || unverifiedExternal) return;
    setCopying(true); setError(''); setNotice('');
    try {
      await webApi(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceRevisionId: latestPublished.id, expectedVersion: latestPublished.version }),
      });
      setNotice('Yayımlanmış revizyon korundu; yeni taslak oluşturuldu.');
      setPage(1); setAttempt((value) => value + 1); onChanged();
    } catch (cause) {
      setError(cause instanceof ApiProblemError && cause.status === 409
        ? 'Yayımlanmış revizyon değişti. Güncel geçmişi yükleyip yeniden deneyin.'
        : 'Yeni taslak oluşturulamadı.');
    } finally { setCopying(false); }
  }

  if (!schedules.length) return null;
  return <section aria-label="Revizyon geçmişi" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><h2 className="text-lg font-semibold text-slate-950">Taslaklar ve revizyon geçmişi</h2><p className="mt-1 text-sm text-slate-600">Yayımlanmış çizelgeler geçmişte korunur. İki revizyonu karşılaştırabilir veya yayından yeni taslak oluşturabilirsiniz.</p></div>
      {schedules.length > 1 ? <label className="text-sm font-medium text-slate-700">Çizelge<select aria-label="Geçmişi görüntülenecek çizelge" value={scheduleId} onChange={(event) => { setScheduleId(event.target.value); setPage(1); setNotice(''); }} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">{schedules.map((schedule) => <option key={schedule.scheduleId} value={schedule.scheduleId}>{schedule.departmentName} · {schedule.scheduleName}</option>)}</select></label> : selectedSchedule ? <p className="text-sm font-medium text-slate-700">{selectedSchedule.departmentName} · {selectedSchedule.scheduleName}</p> : null}
    </header>

    {unverifiedExternal ? <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-amber-950">Bu çizelgede başka birimden doğrulanmamış geçici personel uyarısı var. Kaynak birim bilgileri bu geçmişte gösterilmez; yayından taslak kopyalama güvenlik için devre dışı.</p> : null}
    {loading ? <p role="status" className="text-sm text-slate-600">Revizyon geçmişi yükleniyor…</p> : null}
    {!loading && history?.items.length === 0 ? <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Bu çizelge için revizyon bulunamadı.</p> : null}
    {history?.items.length ? <>
      <ol className="grid gap-3 xl:grid-cols-2" aria-label="Çizelge revizyonları">{history.items.map((revision) => <li key={revision.id} className="min-w-0 rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-slate-950">Revizyon {revision.revisionNumber}</h3><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-800">{revisionStatusLabel(revision.status)}</span></div>
        <p className="mt-1 text-sm text-slate-700">{revision.startDate.slice(0, 10)} – {revision.endDate.slice(0, 10)} · sürüm {revision.version}</p>
        <p className="mt-1 text-sm text-slate-700">{revisionChangeSummary(revision.changeSummary)}</p>
        {canExport(role) ? <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={Boolean(exportingRevisionKey)} onClick={() => onExportRevision('pdf', revision.id, revision.scheduleId)} className="min-h-10 rounded-lg border border-teal-800 px-3 text-sm font-semibold text-teal-900 disabled:cursor-wait disabled:opacity-60">{exportingRevisionKey === `pdf:${revision.id}` ? 'PDF hazırlanıyor…' : `Revizyon ${revision.revisionNumber} PDF indir`}</button>
          <button type="button" disabled={Boolean(exportingRevisionKey)} onClick={() => onExportRevision('xlsx', revision.id, revision.scheduleId)} className="min-h-10 rounded-lg border border-teal-800 px-3 text-sm font-semibold text-teal-900 disabled:cursor-wait disabled:opacity-60">{exportingRevisionKey === `xlsx:${revision.id}` ? 'Excel hazırlanıyor…' : `Revizyon ${revision.revisionNumber} Excel indir`}</button>
        </div> : null}
        <dl className="mt-2 grid gap-1 text-xs text-slate-600 sm:grid-cols-2">
          <div><dt className="inline font-semibold">Oluşturma: </dt><dd className="inline">{formatDate(revision.createdAt)} · kullanıcı {shortId(revision.createdBy)}</dd></div>
          <div><dt className="inline font-semibold">Son güncelleme: </dt><dd className="inline">{formatDate(revision.updatedAt)} · kullanıcı {shortId(revision.updatedBy)}</dd></div>
          <div><dt className="inline font-semibold">Kural sürümü: </dt><dd className="inline">{shortId(revision.rulesetVersionId)}</dd></div>
          <div><dt className="inline font-semibold">Solver işi: </dt><dd className="inline">{shortId(revision.generationJobId)}</dd></div>
          <div className="sm:col-span-2"><dt className="inline font-semibold">Snapshot özeti: </dt><dd className="inline break-all">{revision.snapshotHash ? `${revision.snapshotHash.slice(0, 20)}…` : 'Henüz oluşturulmadı'}</dd></div>
          {revision.publishedAt ? <div><dt className="inline font-semibold">Yayımlanma: </dt><dd className="inline">{formatDate(revision.publishedAt)}</dd></div> : null}
        </dl>
      </li>)}</ol>

      <div className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="text-sm font-medium text-slate-700">Temel revizyon<select aria-label="Temel revizyon" value={baseRevisionId} onChange={(event) => { setBaseRevisionId(event.target.value); setComparison(undefined); }} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">{history.items.map((revision) => <option key={revision.id} value={revision.id}>Revizyon {revision.revisionNumber} · {revisionStatusLabel(revision.status)}</option>)}</select></label>
        <label className="text-sm font-medium text-slate-700">Karşılaştırılacak revizyon<select aria-label="Karşılaştırılacak revizyon" value={targetRevisionId} onChange={(event) => { setTargetRevisionId(event.target.value); setComparison(undefined); }} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">{history.items.map((revision) => <option key={revision.id} value={revision.id}>Revizyon {revision.revisionNumber} · {revisionStatusLabel(revision.status)}</option>)}</select></label>
        <button type="button" disabled={comparing || !baseRevisionId || !targetRevisionId || baseRevisionId === targetRevisionId} onClick={() => void compare()} className="min-h-11 rounded-lg bg-slate-800 px-4 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{comparing ? 'Karşılaştırılıyor…' : 'Revizyonları karşılaştır'}</button>
      </div>
      {comparison ? <div role="region" aria-label="Revizyon karşılaştırma sonucu" className="rounded-xl border border-teal-200 bg-teal-50 p-4">
        <h3 className="font-semibold text-teal-950">Revizyon {comparison.baseRevision.revisionNumber} → Revizyon {comparison.targetRevision.revisionNumber}</h3>
        <p role="status" className="mt-1 text-sm font-medium text-teal-950">{revisionChangeSummary(comparison.summary)}</p>
        {comparison.shifts.changed.length ? <p className="mt-2 text-sm text-teal-900">{comparison.shifts.changed.length} vardiyada değişen alanlar: {unique(comparison.shifts.changed.flatMap(({ fields }) => fields.map(fieldLabel))).join(', ')}.</p> : null}
        {comparison.summary.changedAssignments ? <p className="mt-1 text-sm text-teal-900">Atama kaynağı değişen kayıtlar: {comparison.summary.changedAssignments}.</p> : null}
      </div> : null}
      <footer className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 disabled:opacity-50">Daha yeni</button><button type="button" disabled={page >= (history.pagination.totalPages || 1) || loading} onClick={() => setPage((value) => value + 1)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 disabled:opacity-50">Daha eski</button></div>
        {canEdit && latestPublished ? <button type="button" disabled={copying || unverifiedExternal} onClick={() => void copyPublished()} className="min-h-10 rounded-lg bg-teal-800 px-4 text-sm font-semibold text-white disabled:opacity-50">{copying ? 'Taslak oluşturuluyor…' : 'Son yayından yeni taslak oluştur'}</button> : null}
      </footer>
    </> : null}
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm font-medium text-rose-900">{error} <button type="button" onClick={() => setAttempt((value) => value + 1)} className="underline">Yeniden dene</button></p> : null}
    {notice ? <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-900">{notice}</p> : null}
  </section>;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function shortId(value: string | null): string {
  return value ? value.slice(0, 8) : '—';
}

function fieldLabel(field: string): string {
  const labels: Record<string, string> = {
    shiftTypeId: 'vardiya türü', startsAt: 'başlangıç saati', endsAt: 'bitiş saati',
    requiredCount: 'gerekli personel sayısı', requiredSkillCode: 'gerekli yetkinlik',
  };
  return labels[field] ?? 'vardiya bilgisi';
}

function unique(values: string[]): string[] { return [...new Set(values)]; }
function canExport(role: Role): boolean { return role === 'OWNER' || role === 'SCHEDULER'; }
