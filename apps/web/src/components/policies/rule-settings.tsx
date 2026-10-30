'use client';

import { useCallback, useEffect, useState } from 'react';
import { webApi } from '@/client/api';
import { useSession } from '@/components/auth/session-provider';
import { GenericRuleTemplatePicker } from './generic-rule-template-picker';
import { ApiProblemError } from '@/shared/api/api-error';
import { displaySkillLabel } from '@/shared/skill-label';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import {
  emptyRuleSettingsForm,
  formatRuleVersionDate,
  formFromSnapshot,
  normalizeSkillCode,
  parseRuleSettingsForm,
  ruleSettingsDisclaimer,
  sortRuleSetVersions,
  type RequiredQualification,
  type RuleProfession,
  type RuleSetSnapshot,
  type RuleSetVersion,
  type RuleSettingsForm,
} from './rule-settings-types';

const professions: Array<{ value: RuleProfession; label: string }> = [
  { value: 'DOCTOR', label: 'Doktor' },
  { value: 'NURSE', label: 'Hemşire' },
  { value: 'MIDWIFE', label: 'Ebe' },
  { value: 'TECHNICIAN', label: 'Teknisyen' },
  { value: 'OTHER', label: 'Diğer' },
];

interface CurrentResponse { current: RuleSetVersion | null }
interface HistoryResponse { items: RuleSetVersion[] }

function safeError(error: unknown): string {
  if (!(error instanceof ApiProblemError)) return 'Kural ayarları alınamadı. Bağlantınızı kontrol edip yeniden deneyin.';
  if (error.code === 'RULE_SET_MINIMUM_REST_INVALID') return 'Minimum dinlenme süresini 0–72 saat arasında girin.';
  if (error.code === 'RULE_SET_MAXIMUM_WORK_INVALID') return 'Kayan 7 günlük çalışma üst sınırını 1–168 saat arasında girin.';
  if (error.code === 'RULE_SET_CONSECUTIVE_SHIFTS_INVALID') return 'Ardışık nöbet sınırını 1–14 gün arasında girin.';
  if (error.code.includes('QUALIFICATION')) return 'Yetkinlik veya birim etiketlerini kontrol edin; aynı meslek ve etiket bir kez eklenebilir.';
  return 'Kural sürümü kaydedilemedi. Bilgileri kontrol edip yeniden deneyin.';
}

function hours(minutes: number): string {
  return `${new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(minutes / 60)} saat`;
}

function snapshotSummary(snapshot: RuleSetSnapshot) {
  return `Kesin koşullar: ${hours(snapshot.minimumRestMinutes)} dinlenme · ${hours(snapshot.maximumWorkMinutesPerRolling7Days)} / kayan 7 gün · en fazla ${snapshot.maximumConsecutiveShiftDays} ardışık çalışma günü. Esnek dağılım ağırlıkları: hafta sonu ${snapshot.fairnessWeights.weekend} · gece ${snapshot.fairnessWeights.night} · resmî tatil ${snapshot.fairnessWeights.holiday ?? 0} · personel tercihi ${snapshot.fairnessWeights.preference ?? 0}.`;
}

export function RuleSettings({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const { workspaces } = useSession();
  const generic = (workspaces.find(item=>item.id===workspaceId)?.industryCode??'HEALTHCARE') !== 'HEALTHCARE';
  const [current, setCurrent] = useState<RuleSetVersion | null>();
  const [history, setHistory] = useState<RuleSetVersion[]>([]);
  const [form, setForm] = useState<RuleSettingsForm>(emptyRuleSettingsForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiProblemError>();
  const [mutationError, setMutationError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    if (generic) return;
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void Promise.all([
      webApi<CurrentResponse>(`/workspaces/${workspaceId}/rule-set`, { signal: controller.signal }),
      webApi<HistoryResponse>(`/workspaces/${workspaceId}/rule-set/versions`, { signal: controller.signal }),
    ]).then(([currentResponse, historyResponse]) => {
      if (controller.signal.aborted) return;
      const nextHistory = sortRuleSetVersions(historyResponse.items);
      const nextCurrent = currentResponse.current;
      setCurrent(nextCurrent);
      setHistory(nextHistory);
      setForm(nextCurrent ? formFromSnapshot(nextCurrent.snapshot) : emptyRuleSettingsForm());
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, attempt, generic]);

  function update<K extends keyof RuleSettingsForm>(field: K, value: RuleSettingsForm[K]) {
    setForm((currentForm) => ({ ...currentForm, [field]: value }));
  }

  function updateQualification(index: number, change: Partial<RequiredQualification>) {
    update('requiredQualifications', form.requiredQualifications.map((item, itemIndex) => itemIndex === index ? { ...item, ...change } : item));
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMutationError(undefined);
    const snapshot = parseRuleSettingsForm(form);
    if (!snapshot) {
      setMutationError('Değer aralıklarını ve yetkinlik veya birim etiketlerini kontrol edin; saat değerleri tam dakikaya karşılık gelmelidir.');
      return;
    }
    setSaving(true);
    try {
      const version = await webApi<RuleSetVersion>(`/workspaces/${workspaceId}/rule-set/versions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(snapshot),
      });
      setCurrent(version);
      setHistory((items) => sortRuleSetVersions([version, ...items.filter((item) => item.id !== version.id)]));
      setForm(formFromSnapshot(version.snapshot));
    } catch (cause) {
      setMutationError(safeError(cause));
    } finally {
      setSaving(false);
    }
  }

  if (generic) return <GenericRuleTemplatePicker workspaceId={workspaceId} canManage={canManage} />;
  if (loading && current === undefined) return <LoadingState label="Kural sürümleri yükleniyor" />;
  if (error && current === undefined) return <ErrorState message="Kural ayarları alınamadı. Bağlantınızı kontrol edip yeniden deneyin." correlationId={error.correlationId} onRetry={reload} />;

  return <section className="space-y-7">
    <header>
      <p className="text-sm font-semibold text-teal-800">BİRİM PLANLAMASI</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Kural ayarları</h1>
      <p className="mt-2 max-w-3xl text-slate-600">Çizelgenin kesin koşullarını ve personel arasındaki nöbet dağılımı tercihlerini ayrı ayrı belirleyin.</p>
    </header>

    <aside role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><strong>Uygunluk sınırı:</strong> {ruleSettingsDisclaimer}</aside>
    {error && current !== undefined ? <ErrorState message="Geçmiş sürümler yenilenemedi. Gösterilen veriler son başarılı yüklemedendir." correlationId={error.correlationId} onRetry={reload} /> : null}
    {mutationError ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{mutationError}</p> : null}
    {!canManage ? <p className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">Salt okunur görünüm. Sürümlü kural ayarlarını yalnızca birim sahibi veya planlayıcı kaydedebilir.</p> : null}

    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(18rem,0.8fr)]">
      <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" aria-labelledby="rule-editor-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 id="rule-editor-title" className="text-xl font-semibold text-slate-950">{current ? `Geçerli sürüm · v${current.version}` : 'İlk kural sürümünü oluşturun'}</h2><p className="mt-1 text-sm text-slate-600">{current ? `Kaydedilme: ${formatRuleVersionDate(current.createdAt)}` : 'Kurumunuzun onayladığı planlama değerlerini girin.'}</p></div>
          {current ? <span className="rounded-full bg-teal-50 px-3 py-1 text-sm font-semibold text-teal-900">v{current.version}</span> : null}
        </div>
        {current ? <p className="rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700">{snapshotSummary(current.snapshot)}</p> : <EmptyState title="Henüz kural sürümü yok" description="Kaydedeceğiniz ilk ayarlar v1 olarak saklanır. Varsayılan mevzuat değeri atanmaz." />}

        {canManage ? <form onSubmit={(event) => void save(event)} className="space-y-5 border-t border-slate-100 pt-5">
          <div className="rounded-xl bg-teal-50 p-4 text-sm text-teal-950"><strong>1. Zorunlu koşullar</strong><p className="mt-1">Sistem aynı personeli çakışan vardiyalara atamaz; onaylı izin ve uygun olmadığı günleri, gerekli personel sayısını ve eklediğiniz yetkinlik koşullarını kontrol eder. Aşağıdaki çalışma sınırları da kesin kuraldır; ihlal edilirse atama yapılmaz.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-700">Nöbetler arasında en az kaç saat dinlenme olsun?<input aria-label="Minimum dinlenme (saat)" type="number" inputMode="decimal" min="0" max="72" step="0.25" required value={form.minimumRestHours} onChange={(event) => update('minimumRestHours', event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /><span className="mt-1 block text-xs font-normal text-slate-500">Kurumunuzun çalışan statüsü ve onaylı çalışma politikasına göre belirleyin.</span></label>
            <label className="text-sm font-medium text-slate-700">Herhangi bir 7 günde en fazla kaç saat çalışılsın?<input aria-label="Azami çalışma / kayan 7 gün (saat)" type="number" inputMode="decimal" min="1" max="168" step="0.25" required value={form.maximumWorkHoursPerRolling7Days} onChange={(event) => update('maximumWorkHoursPerRolling7Days', event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /><span className="mt-1 block text-xs font-normal text-slate-500">Takvim haftası değil, art arda gelen her 7 günlük aralık kontrol edilir. Sınırı kurumunuzun onaylı çalışma düzenine göre girin.</span></label>
            <label className="text-sm font-medium text-slate-700">En fazla kaç gün art arda nöbet tutulsun?<input aria-label="Ardışık nöbet üst sınırı (gün)" type="number" min="1" max="14" step="1" required value={form.maximumConsecutiveShiftDays} onChange={(event) => update('maximumConsecutiveShiftDays', event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /><span className="mt-1 block text-xs font-normal text-slate-500">Bu sınır art arda çalışılan günleri kapsar; art arda gece nöbeti için ayrı bir kural değildir.</span></label>
          </div>

          <details className="group rounded-xl border border-slate-200 bg-slate-50/40 p-4" aria-label="İsteğe bağlı ayarlar">
          <summary className="cursor-pointer text-base font-semibold text-slate-900">İsteğe bağlı ayarlar <span className="ml-2 text-sm font-normal text-slate-600">Nöbet dağılımı ve yetkinlik tercihleri</span></summary>
          <div className="mt-4 space-y-3">
          <p className="text-sm leading-6 text-slate-700">Bu ayarlar çizelgenin dengesini iyileştirmeye yardımcı olur. Boş bıraksanız da temel çalışma sınırları uygulanır.</p>
          <details className="group rounded-xl border border-slate-200 bg-white p-4" aria-label="Kurumun yetkinlik koşulları">
          <summary className="cursor-pointer text-base font-semibold text-slate-900">Gerekli yetkinlik veya birimler <span className="ml-2 text-xs font-normal text-slate-600">İsteğe bağlı</span></summary>
          <fieldset className="mt-4 space-y-3">
            <legend className="sr-only">Gerekli yetkinlik veya birim etiketleri</legend>
            <p className="text-sm text-slate-600">Eklediğiniz her yetkinlik veya birim etiketi zorunlu atama koşulu olur. Eşleşen personel yoksa sistem bu koşulu gevşetmez. Etiket eşleşmesi belge ya da klinik yetkinlik doğrulaması değildir.</p>
            {form.requiredQualifications.length ? <ul className="space-y-3">{form.requiredQualifications.map((item, index) => <li key={`${index}-${item.profession}`} className="grid gap-3 sm:grid-cols-[minmax(10rem,0.8fr)_minmax(10rem,1fr)_auto]">
              <label className="text-sm font-medium text-slate-700">Meslek<select aria-label={`Yetkinlik ${index + 1} mesleği`} value={item.profession} onChange={(event) => updateQualification(index, { profession: event.target.value as RuleProfession })} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">{professions.map((profession) => <option key={profession.value} value={profession.value}>{profession.label}</option>)}</select></label>
              <label className="text-sm font-medium text-slate-700">Yetkinlik veya birim<input aria-label={`Yetkinlik ${index + 1}`} required maxLength={64} value={item.skillCode} onChange={(event) => updateQualification(index, { skillCode: event.target.value })} placeholder="Örn. Yoğun bakım" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
              <button type="button" aria-label={`Yetkinlik ${index + 1} satırını kaldır`} onClick={() => update('requiredQualifications', form.requiredQualifications.filter((_, itemIndex) => itemIndex !== index))} className="min-h-10 self-end rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700">Kaldır</button>
            </li>)}</ul> : <p className="text-sm text-slate-500">Ek yetkinlik koşulu tanımlanmadı.</p>}
            <button type="button" onClick={() => update('requiredQualifications', [...form.requiredQualifications, { profession: 'NURSE', skillCode: '' }])} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800">Yetkinlik koşulu ekle</button>
          </fieldset>
          </details>

          <details className="group rounded-xl border border-slate-200 bg-white p-4" aria-label="Esnek nöbet dağılım tercihleri">
            <summary className="cursor-pointer text-base font-semibold text-slate-900">Nöbet dağılımı tercihleri <span className="ml-2 text-xs font-normal text-slate-600">Daha dengeli çizelge için</span></summary>
            <fieldset className="mt-4 space-y-3">
            <legend className="sr-only">Denge ağırlıkları</legend>
            <p className="text-sm text-slate-600">Bu tercihler, kesin koşullar sağlandıktan sonra sistemin daha dengeli bir çizelge aramasına yardımcı olur. Değer yükseldikçe ilgili konuya daha çok önem verilir. 0: dikkate alınmaz; 100: en yüksek ağırlık. Tercihler kesin koşulları gevşetmez ve tam eşit dağılım garantisi vermez.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium text-slate-700">Hafta sonu nöbetlerini dengeli dağıtma<input aria-label="Hafta sonu nöbetlerini dengeli dağıtma ağırlığı" type="number" min="0" max="100" step="1" required value={form.weekendWeight} onChange={(event) => update('weekendWeight', event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
              <label className="text-sm font-medium text-slate-700">Gece nöbetlerini dengeli dağıtma<input aria-label="Gece nöbetlerini dengeli dağıtma ağırlığı" type="number" min="0" max="100" step="1" required value={form.nightWeight} onChange={(event) => update('nightWeight', event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
              <label className="text-sm font-medium text-slate-700">Resmî tatil nöbetlerini dengeli dağıtma<input aria-label="Resmî tatil nöbetlerini dengeli dağıtma ağırlığı" type="number" min="0" max="100" step="1" required value={form.holidayWeight} onChange={(event) => update('holidayWeight', event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
              <label className="text-sm font-medium text-slate-700">Personel tercihlerini gözetme<input aria-label="Personel tercihlerini gözetme ağırlığı" type="number" min="0" max="100" step="1" required value={form.preferenceWeight} onChange={(event) => update('preferenceWeight', event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
            </div>
          </fieldset>
          </details>
          </div>
          </details>

          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Kaydettiğinizde yeni bir kural sürümü oluşur. Önceki ayarlar ve yayımlanmış çizelgeler değişmez.</p>
          <button type="submit" disabled={saving} className="min-h-11 rounded-lg bg-teal-800 px-5 font-semibold text-white disabled:opacity-60">{saving ? 'Yeni sürüm kaydediliyor…' : 'Ayarları kaydet'}</button>
        </form> : null}
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" aria-labelledby="rule-history-title">
        <div><h2 id="rule-history-title" className="text-xl font-semibold text-slate-950">Önceki ayarlar</h2><p className="mt-1 text-sm text-slate-600">Kaydedilen ayarları ve değişiklik tarihlerini burada görebilirsiniz.</p></div>
        {history.length ? <ol className="divide-y divide-slate-100">{history.map((item) => <li key={item.id} className="space-y-2 py-4 first:pt-0">
          <div className="flex items-center justify-between gap-3"><h3 className="font-semibold text-slate-900">Sürüm {item.version}</h3>{item.version === current?.version ? <span className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-900">Geçerli</span> : null}</div>
          <p className="text-sm text-slate-600">{formatRuleVersionDate(item.createdAt)}</p>
          <p className="text-sm leading-6 text-slate-700">{snapshotSummary(item.snapshot)}</p>
          {item.snapshot.requiredQualifications.length ? <p className="text-xs text-slate-600">Gerekli koşullar: {item.snapshot.requiredQualifications.map(({ profession, skillCode }) => `${profession} · ${displaySkillLabel(normalizeSkillCode(skillCode) ?? skillCode)}`).join(', ')}</p> : null}
          <details><summary className="cursor-pointer text-xs text-slate-500">Teknik doğrulama bilgisi</summary><p className="mt-1 break-all font-mono text-[11px] text-slate-500">SHA-256 · {item.checksum}</p></details>
        </li>)}</ol> : <EmptyState title="Sürüm geçmişi boş" description="İlk kayıttan sonra her kural sürümü burada görünür." />}
      </section>
    </div>
  </section>;
}
