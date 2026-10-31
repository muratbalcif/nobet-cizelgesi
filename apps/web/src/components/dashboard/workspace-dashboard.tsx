'use client';

import Link from 'next/link';
import { JobCategoryManager } from '@/components/workspaces/job-category-manager';
import { DepartmentManager } from '@/components/workspaces/department-manager';
import { SubscriptionSummary } from '@/components/billing/subscription-summary';
import { useCallback, useEffect, useState } from 'react';
import { webApi } from '@/client/api';
import { useSession } from '@/components/auth/session-provider';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import { ApiProblemError } from '@/shared/api/api-error';

interface DashboardSummary {
  workspace: { id: string; name: string; unitName: string; timezone: string };
  personnel: { total: number; active: number; onLeave: number };
  upcomingShifts: {
    count: number;
    items: Array<{
      id: string;
      startsAt: string;
      endsAt: string;
      shiftName: string;
      scheduleName: string;
      requiredCount: number;
      assignedCount: number;
    }>;
  };
  missingDefinitions: Array<'departments' | 'employees' | 'shiftTypes' | 'rules'>;
}

const definitionLabels: Record<DashboardSummary['missingDefinitions'][number], string> = {
  departments: 'Birim/bölüm tanımı',
  employees: 'Personel kaydı',
  shiftTypes: 'Vardiya türü',
  rules: 'Planlama kuralı',
};

const quickActions = [
  { title: 'Personel durumunu incele', description: 'Personel kaydını yönetin', href: '/app/personel', icon: '♙' },
  { title: 'Yaklaşan vardiyaları görün', description: 'Önümüzdeki 7 günlük plan', href: '#vardiyalar', icon: '◷' },
  { title: 'Eksik tanımları tamamlayın', description: 'Kurulum gereksinimlerini kontrol edin', href: '#eksik-tanimlar', icon: '✳' },
];

const setupDefinitions: Array<{
  key?: DashboardSummary['missingDefinitions'][number];
  title: string;
  description: string;
  href?: string;
  linkLabel?: string;
}> = [
  { title: 'Kurum ve birim', description: 'Çalışma alanınız hazır.' },
  { key: 'employees', title: 'Personel', description: 'Çalışma çizelgesine katılacak personeli ekleyin.', href: '/app/personel', linkLabel: 'Personel listesine git' },
  { key: 'shiftTypes', title: 'Vardiya türleri', description: 'Gündüz ve gece vardiyalarını tanımlayın.', href: '/app/vardiyalar', linkLabel: 'Vardiya türlerini tanımla' },
  { key: 'rules', title: 'Planlama kuralları', description: 'Kurumunuzun çalışma sınırlarını ve tercihlerini belirleyin.', href: '/app/kurallar', linkLabel: 'Kuralları gözden geçir' },
  { title: 'Nöbet çizelgesi', description: 'Tanımlarınız hazır olduğunda çizelgenizi oluşturup inceleyin.', href: '/app/cizelge', linkLabel: 'Çizelgeyi aç' },
];

export function WorkspaceDashboard() {
  const { workspaces, activeWorkspaceId } = useSession();
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0];
  const [summary, setSummary] = useState<DashboardSummary>();
  const [error, setError] = useState<ApiProblemError>();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!workspace) return;
    const controller = new AbortController();
    setLoading(true);
    setSummary(undefined);
    setError(undefined);
    void webApi<DashboardSummary>(`/workspaces/${workspace.id}/dashboard`, { signal: controller.signal })
      .then(setSummary)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspace?.id, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  if (!workspace) return null;
  if (loading) return <LoadingState label="Birim özeti yükleniyor" />;
  if (error || !summary) return <ErrorState
    message="Birim özeti alınamadı. Bağlantınızı kontrol edip yeniden deneyin."
    correlationId={error?.correlationId}
    onRetry={retry}
  />;

  const dateFormat = new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: summary.workspace.timezone,
  });
  const missing = new Set(summary.missingDefinitions);
  const completedSetupCount = setupDefinitions.slice(0, 4).filter((step) => !step.key || !missing.has(step.key)).length;
  const nextSetupIndex = setupDefinitions.findIndex((step) => step.key && missing.has(step.key));
  const activeSetupIndex = nextSetupIndex < 0 ? 4 : nextSetupIndex;

  return <section className="space-y-8">
    {workspace.role === 'OWNER' ? <SubscriptionSummary workspaceId={workspace.id} /> : null}
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-sm font-semibold text-teal-800">BİRİM YÖNETİMİ</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">{summary.workspace.unitName}</h1>
        <p className="mt-2 text-slate-600">{summary.workspace.name} · Biriminizin güncel personel ve vardiya özeti</p>
      </div>
      <p className="text-sm text-slate-500">Saat dilimi: {summary.workspace.timezone}</p>
    </header>

    <section aria-labelledby="setup-guide-title" className="rounded-2xl border border-teal-200 bg-teal-50/50 p-5 sm:p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div><h2 id="setup-guide-title" className="text-xl font-semibold text-slate-950">İlk çizelgenize giden yol</h2><p className="mt-1 text-sm text-slate-700">Adımları sırayla tamamlayın; her bölüm kendi ekranında açılır.</p></div>
        <p className="text-sm font-semibold text-teal-950">{completedSetupCount}/4 temel adım tamamlandı</p>
      </div>
      <ol aria-label="İlk çizelge için kurulum adımları" className="mt-5 grid gap-3 lg:grid-cols-5">
        {setupDefinitions.map((step, index) => {
          const complete = index < 4 && (!step.key || !missing.has(step.key));
          const current = index === activeSetupIndex;
          const state = complete ? 'Tamamlandı' : current ? 'Sıradaki adım' : index === 4 ? 'Hazırlayın' : 'Sonraki adım';
          return <li key={step.title} className={`min-w-0 rounded-xl border bg-white p-4 ${current ? 'border-teal-700 ring-2 ring-teal-100' : 'border-slate-200'}`}>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Adım {index + 1}</p>
            <h3 className="mt-1 font-semibold text-slate-950">{step.title}</h3>
            <p className="mt-1 min-h-10 text-sm leading-5 text-slate-700">{step.description}</p>
            <p className={`mt-3 text-sm font-semibold ${complete ? 'text-emerald-800' : current ? 'text-teal-900' : 'text-slate-600'}`} aria-live={current ? 'polite' : undefined}>{state}</p>
            {step.href ? <Link href={step.href} className="mt-3 inline-flex min-h-10 items-center rounded-lg px-2 text-sm font-semibold text-teal-900 underline decoration-teal-500 underline-offset-4 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800">{step.linkLabel}</Link> : null}
          </li>;
        })}
      </ol>
    </section>

    <DepartmentManager workspaceId={workspace.id} canManage={workspace.role === 'OWNER'} />
    {workspace.industryCode !== 'HEALTHCARE' && workspace.role !== 'VIEWER' ? <JobCategoryManager workspaceId={workspace.id} canManage /> : null}

    <section id="personel" aria-label="Personel özeti" className="grid gap-4 sm:grid-cols-3">
      <MetricCard label="Toplam personel" value={summary.personnel.total} detail="Birimde kayıtlı personel" accent="teal" />
      <MetricCard label="Aktif personel" value={summary.personnel.active} detail="Çalışma durumu aktif" accent="blue" />
      <MetricCard label="Bugün izinli" value={summary.personnel.onLeave} detail="Onaylı izni bugün devam eden" accent="amber" />
    </section>

    <section aria-label="Hızlı işlemler" className="grid gap-3 sm:grid-cols-3">
      {quickActions.map((action) => <Link key={action.href} href={action.href} className="group flex min-h-28 items-start gap-4 rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-teal-300 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-teal-50 text-xl text-teal-800">{action.icon}</span>
        <span><span className="block font-semibold text-slate-950 group-hover:text-teal-900">{action.title}</span><span className="mt-1 block text-sm text-slate-600">{action.description}</span></span>
      </Link>)}
    </section>

    <section className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
      <div id="vardiyalar" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div><h2 className="text-lg font-semibold text-slate-950">Yaklaşan vardiyalar</h2><p className="mt-1 text-sm text-slate-600">Önümüzdeki 7 gün · {summary.upcomingShifts.count} vardiya</p></div>
          <span className="rounded-full bg-teal-50 px-3 py-1 text-sm font-semibold text-teal-900">{summary.upcomingShifts.count}</span>
        </div>
        {summary.upcomingShifts.items.length === 0
          ? <p className="mt-6 rounded-xl bg-slate-50 px-4 py-5 text-sm text-slate-600">Önümüzdeki 7 gün için yayımlanmış veya hazır vardiya bulunmuyor.</p>
          : <ul className="mt-5 divide-y divide-slate-100">{summary.upcomingShifts.items.map((shift) => <li key={shift.id} className="flex flex-col gap-2 py-4 first:pt-0 sm:flex-row sm:items-center sm:justify-between">
            <div><p className="font-medium text-slate-900">{shift.shiftName} <span className="font-normal text-slate-500">· {shift.scheduleName}</span></p><p className="mt-1 text-sm text-slate-600">{dateFormat.format(new Date(shift.startsAt))}</p></div>
            <p className="text-sm text-slate-600">{shift.assignedCount}/{shift.requiredCount} personel</p>
          </li>)}</ul>}
      </div>

      <div id="eksik-tanimlar" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-slate-950">Eksik tanımlar</h2>
        <p className="mt-1 text-sm text-slate-600">Planlamaya başlamadan önce kontrol edin.</p>
        {summary.missingDefinitions.length === 0
          ? <div className="mt-5"><EmptyState title="Temel tanımlar hazır" description="Personel, birim, vardiya türü ve kural kayıtları mevcut." /></div>
          : <ul className="mt-5 space-y-3">{summary.missingDefinitions.map((key) => <li key={key} className="flex items-center gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950"><span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-amber-100 font-bold">!</span>{definitionLabels[key]} eklenmemiş</li>)}</ul>}
      </div>
    </section>
  </section>;
}

function MetricCard({ label, value, detail, accent }: { label: string; value: number; detail: string; accent: 'teal' | 'blue' | 'amber' }) {
  const styles = {
    teal: 'bg-teal-50 text-teal-950',
    blue: 'bg-blue-50 text-blue-950',
    amber: 'bg-amber-50 text-amber-950',
  };
  return <article className={`rounded-2xl border border-slate-200 p-5 sm:p-6 ${styles[accent]}`}>
    <p className="text-sm font-medium opacity-80">{label}</p>
    <p className="mt-3 text-4xl font-semibold tracking-tight">{value.toLocaleString('tr-TR')}</p>
    <p className="mt-2 text-sm opacity-75">{detail}</p>
  </article>;
}
