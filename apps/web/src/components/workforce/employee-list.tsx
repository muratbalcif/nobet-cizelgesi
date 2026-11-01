'use client';

import { useEffect, useMemo, useState } from 'react';
import { webApi } from '@/client/api';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import { ApiProblemError } from '@/shared/api/api-error';
import { useSession } from '@/components/auth/session-provider';
import { Employee, EmployeePage, professionLabels } from './employee-types';
import { EmployeeForm } from './employee-form';
import { EmployeeImport } from './employee-import';
import { displaySkillLabel } from '@/shared/skill-label';

const PAGE_SIZE = 10;

export function EmployeeList({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const { workspaces } = useSession();
  const generic = (workspaces.find(item => item.id === workspaceId)?.industryCode ?? 'HEALTHCARE') !== 'HEALTHCARE';
  const [result, setResult] = useState<EmployeePage>();
  const [error, setError] = useState<ApiProblemError>();
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [profession, setProfession] = useState('');
  const [jobCategoryId,setJobCategoryId]=useState('');
  const [categories,setCategories]=useState<Array<{id:string;code:string;displayName:string;active:boolean}>>([]);
  const [skillCode, setSkillCode] = useState('');
  const [active, setActive] = useState('true');
  const [filters, setFilters] = useState({ search: '', profession: '', jobCategoryId: '', skillCode: '', active: 'true' });
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<Employee>();
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirming, setConfirming] = useState<Employee>();
  const [busyId, setBusyId] = useState<string>();
  const [mutationError, setMutationError] = useState<string>();

  const query = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (filters.search.trim()) params.set('search', filters.search.trim());
    if (filters.profession && !generic) params.set('profession', filters.profession);
    if (filters.jobCategoryId && generic) params.set('jobCategoryId',filters.jobCategoryId);
    if (filters.skillCode.trim()) params.set('skillCode', filters.skillCode.trim());
    if (filters.active) params.set('active', filters.active);
    return params.toString();
  }, [filters, page, generic]);

  useEffect(() => {
    if(!generic) return;
    const controller=new AbortController();
    void webApi<Array<{id:string;code:string;displayName:string;active:boolean}>>(`/workspaces/${workspaceId}/job-categories`,{signal:controller.signal})
      .then(rows=>{if(!controller.signal.aborted)setCategories(rows.filter(x=>x.active));})
      .catch(()=>{});
    return ()=>controller.abort();
  },[workspaceId,generic,attempt]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void webApi<EmployeePage>(`/workspaces/${workspaceId}/employees?${query}`, { signal: controller.signal })
      .then((nextResult) => { if (!controller.signal.aborted) setResult(nextResult); })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, query, attempt]);

  function applyFilters() {
    setFilters({ search, profession, jobCategoryId, skillCode, active });
    setPage(1);
  }

  async function setEmployeeActive(employee: Employee, nextActive: boolean) {
    setBusyId(employee.id);
    setMutationError(undefined);
    try {
      await webApi<Employee>(`/workspaces/${workspaceId}/employees/${employee.id}/${nextActive ? 'activate' : 'deactivate'}`, { method: 'PATCH' });
      setConfirming(undefined);
      setAttempt((value) => value + 1);
    } catch {
      setMutationError('Personel durumu güncellenemedi. Lütfen tekrar deneyin.');
    } finally {
      setBusyId(undefined);
    }
  }

  if (loading && !result) return <LoadingState label="Personel listesi yükleniyor" />;
  if (error && !result) return <ErrorState message="Personel listesi alınamadı. Bağlantınızı kontrol edip yeniden deneyin." correlationId={error.correlationId} onRetry={() => setAttempt((value) => value + 1)} />;

  return <section className="space-y-6">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-sm font-semibold text-teal-800">BİRİM YÖNETİMİ</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Personel</h1><p className="mt-2 text-slate-600">Birim personelini, mesleklerini, yetkinliklerini ve çalıştıkları birimleri yönetin.</p></div>
      {canManage ? <div className="flex flex-col gap-2 sm:flex-row">{!generic ? <button type="button" onClick={() => { setImporting(true); setMutationError(undefined); }} className="min-h-11 rounded-xl border border-teal-800 px-5 font-semibold text-teal-900">Dosyadan aktar</button> : null}<button type="button" onClick={() => { setCreating(true); setMutationError(undefined); }} className="min-h-11 rounded-xl bg-teal-800 px-5 font-semibold text-white">Personel ekle</button></div> : null}
    </header>

    <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(event) => { event.preventDefault(); applyFilters(); }}>
      <label className="text-sm font-medium text-slate-700">Personel ara
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Ad veya soyad" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" />
      </label>
      {generic ? <label className="text-sm font-medium text-slate-700">Meslek
        <select aria-label="Meslek" value={jobCategoryId} onChange={e=>setJobCategoryId(e.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">
          <option value="">Tüm meslekler</option>
          {categories.map(item=><option key={item.id} value={item.id}>{item.displayName}</option>)}
        </select>
      </label> : <label className="text-sm font-medium text-slate-700">Meslek
        <select value={profession} onChange={e=>setProfession(e.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">
          <option value="">Tüm meslekler</option>
          {Object.entries(professionLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
      </label>}
      <label className="text-sm font-medium text-slate-700">Yetkinlik veya birim
        <input value={skillCode} onChange={(event) => setSkillCode(event.target.value)} placeholder="Örn. Yoğun bakım" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" />
      </label>
      <label className="text-sm font-medium text-slate-700">Durum
        <select value={active} onChange={(event) => setActive(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="true">Aktif</option><option value="false">Pasif</option><option value="">Tümü</option></select>
      </label>
      <button type="submit" className="min-h-10 self-end rounded-lg border border-teal-800 px-4 font-semibold text-teal-900">Filtreleri uygula</button>
    </form>

    {generic ? <p className="text-sm text-amber-900">Bu sektörde toplu personel aktarımı, görev kategorisi eşleştirmesi tamamlanana kadar kapalıdır. Personeli görev kategorisiyle tek tek ekleyebilirsiniz.</p> : null}
    {mutationError ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{mutationError}</p> : null}
    {error ? <ErrorState message="Personel listesi yenilenemedi." correlationId={error.correlationId} onRetry={() => setAttempt((value) => value + 1)} /> : null}

    {result?.total === 0 ? <EmptyState title="Personel bulunamadı" description="Arama veya filtre ölçütlerinizi değiştirin ya da birim için personel ekleyin." action={<button type="button" onClick={() => { setSearch(''); setProfession(''); setJobCategoryId(''); setSkillCode(''); setActive(''); setFilters({ search: '', profession: '', jobCategoryId: '', skillCode: '', active: '' }); setPage(1); }} className="min-h-10 rounded-lg bg-teal-800 px-4 font-semibold text-white">Filtreleri temizle</button>} /> : null}

    {result && result.total > 0 ? <>
      <div className="flex items-center justify-between text-sm text-slate-600"><p>{result.total.toLocaleString('tr-TR')} personel bulundu</p><p>Sayfa {result.page} / {Math.max(1, result.totalPages)}</p></div>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600"><tr><th scope="col" className="px-5 py-4">Ad soyad</th><th scope="col" className="px-5 py-4">Meslek</th><th scope="col" className="px-5 py-4">Yetkinlikler / çalıştığı birimler</th><th scope="col" title="FTE: tam zamanlı eşdeğer çalışma oranı" className="px-5 py-4">Çalışma oranı (FTE)</th><th scope="col" className="px-5 py-4">Durum</th><th scope="col" className="px-5 py-4">İşlemler</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{result.items.map((employee) => <tr key={employee.id} className="align-top" role="row">
            <td className="px-5 py-4"><p className="font-semibold text-slate-950">{employee.fullName}</p><p className="mt-1 text-xs text-slate-500">{employee.department?.name ?? 'Birim geneli'}</p></td>
            <td className="px-5 py-4 text-slate-700">{employee.jobCategory?.displayName ?? (employee.profession ? professionLabels[employee.profession] : 'Görev kategorisi tanımlanmadı')}</td>
            <td className="px-5 py-4 text-slate-700">{employee.skills.length ? employee.skills.map(displaySkillLabel).join(', ') : '—'}</td>
            <td className="px-5 py-4 text-slate-700">{employee.fte.replace('.', ',')}</td>
            <td className="px-5 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${employee.active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{employee.active ? 'Aktif' : 'Pasif'}</span></td>
            <td className="px-5 py-4">{canManage ? <div className="flex flex-wrap gap-2"><button type="button" onClick={() => { setEditing(employee); setMutationError(undefined); }} className="min-h-9 rounded-lg border border-slate-300 px-3 font-medium text-slate-800">Düzenle</button>{employee.active
              ? <button type="button" onClick={() => setConfirming(employee)} disabled={busyId === employee.id} className="min-h-9 rounded-lg border border-rose-300 px-3 font-medium text-rose-800">Pasifleştir</button>
              : <button type="button" onClick={() => void setEmployeeActive(employee, true)} disabled={busyId === employee.id} className="min-h-9 rounded-lg border border-teal-300 px-3 font-medium text-teal-900">Etkinleştir</button>}</div> : <span className="text-slate-500">—</span>}</td>
          </tr>)}</tbody></table></div>
      </div>
      <nav aria-label="Personel sayfaları" className="flex justify-end gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="min-h-10 rounded-lg border border-slate-300 px-4 font-medium disabled:opacity-50">Önceki</button><button type="button" disabled={page >= result.totalPages || loading} onClick={() => setPage((value) => value + 1)} className="min-h-10 rounded-lg border border-slate-300 px-4 font-medium disabled:opacity-50">Sonraki</button></nav>
    </> : null}

    {creating || editing ? <EmployeeForm workspaceId={workspaceId} employee={editing} onCancel={() => { setCreating(false); setEditing(undefined); }} onSaved={() => { setCreating(false); setEditing(undefined); setAttempt((value) => value + 1); }} /> : null}
    {importing ? <EmployeeImport workspaceId={workspaceId} onCancel={() => setImporting(false)} onImported={() => setAttempt((value) => value + 1)} /> : null}
    {confirming ? <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4"><section role="dialog" aria-modal="true" aria-labelledby="deactivate-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"><h2 id="deactivate-title" className="text-xl font-semibold text-slate-950">Personeli pasifleştir</h2><p className="mt-3 text-sm leading-6 text-slate-600">{confirming.fullName} pasif olarak işaretlenecek. Mevcut vardiya ve izin kayıtları korunur.</p><div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end"><button type="button" onClick={() => setConfirming(undefined)} className="min-h-11 rounded-xl border border-slate-300 px-4 font-semibold text-slate-700">Vazgeç</button><button type="button" onClick={() => void setEmployeeActive(confirming, false)} disabled={busyId === confirming.id} className="min-h-11 rounded-xl bg-rose-700 px-4 font-semibold text-white">Evet, pasifleştir</button></div></section></div> : null}
  </section>;
}
