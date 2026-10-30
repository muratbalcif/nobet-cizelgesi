'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';
import { ErrorState } from '@/components/ui/error-state';
import { useSession, type WorkspaceSummary } from '@/components/auth/session-provider';

const industryOptions = [
  { code: 'HEALTHCARE', label: 'Sağlık' },
  { code: 'SECURITY', label: 'Güvenlik' },
  { code: 'PUBLIC_SERVICES', label: 'Kamu ve belediye' },
  { code: 'MANUFACTURING', label: 'Üretim ve sanayi' },
  { code: 'RETAIL_SERVICES', label: 'Hizmet ve perakende' },
  { code: 'CUSTOM', label: 'Diğer' },
] as const;

const TIME_ZONE_FALLBACK = ['Europe/Istanbul', 'Europe/London', 'UTC'];
const timeZones = typeof Intl.supportedValuesOf === 'function'
  ? [...new Set(['Europe/Istanbul', ...Intl.supportedValuesOf('timeZone')])].sort()
  : TIME_ZONE_FALLBACK;

export function CreateWorkspaceForm() {
  const { refreshSession, setActiveWorkspace } = useSession();
  const [error, setError] = useState<ApiProblemError>();
  const [pending, setPending] = useState(false);
  const [industries, setIndustries] = useState<ReadonlyArray<{ code: string; label: string }>>(industryOptions);

  useEffect(() => {
    const controller = new AbortController();
    void webApi<Array<{ code: string; displayName: string }>>('/workspaces/industries', { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted && rows.length > 0) setIndustries(rows.map((row) => ({ code: row.code, label: row.displayName }))); })
      .catch(() => { /* Keep known, server-validated fallback choices while API is unavailable. */ });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setPending(true);
    setError(undefined);
    const form = new FormData(event.currentTarget);
    try {
      const created = await webApi<WorkspaceSummary>('/workspaces', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          organizationName: form.get('organizationName'),
          industryCode: form.get('industryCode'),
          unitName: form.get('unitName'),
          timezone: form.get('timezone'),
        }),
      });
      await refreshSession();
      setActiveWorkspace(created.id);
      formElement.reset();
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    } finally { setPending(false); }
  }

  return <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
    <div className="sm:col-span-2"><p className="text-sm font-semibold text-teal-800">ÜYELİK · ADIM 3/3</p><h2 className="mt-1 text-xl font-semibold text-slate-950">Kurumunuzu oluşturun</h2><p className="mt-2 text-sm text-slate-600">Sektör ve birim bilgilerinizi girin. İlk kurulum için deneme aboneliği otomatik başlatılır; ödeme bilgisi istenmez.</p></div>
    {error && <div className="sm:col-span-2"><ErrorState message="Çalışma alanı oluşturulamadı. Birim bilgilerini kontrol edip yeniden deneyin." correlationId={error.correlationId} /></div>}
    <label className="space-y-2 text-sm font-medium text-slate-700"><span>Kurum adı</span><input name="organizationName" minLength={2} maxLength={120} required autoComplete="organization" className="w-full rounded-xl border border-slate-300 px-4 py-3" /></label>
    <label className="space-y-2 text-sm font-medium text-slate-700"><span>Sektör</span><select name="industryCode" defaultValue="HEALTHCARE" required className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3">{industries.map((industry) => <option key={industry.code} value={industry.code}>{industry.label}</option>)}</select></label>
    <label className="space-y-2 text-sm font-medium text-slate-700"><span>Birim adı</span><input name="unitName" minLength={2} maxLength={120} required autoComplete="organization-title" className="w-full rounded-xl border border-slate-300 px-4 py-3" /></label>
    <label className="space-y-2 text-sm font-medium text-slate-700 sm:col-span-2"><span>Saat dilimi</span><select name="timezone" required defaultValue="Europe/Istanbul" className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3">{timeZones.map((timezone) => <option key={timezone} value={timezone}>{timezone === 'Europe/Istanbul' ? 'Türkiye saati (Europe/Istanbul)' : timezone}</option>)}</select></label>
    <p className="text-sm leading-6 text-slate-600 sm:col-span-2">Kurum adı çalışma alanınızın etiketidir. Sektöre özgü görev ve vardiya şablonları sonraki adımlarda önerilecektir; mevcut sağlık planlama kuralları diğer sektörler için otomatik uygulanmaz.</p>
    <div className="sm:col-span-2"><button disabled={pending} className="w-full rounded-xl bg-teal-800 px-5 py-3 font-semibold text-white disabled:opacity-70 sm:w-auto">{pending ? 'Oluşturuluyor…' : 'Çalışma alanı oluştur'}</button></div>
  </form>;
}
