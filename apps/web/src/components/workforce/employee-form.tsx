'use client';

import { FormEvent, useEffect, useState } from 'react';
import { webApi } from '@/client/api';
import { useSession } from '@/components/auth/session-provider';
import { ApiProblemError } from '@/shared/api/api-error';
import { Employee, EmployeeValues, professionLabels } from './employee-types';
import { parseEmployeeFte } from './employee-form-values';

interface EmployeeFormProps {
  workspaceId: string;
  employee?: Employee;
  onSaved(): void;
  onCancel(): void;
}

export function EmployeeForm({ workspaceId, employee, onSaved, onCancel }: EmployeeFormProps) {
  const { workspaces } = useSession();
  const generic = (workspaces.find(w => w.id === workspaceId)?.industryCode ?? 'HEALTHCARE') !== 'HEALTHCARE';
  const [categories, setCategories] = useState<Array<{ id: string; code: string; displayName: string; active: boolean }>>([]);
  const [categoryId, setCategoryId] = useState(employee?.jobCategoryId ?? '');
  const [departments, setDepartments] = useState<Array<{id:string;name:string}>>([]);
  const [departmentId, setDepartmentId] = useState(employee?.department?.id ?? '');
  const [newCategoryCode, setNewCategoryCode] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [fullName, setFullName] = useState(employee?.fullName ?? '');
  const [profession, setProfession] = useState(employee?.profession ?? 'NURSE');
  const [skills, setSkills] = useState(employee?.skills.join(', ') ?? '');
  const [fte, setFte] = useState(employee?.fte.replace('.', ',') ?? '1,00');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!generic) return;
    const controller = new AbortController();
    void webApi<Array<{ id: string; code: string; displayName: string; active: boolean }>>(
      `/workspaces/${workspaceId}/job-categories`, { signal: controller.signal }
    ).then(rows => { if (!controller.signal.aborted) setCategories(rows.filter(row => row.active)); })
      .catch(() => { if (!controller.signal.aborted) setError('Görev kategorileri alınamadı.'); });
    return () => controller.abort();
  }, [workspaceId, generic]);

  useEffect(() => {
    const controller = new AbortController();
    void webApi<Array<{id:string;name:string}>>(`/workspaces/${workspaceId}/departments`,{signal:controller.signal})
      .then(rows=>{if(!controller.signal.aborted){setDepartments(rows);setDepartmentId(current=>current||rows[0]?.id||'');}})
      .catch(()=>{if(!controller.signal.aborted)setError('Birimler yüklenemedi.');});
    return ()=>controller.abort();
  },[workspaceId]);

  async function addCategory() {
    if (!generic || !newCategoryCode.trim() || !newCategoryName.trim()) return;
    setCreatingCategory(true);
    setError(undefined);
    try {
      const category = await webApi<{ id: string; code: string; displayName: string; active: boolean }>(
        `/workspaces/${workspaceId}/job-categories`,
        { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: newCategoryCode.trim().toUpperCase(), displayName: newCategoryName.trim() }) },
      );
      setCategories(rows => [...rows, category]);
      setCategoryId(category.id);
      setNewCategoryCode('');
      setNewCategoryName('');
    } catch {
      setError('Görev kategorisi oluşturulamadı.');
    } finally { setCreatingCategory(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    const parsedFte = parseEmployeeFte(fte);
    if (parsedFte === undefined) {
      setError('Çalışma oranını 0,01–1,00 arasında ve en fazla iki ondalık basamakla girin.');
      return;
    }
    setSaving(true);
    const values: EmployeeValues = {
      fullName: fullName.trim(),
      ...(departmentId ? {departmentId} : {}),
      ...(generic ? { jobCategoryId: categoryId } : { profession }),
      skills: skills.split(',').map((skill) => skill.trim()).filter(Boolean),
      fte: parsedFte,
    };
    try {
      await webApi<Employee>(`/workspaces/${workspaceId}/employees${employee ? `/${employee.id}` : ''}`, {
        method: employee ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(values),
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof ApiProblemError && cause.status === 400
        ? 'Ad, çalışma oranı ve yetkinlik veya birim bilgilerini kontrol edin. Birden fazla etiketi virgülle ayırın.'
        : 'Personel kaydedilemedi. Bağlantınızı kontrol edip yeniden deneyin.');
    } finally {
      setSaving(false);
    }
  }

  return <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="employee-form-title" className="my-auto w-full max-w-xl rounded-2xl bg-white p-6 shadow-xl sm:p-8">
      <header className="mb-6"><p className="text-sm font-semibold text-teal-800">PERSONEL KAYDI</p><h2 id="employee-form-title" className="mt-2 text-2xl font-semibold text-slate-950">{employee ? 'Personeli düzenle' : 'Yeni personel ekle'}</h2></header>
      <form onSubmit={submit} className="space-y-5">
        <label className="block text-sm font-medium text-slate-800">Ad soyad
          <input required minLength={2} maxLength={120} autoFocus value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base" />
        </label>
        {generic ? <div className="space-y-3">
          <label className="block text-sm font-medium text-slate-800">Görev kategorisi
            <select value={categoryId} onChange={event => setCategoryId(event.target.value)} required className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base">
              <option value="">Görev seçin</option>
              {categories.map(category => <option key={category.id} value={category.id}>{category.displayName}</option>)}
            </select>
          </label>
          <div className="rounded-xl border border-slate-200 p-3">
            <p className="mb-2 text-sm font-medium text-slate-700">Yeni görev kategorisi</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input aria-label="Görev kodu" placeholder="Örn. GUARD" value={newCategoryCode} onChange={event => setNewCategoryCode(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm" />
              <input aria-label="Görev adı" placeholder="Örn. Güvenlik görevlisi" value={newCategoryName} onChange={event => setNewCategoryName(event.target.value)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm" />
            </div>
            <button type="button" onClick={() => void addCategory()} disabled={creatingCategory || !newCategoryCode.trim() || !newCategoryName.trim()} className="mt-2 rounded-lg border border-teal-700 px-3 py-2 text-sm text-teal-800 disabled:opacity-50">Görev kategorisi ekle</button>
          </div>
        </div> : <label className="block text-sm font-medium text-slate-800">Meslek
          <select value={profession ?? 'NURSE'} onChange={event => setProfession(event.target.value as NonNullable<EmployeeValues['profession']>)} className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base">
            {Object.entries(professionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        <label className="block text-sm font-medium text-slate-800">Bağlı birim
          <select aria-label="Bağlı birim" required value={departmentId} onChange={e=>setDepartmentId(e.target.value)}
            className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base">
            <option value="">Birim seçin</option>
            {departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-800">Yetkinlikler / çalıştığı birimler
          <input value={skills} onChange={(event) => setSkills(event.target.value)} placeholder="Örn. Yoğun bakım, acil servis, ACLS" className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base" />
          <span className="mt-1 block text-xs font-normal text-slate-500">Serbest metin olarak yetkinlik veya çalıştığı birim girin; birden fazla bilgiyi virgülle ayırın.</span>
        </label>
        <label className="block text-sm font-medium text-slate-800">Çalışma oranı (FTE)
          <input required type="text" inputMode="decimal" aria-describedby="employee-fte-help" value={fte} onChange={(event) => setFte(event.target.value)} placeholder="1,00" className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base" />
          <span id="employee-fte-help" className="mt-1 block text-xs font-normal leading-5 text-slate-500">FTE, tam zamanlı eşdeğeridir: 1,00 tam zamanlı, 0,50 yarı zamanlı, 0,04 ise tam zamanlı çalışmanın %4’üdür. 0,01–1,00 arası değer girin; virgül veya nokta kullanabilirsiniz.</span>
        </label>
        {error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}</p> : null}
        <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onCancel} className="min-h-11 rounded-xl border border-slate-300 px-4 font-semibold text-slate-700">Vazgeç</button>
          <button type="submit" disabled={saving} className="min-h-11 rounded-xl bg-teal-800 px-5 font-semibold text-white disabled:opacity-60">{saving ? 'Kaydediliyor…' : 'Personeli kaydet'}</button>
        </div>
      </form>
    </section>
  </div>;
}
