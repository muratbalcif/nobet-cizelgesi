'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { webApi } from '@/client/api';
import { ApiProblemError } from '@/shared/api/api-error';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingState } from '@/components/ui/loading-state';
import { DailyNeed, DailyNeedsResponse, NeedDayType, Profession, ShiftNeedRule, ShiftPeriod, ShiftType, WorkspaceHoliday, calendarDates, dayTypeLabel, durationLabel, groupNeedsByDate, minuteLabel, monthRange, periodLabel, professionLabel } from './shift-plan-types';

const weekdays = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const professionOptions: Array<{ value: Profession; label: string }> = [
  { value: 'DOCTOR', label: 'Doktor' }, { value: 'NURSE', label: 'Hemşire' }, { value: 'MIDWIFE', label: 'Ebe' },
  { value: 'TECHNICIAN', label: 'Teknisyen' }, { value: 'OTHER', label: 'Diğer' },
];
const durationPresets = [480, 720, 1440];

function localDateLabel(value: string): string {
  return new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

function errorMessage(error: unknown): string {
  if (!(error instanceof ApiProblemError)) return 'İşlem tamamlanamadı. Bağlantınızı kontrol edip yeniden deneyin.';
  if (error.code === 'SHIFT_TYPE_CODE_CONFLICT') return 'Bu vardiya kodu çalışma alanında zaten kullanılıyor.';
  if (error.code === 'SHIFT_NEED_RULE_EXISTS') return 'Aynı meslek ve yetkinlik için bu gün kuralı zaten var.';
  if (error.code === 'WORKSPACE_HOLIDAY_EXISTS') return 'Bu tarih çalışma alanı tatil takviminde zaten kayıtlı.';
  if (error.code === 'SHIFT_TYPE_NOT_FOUND') return 'Vardiya türü bulunamadı veya başka bir çalışma alanına ait.';
  if (error.code === 'SHIFT_PLAN_RANGE_TOO_LONG') return 'Plan görünümü en fazla 93 gün olabilir.';
  return 'İşlem tamamlanamadı. Bilgileri kontrol edip yeniden deneyin.';
}

function timeToMinute(value: string): number | undefined {
  const match = /^(\d{2}):(\d{2})$/u.exec(value);
  if (!match) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : undefined;
}

export function ShiftPlanner({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth());
  const [shiftTypes, setShiftTypes] = useState<ShiftType[]>();
  const [rules, setRules] = useState<ShiftNeedRule[]>();
  const [holidays, setHolidays] = useState<WorkspaceHoliday[]>();
  const [dailyNeeds, setDailyNeeds] = useState<DailyNeedsResponse>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiProblemError>();
  const [mutationError, setMutationError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [editingType, setEditingType] = useState<ShiftType>();
  const [editingRule, setEditingRule] = useState<ShiftNeedRule>();
  const [shiftCode, setShiftCode] = useState('');
  const [shiftName, setShiftName] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [duration, setDuration] = useState('480');
  const [customDuration, setCustomDuration] = useState('');
  const [period, setPeriod] = useState<ShiftPeriod>('DAY');
  const [shiftTypeId, setShiftTypeId] = useState('');
  const [dayType, setDayType] = useState<NeedDayType>('WEEKDAY');
  const [weekday, setWeekday] = useState('');
  const [requiredCount, setRequiredCount] = useState('1');
  const [profession, setProfession] = useState<Profession>('NURSE');
  const [requiredSkillCode, setRequiredSkillCode] = useState('');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const range = useMemo(() => monthRange(year, month), [year, month]);
  const dates = useMemo(() => calendarDates(year, month), [year, month]);
  const needsByDate = useMemo(() => groupNeedsByDate(dailyNeeds?.items ?? []), [dailyNeeds]);
  const monthLabel = useMemo(() => new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month, 1))), [year, month]);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    const suffix = `?from=${range.from}&to=${range.to}`;
    void Promise.all([
      webApi<ShiftType[]>(`/workspaces/${workspaceId}/shift-types`, { signal: controller.signal }),
      webApi<ShiftNeedRule[]>(`/workspaces/${workspaceId}/shift-needs/rules`, { signal: controller.signal }),
      webApi<WorkspaceHoliday[]>(`/workspaces/${workspaceId}/holidays`, { signal: controller.signal }),
      webApi<DailyNeedsResponse>(`/workspaces/${workspaceId}/shift-plan/daily-needs${suffix}`, { signal: controller.signal }),
    ]).then(([nextTypes, nextRules, nextHolidays, nextNeeds]) => {
      if (controller.signal.aborted) return;
      setShiftTypes(nextTypes);
      setRules(nextRules);
      setHolidays(nextHolidays);
      setDailyNeeds(nextNeeds);
      setShiftTypeId((current) => nextTypes.some((item) => item.id === current && item.active && item.period !== null) ? current : nextTypes.find((item) => item.active && item.period !== null)?.id ?? '');
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, range.from, range.to, attempt]);

  function moveMonth(delta: number) {
    const next = new Date(Date.UTC(year, month + delta, 1));
    setYear(next.getUTCFullYear());
    setMonth(next.getUTCMonth());
  }

  function resetTypeForm() {
    setEditingType(undefined);
    setShiftCode(''); setShiftName(''); setStartTime('08:00'); setDuration('480'); setCustomDuration(''); setPeriod('DAY');
  }

  function resetRuleForm() {
    setEditingRule(undefined);
    setShiftTypeId(shiftTypes?.find((item) => item.active && item.period !== null)?.id ?? '');
    setDayType('WEEKDAY'); setWeekday(''); setRequiredCount('1'); setProfession('NURSE'); setRequiredSkillCode('');
  }

  function editRule(rule: ShiftNeedRule) {
    setEditingRule(rule);
    setShiftTypeId(rule.shiftTypeId); setDayType(rule.dayType); setWeekday(rule.weekday ? String(rule.weekday) : '');
    setRequiredCount(String(rule.requiredCount)); setProfession(rule.profession); setRequiredSkillCode(rule.requiredSkillCode ?? '');
    setMutationError(undefined);
  }

  function editType(item: ShiftType) {
    setEditingType(item);
    setShiftCode(item.code); setShiftName(item.name); setStartTime(minuteLabel(item.startMinute));
    setDuration(durationPresets.includes(item.durationMinutes) ? String(item.durationMinutes) : 'custom');
    setCustomDuration(String(item.durationMinutes)); setPeriod(item.period ?? 'DAY');
  }

  async function submitShiftType(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMutationError(undefined);
    const startMinute = timeToMinute(startTime);
    const durationMinutes = duration === 'custom' ? Number(customDuration) : Number(duration);
    if (startMinute === undefined || !Number.isInteger(durationMinutes) || durationMinutes < 60 || durationMinutes > 1440) {
      setMutationError('Başlangıç saatini ve 60–1440 dakika arasındaki süreyi kontrol edin.'); return;
    }
    setSaving(true);
    try {
      const input = { code: shiftCode, name: shiftName, startMinute, durationMinutes, period };
      await webApi(`/workspaces/${workspaceId}/shift-types${editingType ? `/${editingType.id}` : ''}`, { method: editingType ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
      resetTypeForm(); reload();
    } catch (cause) { setMutationError(errorMessage(cause)); }
    finally { setSaving(false); }
  }

  async function submitRule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMutationError(undefined);
    if (!shiftTypeId || !Number.isInteger(Number(requiredCount)) || Number(requiredCount) < 1 || Number(requiredCount) > 99) {
      setMutationError('Vardiya türünü ve 1–99 arası kişi sayısını seçin.'); return;
    }
    const weekdayNumber = weekday ? Number(weekday) : undefined;
    if (weekdayNumber && (dayType === 'WEEKDAY' ? weekdayNumber > 5 : dayType === 'WEEKEND' ? weekdayNumber < 6 : true)) {
      setMutationError('Seçilen haftanın günü bu kural grubuyla uyuşmuyor.'); return;
    }
    setSaving(true);
    try {
      await webApi(`/workspaces/${workspaceId}/shift-needs/rules${editingRule ? `/${editingRule.id}` : ''}`, { method: editingRule ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shiftTypeId, dayType, ...(weekdayNumber ? { weekday: weekdayNumber } : {}), requiredCount: Number(requiredCount), profession, ...(requiredSkillCode.trim() ? { requiredSkillCode: requiredSkillCode.trim().toUpperCase() } : {}) }) });
      resetRuleForm(); reload();
    } catch (cause) { setMutationError(errorMessage(cause)); }
    finally { setSaving(false); }
  }

  async function submitHoliday(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMutationError(undefined);
    if (!holidayDate || !holidayName.trim()) { setMutationError('Tatil tarihi ve adını girin.'); return; }
    setSaving(true);
    try {
      await webApi(`/workspaces/${workspaceId}/holidays`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date: holidayDate, name: holidayName.trim() }) });
      setHolidayDate(''); setHolidayName(''); reload();
    } catch (cause) { setMutationError(errorMessage(cause)); }
    finally { setSaving(false); }
  }

  async function toggleActive(path: string, active: boolean) {
    setSaving(true); setMutationError(undefined);
    try {
      await webApi(path, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ active }) });
      reload();
    } catch (cause) { setMutationError(errorMessage(cause)); }
    finally { setSaving(false); }
  }

  if (loading && !shiftTypes) return <LoadingState label="Vardiya planı yükleniyor" />;
  if (error && !shiftTypes) return <ErrorState message="Vardiya planı alınamadı. Bağlantınızı kontrol edip yeniden deneyin." correlationId={error.correlationId} onRetry={reload} />;
  const typeRows = shiftTypes ?? [];
  const ruleRows = rules ?? [];
  const holidayRows = holidays ?? [];
  const activeTypes = typeRows.filter((item) => item.active);
  const configuredTypes = activeTypes.filter((item) => item.period !== null);

  return <section className="space-y-7">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-sm font-semibold text-teal-800">BİRİM PLANLAMASI</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Vardiya türleri ve ihtiyaç</h1><p className="mt-2 max-w-2xl text-slate-600">Gündüz/gece vardiyalarını, meslek ve yetkinlik ihtiyacını hafta içi, hafta sonu ve tatillere göre tanımlayın.</p></div>
      <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-2 sm:justify-start"><button type="button" aria-label="Önceki ay" onClick={() => moveMonth(-1)} className="min-h-10 min-w-10 rounded-lg border border-slate-300 font-semibold">‹</button><h2 aria-live="polite" className="min-w-36 text-center font-semibold capitalize text-slate-900">{monthLabel}</h2><button type="button" aria-label="Sonraki ay" onClick={() => moveMonth(1)} className="min-h-10 min-w-10 rounded-lg border border-slate-300 font-semibold">›</button></div>
    </header>

    {error && shiftTypes ? <ErrorState message="Vardiya planı yenilenemedi. Gösterilen veriler son başarılı yüklemedendir." correlationId={error.correlationId} onRetry={reload} /> : null}
    {mutationError ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{mutationError}</p> : null}
    {!canManage ? <p className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">Salt okunur görünüm. Vardiya türlerini ve ihtiyaç kurallarını düzenleme yetkiniz yok.</p> : null}

    <section aria-labelledby="daily-needs-heading" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 id="daily-needs-heading" className="text-xl font-semibold text-slate-950">Günlük personel ihtiyacı</h2><p className="mt-1 text-sm text-slate-600">Tarih aralığı, {dailyNeeds?.timezone ?? 'birim saat dilimi'} yerel günlerine göre gösterilir.</p></div><p className="text-sm text-slate-500">{dailyNeeds?.items.length ?? 0} günlük ihtiyaç satırı</p></div>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">{weekdays.map((label) => <div key={label} className="px-1 py-3 text-center text-xs font-semibold text-slate-600 sm:px-3">{label}</div>)}</div>
        <div className="grid grid-cols-7">{dates.map((date) => {
          const entries = needsByDate.get(date) ?? [];
          const inMonth = date.slice(0, 7) === monthRange(year, month).from.slice(0, 7);
          const holiday = entries.some((entry) => entry.isHoliday);
          return <div key={date} aria-label={`${localDateLabel(date)}${entries.length ? `, ${entries.length} ihtiyaç` : ', vardiya ihtiyacı tanımlanmamış'}`} className={`min-h-24 border-b border-r border-slate-100 p-1 sm:min-h-32 sm:p-2 ${inMonth ? 'bg-white' : 'bg-slate-50 text-slate-400'} ${holiday ? 'border-t-2 border-t-amber-300' : ''}`}>
            <div className="flex items-center justify-between gap-1"><span className={`grid size-7 place-items-center rounded-full text-xs font-semibold sm:size-8 sm:text-sm ${inMonth ? 'text-slate-900' : 'text-slate-400'}`}>{Number(date.slice(-2))}</span>{holiday ? <span className="hidden rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 sm:inline">Tatil</span> : null}</div>
            <ul className="mt-1 space-y-1">{entries.slice(0, 3).map((entry) => <li key={entry.ruleId} title={`${entry.shiftType.name}, ${professionLabel(entry.profession)} ${entry.requiredCount} kişi`} className="truncate rounded bg-teal-50 px-1 py-1 text-[10px] leading-3 text-teal-950 sm:px-1.5 sm:text-xs"><span className="font-semibold">{minuteLabel(entry.shiftType.startMinute)}</span> {entry.shiftType.name} · {entry.requiredCount} {professionLabel(entry.profession)}{entry.requiredSkillCode ? ` · ${entry.requiredSkillCode}` : ''}</li>)}</ul>
            {entries.length > 3 ? <span className="text-[10px] text-slate-500">+{entries.length - 3} ihtiyaç</span> : null}
          </div>;
        })}</div>
      </div>
      {dailyNeeds?.items.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-600">Bu ay için günlük vardiya ihtiyacı yok. Vardiya türü ve ihtiyaç kuralı ekleyerek başlayın.</p> : null}
    </section>

    <div className="grid gap-6 xl:grid-cols-2">
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
        <div><h2 className="text-lg font-semibold text-slate-950">Vardiya türleri</h2><p className="mt-1 text-sm text-slate-600">8, 12, 24 saat veya 60–1440 dakika arası özel süre tanımlayın.</p></div>
        {typeRows.length ? <ul className="divide-y divide-slate-100">{typeRows.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium text-slate-900">{item.name} <span className="text-xs text-slate-500">· {item.code}</span></p><p className="mt-1 text-sm text-slate-600">{periodLabel(item.period)} · {minuteLabel(item.startMinute)} · {durationLabel(item.durationMinutes)}{!item.active ? ' · Pasif' : ''}</p></div>{canManage ? <div className="flex gap-2"><button type="button" onClick={() => editType(item)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-800">Düzenle</button><button type="button" disabled={saving} onClick={() => void toggleActive(`/workspaces/${workspaceId}/shift-types/${item.id}/active`, !item.active)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-800">{item.active ? 'Pasifleştir' : 'Etkinleştir'}</button></div> : null}</li>)}</ul> : <EmptyState title="Vardiya türü yok" description="Gündüz veya gece vardiya türü ekleyin." />}
        {canManage ? <form onSubmit={(event) => void submitShiftType(event)} className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700">Vardiya kodu<input required minLength={2} maxLength={24} value={shiftCode} onChange={(event) => setShiftCode(event.target.value.toUpperCase())} placeholder="GUNDUZ_A" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
          <label className="text-sm font-medium text-slate-700">Görünen ad<input required minLength={2} maxLength={80} value={shiftName} onChange={(event) => setShiftName(event.target.value)} placeholder="Gündüz" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
          <label className="text-sm font-medium text-slate-700">Gündüz/gece<select value={period} onChange={(event) => setPeriod(event.target.value as ShiftPeriod)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="DAY">Gündüz</option><option value="NIGHT">Gece</option></select></label>
          <label className="text-sm font-medium text-slate-700">Başlangıç saati<input type="time" required value={startTime} onChange={(event) => setStartTime(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
          <label className="text-sm font-medium text-slate-700">Süre<select value={duration} onChange={(event) => setDuration(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="480">8 saat</option><option value="720">12 saat</option><option value="1440">24 saat</option><option value="custom">Özel süre</option></select></label>
          {duration === 'custom' ? <label className="text-sm font-medium text-slate-700">Özel süre (dakika)<input type="number" min="60" max="1440" step="1" required value={customDuration} onChange={(event) => setCustomDuration(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label> : null}
          <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" disabled={saving} className="min-h-10 rounded-lg bg-teal-800 px-4 font-semibold text-white disabled:opacity-50">{saving ? 'Kaydediliyor…' : editingType ? 'Vardiya türünü güncelle' : 'Vardiya türü ekle'}</button>{editingType ? <button type="button" onClick={resetTypeForm} className="min-h-10 rounded-lg border border-slate-300 px-4 font-medium">Düzenlemeyi iptal et</button> : null}</div>
        </form> : null}
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
        <div><h2 className="text-lg font-semibold text-slate-950">Günlük ihtiyaç kuralları</h2><p className="mt-1 text-sm text-slate-600">Hafta içi/sonu genel veya belirli gün; tatiller için ayrı ihtiyaç.</p></div>
        {ruleRows.length ? <ul className="divide-y divide-slate-100">{ruleRows.map((rule) => <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium text-slate-900">{rule.shiftType.name} · {professionLabel(rule.profession)}{rule.requiredSkillCode ? ` · ${rule.requiredSkillCode}` : ''}</p><p className="mt-1 text-sm text-slate-600">{dayTypeLabel(rule.dayType)}{rule.weekday ? ` · ${weekdays[rule.weekday - 1]}` : ' · Genel'} · {rule.requiredCount} kişi{!rule.active ? ' · Pasif' : ''}</p></div>{canManage ? <div className="flex shrink-0 gap-2"><button type="button" disabled={saving} onClick={() => editRule(rule)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-medium">Düzenle</button><button type="button" disabled={saving} onClick={() => void toggleActive(`/workspaces/${workspaceId}/shift-needs/rules/${rule.id}/active`, !rule.active)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-medium">{rule.active ? 'Pasifleştir' : 'Etkinleştir'}</button></div> : null}</li>)}</ul> : <EmptyState title="İhtiyaç kuralı yok" description="Vardiya türü başına meslek ve gereken kişi sayısını tanımlayın." />}
        {canManage ? <form onSubmit={(event) => void submitRule(event)} className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">Vardiya türü<select required value={shiftTypeId} onChange={(event) => setShiftTypeId(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Vardiya seçin</option>{configuredTypes.map((type) => <option key={type.id} value={type.id}>{type.name} · {periodLabel(type.period)}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Gün türü<select value={dayType} onChange={(event) => { setDayType(event.target.value as NeedDayType); setWeekday(''); }} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="WEEKDAY">Hafta içi</option><option value="WEEKEND">Hafta sonu</option><option value="HOLIDAY">Tatil</option></select></label>
          {dayType !== 'HOLIDAY' ? <label className="text-sm font-medium text-slate-700">Haftanın günü<select value={weekday} onChange={(event) => setWeekday(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Tüm {dayType === 'WEEKDAY' ? 'hafta içi' : 'hafta sonu'}</option>{(dayType === 'WEEKDAY' ? [1, 2, 3, 4, 5] : [6, 7]).map((day) => <option key={day} value={day}>{weekdays[day - 1]}</option>)}</select></label> : null}
          <label className="text-sm font-medium text-slate-700">Meslek<select value={profession} onChange={(event) => setProfession(event.target.value as Profession)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3">{professionOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Gerekli kişi sayısı<input type="number" min="1" max="99" step="1" value={requiredCount} onChange={(event) => setRequiredCount(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">Gerekli yetkinlik veya birim (isteğe bağlı)<input value={requiredSkillCode} onChange={(event) => setRequiredSkillCode(event.target.value)} maxLength={64} placeholder="Örn. Yoğun bakım veya ACLS" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label>
          <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" disabled={saving || !configuredTypes.length} className="min-h-10 rounded-lg bg-teal-800 px-4 font-semibold text-white disabled:opacity-50">{saving ? 'Kaydediliyor…' : editingRule ? 'İhtiyaç kuralını güncelle' : 'İhtiyaç kuralı ekle'}</button>{editingRule ? <button type="button" disabled={saving} onClick={resetRuleForm} className="min-h-10 rounded-lg border border-slate-300 px-4 font-medium text-slate-800">Düzenlemeyi iptal et</button> : null}</div>
        </form> : null}
      </section>
    </div>

    <section className="grid gap-6 rounded-2xl border border-slate-200 bg-white p-5 lg:grid-cols-[minmax(0,1fr)_minmax(260px,1fr)]">
      <div><h2 className="text-lg font-semibold text-slate-950">Birim tatil takvimi</h2><p className="mt-1 text-sm text-slate-600">Resmi tatil servisine bağlı değildir; bu çalışma alanı için kullanılan tarihleri siz kaydedersiniz.</p>
        {holidayRows.length ? <ul className="mt-3 divide-y divide-slate-100">{holidayRows.map((holiday) => <li key={holiday.id} className="flex items-center justify-between gap-3 py-2"><div><p className="font-medium text-slate-900">{holiday.name}</p><p className="text-sm text-slate-600">{localDateLabel(holiday.date)}{!holiday.active ? ' · Pasif' : ''}</p></div>{canManage ? <button type="button" disabled={saving} onClick={() => void toggleActive(`/workspaces/${workspaceId}/holidays/${holiday.id}/active`, !holiday.active)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-sm font-medium">{holiday.active ? 'Pasifleştir' : 'Etkinleştir'}</button> : null}</li>)}</ul> : <p className="mt-4 text-sm text-slate-500">Bu çalışma alanına özel tatil eklenmemiş.</p>}
      </div>
      {canManage ? <form onSubmit={(event) => void submitHoliday(event)} className="grid content-start gap-3 border-t border-slate-100 pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0"><label className="text-sm font-medium text-slate-700">Tatil tarihi<input type="date" required value={holidayDate} onChange={(event) => setHolidayDate(event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label><label className="text-sm font-medium text-slate-700">Tatil adı<input required minLength={2} maxLength={100} value={holidayName} onChange={(event) => setHolidayName(event.target.value)} placeholder="Örn. Kurum tatili" className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 px-3" /></label><button type="submit" disabled={saving} className="min-h-10 rounded-lg bg-teal-800 px-4 font-semibold text-white disabled:opacity-50">Tatil ekle</button></form> : null}
    </section>

    <p className="text-xs text-slate-500">Bu görünüm ihtiyaç kurallarını gösterir; henüz nöbet ataması veya resmi mevzuat uygunluğu üretmez.</p>
  </section>;
}
