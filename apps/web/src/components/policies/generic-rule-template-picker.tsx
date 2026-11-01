'use client';

import { useEffect, useState } from 'react';
import { webApi } from '@/client/api';

type Snapshot = {
  schemaVersion:3;
  minimumRestMinutes:number;
  maximumWorkMinutesPerRolling7Days:number;
  maximumConsecutiveShiftDays:number;
  fairnessWeights:{night:number;weekend:number;holiday:number;preference:number};
  requiredQualifications:Array<{jobCategoryCode:string;skillCode:string}>;
};
type Template = {
  code:string;version:number;label:string;description:string;checksum:string;snapshot:Snapshot;
};
type Version = {id:string;version:number;templateCode:string;checksum:string;snapshot:Snapshot;createdAt:string};

export function GenericRuleTemplatePicker({workspaceId,canManage}:{workspaceId:string;canManage:boolean}) {
  const [templates,setTemplates] = useState<Template[]>([]);
  const [selected,setSelected] = useState('');
  const [current,setCurrent] = useState<Version|null>(null);
  const [snapshot,setSnapshot] = useState<Snapshot|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    Promise.all([
      webApi<Template[]>(`/workspaces/${workspaceId}/rule-profiles/templates`,{signal:controller.signal}),
      webApi<{current:Version|null}>(`/workspaces/${workspaceId}/rule-profiles`,{signal:controller.signal}),
    ]).then(([items,result])=>{
      if(controller.signal.aborted)return;
      setTemplates(items);
      setCurrent(result.current);
      setSelected(items[0] ? `${items[0].code}:${items[0].version}` : '');
      setSnapshot(result.current?.snapshot ?? items[0]?.snapshot ?? null);
    }).catch(()=>{if(!controller.signal.aborted)setError('Kural şablonları yüklenemedi.');});
    return ()=>controller.abort();
  },[workspaceId]);
  function changeTemplate(value:string) {
    setSelected(value);
    const template=templates.find(item=>`${item.code}:${item.version}`===value);
    if(template)setSnapshot(template.snapshot);
  }
  function changeHard(field:'minimumRestMinutes'|'maximumWorkMinutesPerRolling7Days'|'maximumConsecutiveShiftDays',value:number) {
    setSnapshot(old=>old?{...old,[field]:value}:old);
  }
  function changeWeight(field:keyof Snapshot['fairnessWeights'],value:number) {
    setSnapshot(old=>old?{...old,fairnessWeights:{...old.fairnessWeights,[field]:value}}:old);
  }
  async function save() {
    const template=templates.find(item=>`${item.code}:${item.version}`===selected);
    if(!template || !snapshot || !canManage)return;
    setBusy(true);setError('');
    try {
      const saved=await webApi<Version>(`/workspaces/${workspaceId}/rule-profiles/versions`,{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({templateCode:template.code,templateVersion:template.version,
          expectedVersion:current?.version??0,overrides:{
            minimumRestMinutes:snapshot.minimumRestMinutes,
            maximumWorkMinutesPerRolling7Days:snapshot.maximumWorkMinutesPerRolling7Days,
            maximumConsecutiveShiftDays:snapshot.maximumConsecutiveShiftDays,
            fairnessWeights:snapshot.fairnessWeights,
          }}),
      });
      setCurrent(saved);
    }catch{setError('Şablon kaydedilemedi. Yetkinizi, paket limitlerini ve sürüm çakışmasını kontrol edin.');}
    finally{setBusy(false);}
  }
  return <section className="space-y-5">
    <header><p className="text-sm font-semibold text-teal-800">SEKTÖREL KURAL PROFİLİ</p>
      <h1 className="text-3xl font-semibold text-slate-950">Kural şablonları</h1>
      <p className="mt-2 text-slate-600">Sektörünüze uygun bir başlangıç profili seçin ve kurumunuzun kararlarına göre düzenleyin.</p>
    </header>
    <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      Şablonlar mevzuat uygunluk garantisi değildir. Bu profilin otomatik çizelge üretiminde kullanılması, kurumunuz için Solver V3 özelliğinin etkin olmasına bağlıdır.
    </p>
    {error?<p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-900">{error}</p>:null}
    <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5">
      <label className="block text-sm font-medium">Sektör şablonu
        <select aria-label="Sektör şablonu" disabled={!canManage} value={selected} onChange={event=>changeTemplate(event.target.value)}
          className="mt-2 block w-full rounded-lg border border-slate-300 p-3">
          {templates.map(item=><option key={`${item.code}:${item.version}`} value={`${item.code}:${item.version}`}>{item.label} · v{item.version}</option>)}
        </select>
      </label>
      {templates.find(item=>`${item.code}:${item.version}`===selected)?.description}
      {snapshot?<div className="grid gap-4 sm:grid-cols-2">
        {([
          ['minimumRestMinutes','Minimum dinlenme (saat)',0,72],
          ['maximumWorkMinutesPerRolling7Days','En fazla çalışma / 7 gün (saat)',1,168],
        ] as const).map(([key,label,min,max])=><label key={key} className="text-sm font-medium">{label}
          <input type="number" aria-label={label} disabled={!canManage} min={min} max={max} step="0.25"
            value={Number((snapshot[key]/60).toFixed(4))}
            onChange={e=>changeHard(key,Math.round(Number(e.target.value)*60))}
            className="mt-2 block w-full rounded-lg border border-slate-300 p-3"/>
        </label>)}
        <label className="text-sm font-medium">En fazla ardışık vardiya günü
          <input type="number" aria-label="En fazla ardışık vardiya günü" disabled={!canManage} min={1} max={14} step={1}
            value={snapshot.maximumConsecutiveShiftDays}
            onChange={e=>changeHard('maximumConsecutiveShiftDays',Number(e.target.value))}
            className="mt-2 block w-full rounded-lg border border-slate-300 p-3"/>
        </label>
        {(['night','weekend','holiday','preference'] as const).map(key=><label key={key} className="text-sm font-medium">
          {({night:'Gece dengesi',weekend:'Hafta sonu dengesi',holiday:'Tatil dengesi',preference:'Tercih önceliği'} as const)[key]}
          <input type="number" min={0} max={100} disabled={!canManage} value={snapshot.fairnessWeights[key]}
            onChange={e=>changeWeight(key,Number(e.target.value))} className="mt-2 block w-full rounded-lg border border-slate-300 p-3"/>
        </label>)}
      </div>:<p className="text-slate-600">Şablon yükleniyor…</p>}
      {current?<p className="rounded-lg bg-slate-50 p-3 text-sm">Kaydedilmiş profil: v{current.version} · SHA-256: {current.checksum.slice(0,12)}…</p>:null}
      {canManage?<button type="button" onClick={()=>void save()} disabled={busy||!snapshot||!selected}
        className="rounded-lg bg-teal-800 px-5 py-3 font-semibold text-white disabled:opacity-50">
        {busy?'Kaydediliyor…':'Yeni kural profili sürümü oluştur'}
      </button>:<p className="text-sm text-slate-600">Bu profil salt okunur.</p>}
    </div>
  </section>;
}
