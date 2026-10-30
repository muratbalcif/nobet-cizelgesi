'use client';

import { useEffect, useState } from 'react';
import { webApi } from '@/client/api';

interface BillingSummary {
  workspaceId: string;
  plan: 'TRIAL' | 'STANDARD' | 'ENTERPRISE' | 'LEGACY' | 'READ_ONLY';
  status: string;
  trialEndsAt: string | null;
  periodEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  billingEnabled: boolean;
  usage: { activeEmployees: number; ownedWorkspaces: number; generationsThisMonth: number; periodKey: string };
  limits: {
    maxActiveEmployees: number | null;
    maxWorkspaces: number | null;
    monthlyGenerations: number | null;
    allowExport: boolean;
    allowAdvancedRules: boolean;
  };
  message: string | null;
}

const planLabels: Record<BillingSummary['plan'], string> = {
  TRIAL: 'Deneme', STANDARD: 'Standart', ENTERPRISE: 'Kurumsal',
  LEGACY: 'Mevcut kurum', READ_ONLY: 'Salt okunur',
};

export function SubscriptionSummary({ workspaceId }: { workspaceId: string }) {
  const [summary, setSummary] = useState<BillingSummary>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    setSummary(undefined);
    void webApi<BillingSummary>(`/workspaces/${workspaceId}/billing`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setSummary(value); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [workspaceId]);

  if (failed) return <p role="status" className="text-sm text-slate-600">Paket bilgileri şu anda görüntülenemiyor.</p>;
  if (!summary) return <p className="text-sm text-slate-500">Paket bilgileri yükleniyor…</p>;
  return <section aria-label="Paket ve kullanım" className="rounded-2xl border border-slate-200 bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-teal-800">Paket ve kullanım</p>
        <h2 className="mt-1 text-xl font-semibold text-slate-950">{planLabels[summary.plan]}</h2></div>
      <span className="rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-700">{summary.status === 'TRIALING' ? 'Deneme sürüyor' : summary.status === 'ACTIVE' ? 'Aktif' : summary.status === 'GRANDFATHERED' ? 'Mevcut hesap' : 'İşlem kısıtlı'}</span>
    </div>
    <div className="mt-4 grid gap-3 sm:grid-cols-3">
      <p className="rounded-xl bg-slate-50 p-3 text-sm">Aktif personel: <strong>{summary.usage.activeEmployees} / {summary.limits.maxActiveEmployees ?? 'Sınırsız'}</strong></p>
      <p className="rounded-xl bg-slate-50 p-3 text-sm">Çalışma alanları: <strong>{summary.usage.ownedWorkspaces} / {summary.limits.maxWorkspaces ?? 'Sınırsız'}</strong></p>
      <p className="rounded-xl bg-slate-50 p-3 text-sm">Bu ay nöbet üretimi: <strong>{summary.usage.generationsThisMonth} / {summary.limits.monthlyGenerations ?? 'Sınırsız'}</strong></p>
    </div>
    {summary.trialEndsAt ? <p className="mt-3 text-sm text-slate-600">Deneme bitişi: {new Date(summary.trialEndsAt).toLocaleDateString('tr-TR')}</p> : null}
    {summary.message ? <p role="status" className="mt-3 text-sm text-amber-900">{summary.message}</p> : null}
    <p className="mt-3 text-xs text-slate-500">Canlı ödeme henüz etkin değil. Abonelik değişiklikleri ve ücretlendirme kullanılabilir değil.</p>
  </section>;
}
