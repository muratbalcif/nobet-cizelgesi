'use client';

import { FormEvent, useState } from 'react';
import { webApi } from '@/client/api';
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
  const [fullName, setFullName] = useState(employee?.fullName ?? '');
  const [profession, setProfession] = useState(employee?.profession ?? 'NURSE');
  const [skills, setSkills] = useState(employee?.skills.join(', ') ?? '');
  const [fte, setFte] = useState(employee?.fte.replace('.', ',') ?? '1,00');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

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
      profession,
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
        <label className="block text-sm font-medium text-slate-800">Meslek
          <select value={profession} onChange={(event) => setProfession(event.target.value as EmployeeValues['profession'])} className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base">
            {Object.entries(professionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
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
