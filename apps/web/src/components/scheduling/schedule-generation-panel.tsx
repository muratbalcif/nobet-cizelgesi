'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';

interface DepartmentOption { id: string; name: string }
interface EmployeePage { items: Array<{ department: DepartmentOption | null }> }
interface CreatedSchedule { id: string; revisions: Array<{ id: string; version: number }> }
interface PreparedRevision { revisionId: string; version: number; shiftCount: number }
interface GenerationResult { status?: string; diagnostics?: Array<{ code?: string }>; independentValidation?: { valid?: boolean } }
interface GenerationJob { jobId: string; status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'; progress: number; errorCode?: string | null; result?: GenerationResult | null }

function problemMessage(error: unknown): string {
  if (!(error instanceof ApiProblemError)) return 'İşlem tamamlanamadı. Bağlantıyı kontrol edip yeniden deneyin.';
  if (['SCHEDULE_RULESET_REQUIRED', 'SOLVER_RULESET_VERSION_REQUIRED', 'SOLVER_RULESET_VERSION_INVALID', 'SOLVER_RULESET_CHECKSUM_INVALID'].includes(error.code)) return 'Önce Kural ayarları ekranından geçerli bir kural sürümü kaydedin.';
  if (error.code === 'SCHEDULE_SHIFT_NEEDS_REQUIRED') return 'Önce vardiya türlerini ve dönem için personel ihtiyaçlarını tanımlayın.';
  if (error.code === 'SOLVER_SHIFT_PROFESSION_AMBIGUOUS') return 'Aynı vardiya ihtiyacı için birden fazla meslek tanımlı. Vardiya ihtiyaçlarındaki meslek kurallarını düzeltin.';
  if (error.code.startsWith('SOLVER_SNAPSHOT_ENCRYPTION_KEY_') || error.code === 'INTERNAL_SERVER_ERROR') return 'Otomatik üretim sunucu ayarı eksik. API günlüğündeki destek koduyla sistem yöneticisine başvurun.';
  if (error.code === 'SCHEDULE_SHIFTS_ALREADY_PREPARED') return 'Bu taslak için vardiyalar zaten hazırlanmış. Yeni revizyon açıp yeniden deneyin.';
  if (error.code === 'SCHEDULE_GENERATION_IN_PROGRESS') return 'Bu dönemin çizelgesi zaten üretiliyor. İşlem tamamlanınca takvim güncellenecek.';
  if (error.status === 409) return 'Taslak başka bir işlemle değişti. Sayfayı yenileyip tekrar deneyin.';
  return `İşlem başarısız oldu (${error.code})${error.correlationId ? ` · Destek kodu: ${error.correlationId}` : ''}.`;
}

function monthDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function ScheduleGenerationPanel({ workspaceId, year, month, canGenerate, onGenerated }: {
  workspaceId: string; year: number; month: number; canGenerate: boolean; onGenerated: () => void;
}) {
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [departmentId, setDepartmentId] = useState('');
  const [scheduleName, setScheduleName] = useState('');
  const [loadingDepartments, setLoadingDepartments] = useState(true);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<GenerationJob>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [infeasible, setInfeasible] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingDepartments(true);
    void webApi<EmployeePage>(`/workspaces/${workspaceId}/employees?active=true&page=1&pageSize=100`, { signal: controller.signal })
      .then((page) => {
        const options = Array.from(new Map(
          page.items.flatMap(({ department }) => department ? [[department.id, department] as const] : []),
        ).values());
        setDepartments(options);
        setDepartmentId((current) => options.some(({ id }) => id === current) ? current : options[0]?.id ?? '');
      })
      .catch(() => { if (!controller.signal.aborted) setDepartments([]); })
      .finally(() => { if (!controller.signal.aborted) setLoadingDepartments(false); });
    return () => controller.abort();
  }, [workspaceId]);

  useEffect(() => {
    setScheduleName(`Nöbet çizelgesi ${String(month).padStart(2, '0')}/${year}`);
  }, [year, month]);

  async function createAndGenerate() {
    if (!departmentId || busy) return;
    setBusy(true); setError(''); setInfeasible(false); setMessage('Taslak ve vardiya ihtiyaçları hazırlanıyor…'); setJob(undefined);
    let scheduleId = '';
    try {
      const created = await webApi<CreatedSchedule>(`/workspaces/${workspaceId}/schedules`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ departmentId, name: scheduleName.trim(), startDate: monthDate(year, month, 1), endDate: monthDate(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate()) }),
      });
      scheduleId = created.id;
      const revision = created.revisions[0];
      if (!revision) throw new Error('SCHEDULE_REVISION_MISSING');
      const prepared = await webApi<PreparedRevision>(`/workspaces/${workspaceId}/schedules/${created.id}/revisions/${revision.id}/prepare-shifts`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedVersion: revision.version }),
      });
      const queued = await webApi<GenerationJob & { snapshotHash: string }>(`/workspaces/${workspaceId}/schedules/${created.id}/generate`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revisionId: revision.id, expectedVersion: prepared.version, idempotencyKey: crypto.randomUUID() }),
      });
      setJob(queued);
      setMessage(`${prepared.shiftCount} vardiya hazırlandı. Otomatik atama çalışıyor…`);
      const deadline = Date.now() + 300_000;
      let current: GenerationJob = queued;
      while (Date.now() < deadline && (current.status === 'QUEUED' || current.status === 'RUNNING')) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        current = await webApi<GenerationJob>(`/workspaces/${workspaceId}/generation-jobs/${queued.jobId}`);
        setJob(current);
      }
      if (current.status === 'COMPLETED' && ['OPTIMAL', 'FEASIBLE'].includes(current.result?.status ?? '') && current.result?.independentValidation?.valid === true) {
        await webApi(`/workspaces/${workspaceId}/schedules/${created.id}/revisions/${revision.id}/transitions`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ expectedVersion: prepared.version + 1, status: 'READY' }),
        });
        setMessage('Çizelge üretildi ve bağımsız kurallardan geçti. Taslak artık görüntülenebilir ve düzenlenebilir.');
        onGenerated();
      } else if (Date.now() >= deadline && (current.status === 'QUEUED' || current.status === 'RUNNING')) {
        setError('Üretim işi sürüyor ancak bu ekrandaki bekleme süresi doldu. Taslak ve iş durumu korunuyor; biraz sonra yenileyin.');
      } else {
        const reason = current.result?.diagnostics?.[0]?.code ?? current.errorCode ?? current.result?.status ?? current.status;
        const hasNoFeasibleAssignment = current.result?.status === 'INFEASIBLE';
        setInfeasible(hasNoFeasibleAssignment);
        setError(hasNoFeasibleAssignment
          ? 'Bu ayın vardiyalarını mevcut koşullarla dolduracak geçerli bir personel dağılımı bulunamadı.'
          : `Çizelge üretilemedi (${reason}). Tanımları kontrol edip yeniden deneyin.`);
      }
      onGenerated();
    } catch (cause) {
      setInfeasible(false);
      setError(problemMessage(cause));
      setMessage(scheduleId ? 'Taslak oluşturuldu; üretim adımını tekrar deneyebilir veya revizyon geçmişinden kontrol edebilirsiniz.' : '');
      onGenerated();
    } finally { setBusy(false); }
  }

  if (!canGenerate) return null;
  return <section aria-label="Otomatik nöbet oluşturma" className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50 p-4 sm:p-5">
    <div><h2 className="text-lg font-semibold text-slate-950">Otomatik nöbet oluştur</h2><p className="mt-1 text-sm text-slate-700">Seçili ayın vardiya ihtiyaçlarından taslak hazırlar, uygun personeli atar ve sonucu bağımsız kurallarla doğrular.</p></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(12rem,1fr)_minmax(14rem,1fr)_auto] xl:items-end">
      <label className="text-sm font-medium text-slate-700">Birim<select aria-label="Nöbet çizelgesi birimi" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} disabled={busy || loadingDepartments} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3">
        {!departments.length ? <option value="">Personel birimi bulunamadı</option> : null}
        {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
      </select></label>
      <label className="text-sm font-medium text-slate-700">Çizelge adı<input aria-label="Çizelge adı" value={scheduleName} onChange={(event) => setScheduleName(event.target.value)} disabled={busy} maxLength={100} className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3" /></label>
      <button type="button" onClick={() => void createAndGenerate()} disabled={busy || loadingDepartments || !departmentId || scheduleName.trim().length < 2} className="min-h-11 rounded-lg bg-teal-800 px-5 font-semibold text-white hover:bg-teal-900 disabled:cursor-wait disabled:opacity-60">{busy ? `Üretiliyor${job ? ` · %${job.progress}` : '…'}` : 'Taslağı hazırla ve üret'}</button>
    </div>
    {!loadingDepartments && !departments.length ? <p className="text-sm text-amber-900">Önce Personel ekranında birime bağlı aktif personel oluşturun.</p> : null}
    {message ? <p role="status" className="text-sm text-slate-700">{message}{job ? ` · İş ${job.status === 'QUEUED' ? 'kuyrukta' : job.status === 'RUNNING' ? 'çalışıyor' : job.status.toLocaleLowerCase('tr-TR')}` : ''}</p> : null}
    {error ? infeasible ? <div role="alert" className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <div>
        <p className="font-semibold">{error}</p>
        <p className="mt-1">Bu sonuç, tanımlı zorunlu koşulların hepsini aynı anda karşılayan bir çizelge üretilemediği anlamına gelir. Tek başına hangi koşulun engel olduğunu göstermez.</p>
      </div>
      <div>
        <p className="font-medium">Şu bilgileri sırayla kontrol edin:</p>
        <ul className="mt-1 list-inside list-disc space-y-1 text-amber-900">
          <li>Her vardiya ve gün için gereken kişi sayısı ile aktif personel sayısını, özellikle hafta sonlarını karşılaştırın.</li>
          <li>Gerekli meslek ve yetkinliklere sahip personel bulunduğunu doğrulayın.</li>
          <li>Onaylı izinleri, uygun olunmayan günleri ve sabit atamaları gözden geçirin.</li>
          <li>Minimum dinlenme, haftalık çalışma ve ardışık nöbet sınırlarının bu dönemle uyumlu olduğunu kontrol edin.</li>
        </ul>
      </div>
      <p className="text-amber-900">Zorunlu kurallar otomatik olarak gevşetilmez. Kural değerlerini yalnızca kurumunuzun onayladığı çalışma esaslarına göre değiştirin.</p>
      <nav aria-label="Çizelge üretimi için kontrol edilecek tanımlar" className="flex flex-wrap gap-2">
        <Link href="/app/personel" className="rounded-md border border-amber-400 bg-white px-3 py-2 font-medium text-amber-950 underline-offset-2 hover:underline">Personeli kontrol et</Link>
        <Link href="/app/vardiyalar" className="rounded-md border border-amber-400 bg-white px-3 py-2 font-medium text-amber-950 underline-offset-2 hover:underline">Vardiya ihtiyaçlarını kontrol et</Link>
        <Link href="/app/kurallar" className="rounded-md border border-amber-400 bg-white px-3 py-2 font-medium text-amber-950 underline-offset-2 hover:underline">Kural ayarlarını kontrol et</Link>
      </nav>
    </div> : <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}
  </section>;
}
